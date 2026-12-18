/**
 * dbCompat — a small Mongoose-like document layer on top of Postgres (Neon).
 *
 * Each collection is a table `(id text primary key, doc jsonb not null)`.
 * Tables and indexes are created automatically on first use, so no manual
 * migration step is needed.
 *
 * Supported query operators: equality (incl. dotted paths), $in, $nin, $ne,
 * $lt, $lte, $gt, $gte, $exists, $or, $and.
 * Supported update operators: plain objects (treated as $set), $set, $unset,
 * $inc, $push, $pull.
 */
const { neon } = require('@neondatabase/serverless');
const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');

// Kept for server.js compatibility (no per-request clients are needed with the HTTP driver)
const dbStorage = new AsyncLocalStorage();
let activeEnv = null;
let sqlClient = null;
let sqlClientUrl = null;

function getDatabaseUrl(env) {
    const active = env || activeEnv || {};
    return active.DATABASE_URL || process.env.DATABASE_URL;
}

function getSql(env) {
    const url = getDatabaseUrl(env);
    if (!url) throw new Error('DATABASE_URL is not defined!');
    if (!sqlClient || sqlClientUrl !== url) {
        sqlClient = neon(url);
        sqlClientUrl = url;
    }
    return sqlClient;
}

async function runQuery(text, params = []) {
    const sql = getSql();
    try {
        return await sql.query(text, params);
    } catch (err) {
        // Map Postgres unique violation to the Mongo duplicate-key shape server.js expects
        if (err && err.code === '23505') {
            const dupErr = new Error('Duplicate key');
            dupErr.code = 11000;
            const m = /\(\(doc ->> '([^']+)'\)\)/.exec(err.detail || '') || /Key \(\(doc ->> '([^']+)'::text\)\)/.exec(err.detail || '');
            dupErr.keyValue = { [m ? m[1] : 'field']: true };
            throw dupErr;
        }
        throw err;
    }
}

function setGlobalEnv(env) {
    activeEnv = env;
    if (env && typeof env === 'object') {
        process.env = process.env || {};
        for (const [k, v] of Object.entries(env)) {
            if (typeof v === 'string') {
                process.env[k] = v;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** 24-hex id, same shape as a Mongo ObjectId (time-ordered prefix). */
function newId() {
    const ts = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
    return ts + crypto.randomBytes(8).toString('hex');
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Turn ISO date strings back into Date objects after reading from JSONB. */
function reviveDates(value) {
    if (typeof value === 'string') return ISO_RE.test(value) ? new Date(value) : value;
    if (Array.isArray(value)) return value.map(reviveDates);
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = reviveDates(v);
        return out;
    }
    return value;
}

/** Make a value JSON-safe (Dates → ISO, ids → strings, functions dropped). */
function toPlain(value) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : toPlain(v)));
    if (typeof value === 'object') {
        if (typeof value.toHexString === 'function') return value.toHexString();
        if (value.constructor && value.constructor.name === 'ObjectId') return String(value);
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (typeof v === 'function' || v === undefined) continue;
            out[k] = toPlain(v);
        }
        return out;
    }
    if (typeof value === 'function') return undefined;
    return value;
}

const tableName = (collectionName) => {
    const clean = String(collectionName).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    return `"${clean}"`;
};

const pathArrayLiteral = (path) => {
    const parts = String(path).split('.').map((p) => p.replace(/[{}",\\]/g, ''));
    return `'{${parts.join(',')}}'`;
};

const jsonPath = (path) => `(doc #> ${pathArrayLiteral(path)})`;
const textPath = (path) => `(doc #>> ${pathArrayLiteral(path)})`;

// ---------------------------------------------------------------------------
// Query → SQL
// ---------------------------------------------------------------------------
function buildWhere(query, params) {
    const clauses = [];
    const push = (v) => {
        params.push(v);
        return `$${params.length}`;
    };

    for (const [key, rawVal] of Object.entries(query || {})) {
        if (key === '$or' || key === '$and') {
            const parts = (rawVal || []).map((sub) => `(${buildWhere(sub, params) || 'TRUE'})`);
            if (parts.length) clauses.push(`(${parts.join(key === '$or' ? ' OR ' : ' AND ')})`);
            continue;
        }

        const val = rawVal;
        const isOpObj = val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)
            && Object.keys(val).length > 0 && Object.keys(val).every((k) => k.startsWith('$'));

        if (!isOpObj) {
            clauses.push(eqClause(key, val, push));
            continue;
        }

        for (const [op, opVal] of Object.entries(val)) {
            switch (op) {
                case '$eq':
                    clauses.push(eqClause(key, opVal, push));
                    break;
                case '$ne':
                    clauses.push(`NOT (${eqClause(key, opVal, push)})`);
                    break;
                case '$in': {
                    const list = (opVal || []).map(toPlain);
                    if (!list.length) { clauses.push('FALSE'); break; }
                    const hasNull = list.some((v) => v === null);
                    const nonNull = list.filter((v) => v !== null);
                    const parts = [];
                    if (nonNull.length) {
                        parts.push(`${jsonPath(key)} IN (${nonNull.map((v) => `${push(JSON.stringify(v))}::jsonb`).join(', ')})`);
                        // Array fields: match if any element is in the list
                        parts.push(`(jsonb_typeof(${jsonPath(key)}) = 'array' AND ${jsonPath(key)} ?| ${push(nonNull.map(String))}::text[])`);
                    }
                    if (hasNull) parts.push(`(${jsonPath(key)} IS NULL OR ${jsonPath(key)} = 'null'::jsonb)`);
                    clauses.push(`(${parts.join(' OR ')})`);
                    break;
                }
                case '$nin': {
                    const list = (opVal || []).map(toPlain);
                    if (!list.length) break;
                    clauses.push(`NOT (${buildWhere({ [key]: { $in: list } }, params)})`);
                    break;
                }
                case '$lt':
                case '$lte':
                case '$gt':
                case '$gte': {
                    const sqlOp = { $lt: '<', $lte: '<=', $gt: '>', $gte: '>=' }[op];
                    const plain = toPlain(opVal);
                    if (typeof plain === 'number') {
                        clauses.push(`(jsonb_typeof(${jsonPath(key)}) = 'number' AND ${textPath(key)}::numeric ${sqlOp} ${push(plain)}::numeric)`);
                    } else {
                        clauses.push(`(${textPath(key)} COLLATE "C" ${sqlOp} ${push(String(plain))}::text COLLATE "C")`);
                    }
                    break;
                }
                case '$exists':
                    clauses.push(opVal ? `(doc #> ${pathArrayLiteral(key)}) IS NOT NULL` : `(doc #> ${pathArrayLiteral(key)}) IS NULL`);
                    break;
                case '$regex': {
                    const flags = String(val.$options || '');
                    const src = opVal instanceof RegExp ? opVal.source : String(opVal);
                    clauses.push(`(${textPath(key)} ${flags.includes('i') || (opVal instanceof RegExp && opVal.flags.includes('i')) ? '~*' : '~'} ${push(src)})`);
                    break;
                }
                case '$options':
                    break;
                default:
                    throw new Error(`[dbCompat] Unsupported query operator: ${op}`);
            }
        }
    }

    return clauses.join(' AND ');
}

function eqClause(key, val, push) {
    if (val instanceof RegExp) {
        return `(${textPath(key)} ${val.flags.includes('i') ? '~*' : '~'} ${push(val.source)})`;
    }
    const plain = toPlain(val);
    if (plain === null || plain === undefined) {
        return `(${jsonPath(key)} IS NULL OR ${jsonPath(key)} = 'null'::jsonb)`;
    }
    if (key === '_id') return `id = ${push(String(plain))}`;
    const p = push(JSON.stringify(plain));
    // Exact match, or (Mongo semantics) array field containing the value
    if (typeof plain !== 'object') {
        return `(${jsonPath(key)} = ${p}::jsonb OR (jsonb_typeof(${jsonPath(key)}) = 'array' AND ${jsonPath(key)} @> jsonb_build_array(${p}::jsonb)))`;
    }
    return `(${jsonPath(key)} = ${p}::jsonb)`;
}

function buildOrderBy(sortObj) {
    if (!sortObj) return '';
    const parts = [];
    for (const [key, dir] of Object.entries(sortObj)) {
        const d = (dir === -1 || dir === 'desc' || dir === 'descending') ? 'DESC' : 'ASC';
        const field = key === '_id' ? 'id' : null;
        if (field) {
            parts.push(`id ${d}`);
        } else {
            parts.push(`CASE WHEN jsonb_typeof(${jsonPath(key)}) = 'number' THEN ${textPath(key)}::numeric END ${d} NULLS LAST`);
            parts.push(`${textPath(key)} COLLATE "C" ${d} NULLS LAST`);
        }
    }
    return parts.length ? ` ORDER BY ${parts.join(', ')}` : '';
}

// ---------------------------------------------------------------------------
// In-JS update application
// ---------------------------------------------------------------------------
function setPath(obj, path, value) {
    const parts = path.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (cur[parts[i]] === null || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
        cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
}

function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function unsetPath(obj, path) {
    const parts = path.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (cur[parts[i]] == null) return;
        cur = cur[parts[i]];
    }
    delete cur[parts[parts.length - 1]];
}

function normalizeUpdate(update) {
    const hasModifiers = Object.keys(update || {}).some((k) => k.startsWith('$'));
    return hasModifiers ? update : { $set: update };
}

function applyUpdate(doc, update) {
    const out = JSON.parse(JSON.stringify(doc));
    for (const [op, fields] of Object.entries(normalizeUpdate(update))) {
        for (const [path, v] of Object.entries(fields || {})) {
            switch (op) {
                case '$set':
                    if (path === '_id') break;
                    setPath(out, path, toPlain(v));
                    break;
                case '$setOnInsert':
                    break;
                case '$unset':
                    unsetPath(out, path);
                    break;
                case '$inc':
                    setPath(out, path, (Number(getPath(out, path)) || 0) + Number(v));
                    break;
                case '$push': {
                    const arr = Array.isArray(getPath(out, path)) ? getPath(out, path) : [];
                    if (v && typeof v === 'object' && Array.isArray(v.$each)) arr.push(...v.$each.map(toPlain));
                    else arr.push(toPlain(v));
                    setPath(out, path, arr);
                    break;
                }
                case '$addToSet': {
                    const arr = Array.isArray(getPath(out, path)) ? getPath(out, path) : [];
                    const pv = JSON.stringify(toPlain(v));
                    if (!arr.some((x) => JSON.stringify(x) === pv)) arr.push(toPlain(v));
                    setPath(out, path, arr);
                    break;
                }
                case '$pull': {
                    const arr = Array.isArray(getPath(out, path)) ? getPath(out, path) : [];
                    const pv = JSON.stringify(toPlain(v));
                    setPath(out, path, arr.filter((x) => JSON.stringify(x) !== pv));
                    break;
                }
                default:
                    throw new Error(`[dbCompat] Unsupported update operator: ${op}`);
            }
        }
    }
    return out;
}

/** Fields from a query that are plain equality — used to seed an upsert. */
function equalityFields(query) {
    const out = {};
    for (const [k, v] of Object.entries(query || {})) {
        if (k.startsWith('$')) continue;
        if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)
            && Object.keys(v).some((x) => x.startsWith('$'))) continue;
        setPath(out, k, toPlain(v));
    }
    return out;
}

function applyProjection(doc, projection) {
    if (!projection || !doc) return doc;
    const entries = Object.entries(projection);
    if (!entries.length) return doc;
    const inclusive = entries.some(([, v]) => v === 1 || v === true);
    if (inclusive) {
        const out = { _id: doc._id };
        for (const [k, v] of entries) {
            if (v === 1 || v === true) {
                const val = getPath(doc, k);
                if (val !== undefined) setPath(out, k, val);
            }
        }
        if (projection._id === 0) delete out._id;
        return out;
    }
    const out = JSON.parse(JSON.stringify(doc));
    for (const [k, v] of entries) if (v === 0 || v === false) unsetPath(out, k);
    return reviveDates(out);
}

// ---------------------------------------------------------------------------
// Collection — raw table access (also exposed via getDB().collection(name))
// ---------------------------------------------------------------------------
const ensuredTables = new Set();

class Collection {
    constructor(name, indexSpecs = []) {
        this.name = name;
        this.table = tableName(name);
        this.indexSpecs = indexSpecs;
    }

    async ensure() {
        if (ensuredTables.has(this.name)) return;
        await runQuery(`CREATE TABLE IF NOT EXISTS ${this.table} (id text PRIMARY KEY, doc jsonb NOT NULL)`);
        const raw = this.table.replace(/"/g, '');
        for (const spec of this.indexSpecs) {
            const fields = Object.keys(spec.fields);
            const idxName = `${raw}_${fields.join('_').replace(/[^a-zA-Z0-9_]/g, '_')}_idx`.toLowerCase().slice(0, 63);
            const cols = fields.map((f) => `(${textPath(f)})`).join(', ');
            const where = spec.options && spec.options.sparse
                ? ` WHERE ${fields.map((f) => `${textPath(f)} IS NOT NULL`).join(' AND ')}`
                : '';
            const unique = spec.options && spec.options.unique ? 'UNIQUE ' : '';
            try {
                await runQuery(`CREATE ${unique}INDEX IF NOT EXISTS "${idxName}" ON ${this.table} (${cols})${where}`);
            } catch (err) {
                console.warn(`[dbCompat] Index warn (${this.name}):`, err.message);
            }
        }
        ensuredTables.add(this.name);
    }

    rowToDoc(row) {
        const doc = reviveDates(row.doc || {});
        doc._id = row.id;
        return doc;
    }

    async find(query = {}, { sort, skip, limit, projection } = {}) {
        await this.ensure();
        const params = [];
        const where = buildWhere(query, params);
        let text = `SELECT id, doc FROM ${this.table}${where ? ` WHERE ${where}` : ''}${buildOrderBy(sort)}`;
        if (limit !== null && limit !== undefined && Number(limit) > 0) text += ` LIMIT ${Math.floor(Number(limit))}`;
        if (skip) text += ` OFFSET ${Math.max(0, Math.floor(Number(skip)))}`;
        const rows = await runQuery(text, params);
        return rows.map((r) => applyProjection(this.rowToDoc(r), projection));
    }

    async findOne(query = {}, options = {}) {
        const rows = await this.find(query, { ...options, limit: 1 });
        return rows[0] || null;
    }

    async countDocuments(query = {}) {
        await this.ensure();
        const params = [];
        const where = buildWhere(query, params);
        const rows = await runQuery(`SELECT COUNT(*)::int AS n FROM ${this.table}${where ? ` WHERE ${where}` : ''}`, params);
        return rows[0] ? rows[0].n : 0;
    }

    async insertOne(doc) {
        await this.ensure();
        const plain = toPlain(doc);
        const id = plain._id ? String(plain._id) : newId();
        plain._id = id;
        await runQuery(`INSERT INTO ${this.table} (id, doc) VALUES ($1, $2::jsonb)`, [id, JSON.stringify(plain)]);
        return { acknowledged: true, insertedId: id };
    }

    async replaceById(id, doc, { upsert = false } = {}) {
        await this.ensure();
        const plain = toPlain(doc);
        plain._id = String(id);
        const json = JSON.stringify(plain);
        if (upsert) {
            await runQuery(
                `INSERT INTO ${this.table} (id, doc) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc`,
                [String(id), json]
            );
        } else {
            await runQuery(`UPDATE ${this.table} SET doc = $2::jsonb WHERE id = $1`, [String(id), json]);
        }
    }

    async _update(query, update, { upsert = false, many = false } = {}) {
        const docs = await this.find(query, many ? {} : { limit: 1 });
        if (!docs.length) {
            if (!upsert) return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedId: null, before: null, after: null };
            const seed = equalityFields(query);
            const setOnInsert = (normalizeUpdate(update).$setOnInsert) || {};
            const created = applyUpdate({ ...seed, ...toPlain(setOnInsert) }, update);
            const id = created._id ? String(created._id) : (seed._id ? String(seed._id) : newId());
            await this.replaceById(id, created, { upsert: true });
            created._id = id;
            return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedId: id, before: null, after: reviveDates(created) };
        }
        let lastBefore = null;
        let lastAfter = null;
        for (const d of docs) {
            const updated = applyUpdate(d, update);
            await this.replaceById(d._id, updated);
            lastBefore = d;
            lastAfter = reviveDates({ ...updated, _id: d._id });
        }
        return { acknowledged: true, matchedCount: docs.length, modifiedCount: docs.length, upsertedId: null, before: lastBefore, after: lastAfter };
    }

    async updateOne(query, update, options = {}) {
        const { before, after, ...res } = await this._update(query, update, { ...options, many: false });
        return res;
    }

    async updateMany(query, update, options = {}) {
        const { before, after, ...res } = await this._update(query, update, { ...options, many: true });
        return res;
    }

    /**
     * Atomically set one top-level field on a document by id, without the
     * read-modify-write of _update (so it can't clobber a concurrent save).
     */
    async setFieldById(id, field, value) {
        await this.ensure();
        if (!/^[A-Za-z0-9_]+$/.test(field)) throw new Error(`Invalid field name: ${field}`);
        const json = JSON.stringify(value instanceof Date ? value.toISOString() : value);
        await runQuery(
            `UPDATE ${this.table} SET doc = jsonb_set(doc, '{${field}}', $2::jsonb, true) WHERE id = $1`,
            [String(id), json]
        );
    }

    /**
     * Atomically set top-level fields on one document, only if it still matches
     * `query`. Returns the updated document, or null if nothing matched (e.g.
     * another request changed its status first).
     */
    async transition(query, fields) {
        await this.ensure();
        const params = [];
        const where = buildWhere(query, params);
        if (!where) throw new Error('transition needs a query');
        params.push(JSON.stringify(toPlain(fields)));
        const rows = await runQuery(
            `UPDATE ${this.table} SET doc = doc || $${params.length}::jsonb WHERE ${where} RETURNING id, doc`,
            params
        );
        return rows[0] ? this.rowToDoc(rows[0]) : null;
    }

    async findOneAndUpdate(query, update, options = {}) {
        const res = await this._update(query, update, { upsert: options.upsert, many: false });
        const returnAfter = options.returnDocument === 'after' || options.new;
        return returnAfter ? res.after : res.before;
    }

    async deleteOne(query = {}) {
        await this.ensure();
        const params = [];
        const where = buildWhere(query, params);
        const rows = await runQuery(
            `DELETE FROM ${this.table} WHERE id IN (SELECT id FROM ${this.table}${where ? ` WHERE ${where}` : ''} LIMIT 1) RETURNING id`,
            params
        );
        return { acknowledged: true, deletedCount: rows.length };
    }

    async deleteMany(query = {}) {
        await this.ensure();
        const params = [];
        const where = buildWhere(query, params);
        const rows = await runQuery(`DELETE FROM ${this.table}${where ? ` WHERE ${where}` : ''} RETURNING id`, params);
        return { acknowledged: true, deletedCount: rows.length };
    }
}

const rawCollections = {};
function getRawCollection(name, indexSpecs) {
    if (!rawCollections[name]) rawCollections[name] = new Collection(name, indexSpecs);
    return rawCollections[name];
}

/** Mongo-ish db handle: getDB().collection(name), getDB().command({ ping: 1 }). */
async function getDB(env) {
    getSql(env); // throws early if DATABASE_URL is missing
    return {
        collection: (name) => getRawCollection(name),
        command: async () => {
            await runQuery('SELECT 1');
            return { ok: 1 };
        },
    };
}

// ---------------------------------------------------------------------------
// Mongoose-like models
// ---------------------------------------------------------------------------
const collectionMap = {
    'User': 'users',
    'TempOTP': 'tempotps',
    'Task': 'tasks',
    'Reminder': 'reminders',
    'ChatHistory': 'chathistories',
    'EmailDraft': 'emaildrafts',
    'PersonalDocument': 'personaldocuments',
    'VectorDocument': 'vectordocuments'
};

function indexSpecsFor(schema) {
    const specs = [];
    for (const [field, def] of Object.entries(schema.fields || {})) {
        if (!def || typeof def !== 'object') continue;
        if (def.unique) specs.push({ fields: { [field]: 1 }, options: { unique: true, sparse: !!def.sparse } });
        else if (def.index) specs.push({ fields: { [field]: 1 }, options: {} });
    }
    for (const idx of schema._indexes || []) {
        // TTL indexes are not supported in Postgres; cleanup is done by cron / query filters
        if (idx.options && idx.options.expireAfterSeconds !== undefined) continue;
        specs.push(idx);
    }
    return specs;
}

class MongoDocument {
    constructor(raw, model, isFromDb = false) {
        Object.assign(this, raw);

        // Apply schema default values for new documents
        if (!isFromDb && model && model.schema && model.schema.fields) {
            for (const [fieldName, fieldDef] of Object.entries(model.schema.fields)) {
                if (this[fieldName] === undefined && fieldDef && typeof fieldDef === 'object') {
                    if (typeof fieldDef.default === 'function') {
                        this[fieldName] = fieldDef.default();
                    } else if (fieldDef.default !== undefined) {
                        this[fieldName] = fieldDef.default;
                    } else if (!fieldDef.type && !Array.isArray(fieldDef)) {
                        // Nested sub-object with defaults (e.g. tokens / permissions)
                        const nested = {};
                        let hasDefault = false;
                        for (const [sub, subDef] of Object.entries(fieldDef)) {
                            if (subDef && typeof subDef === 'object' && 'default' in subDef) {
                                nested[sub] = typeof subDef.default === 'function' ? subDef.default() : subDef.default;
                                hasDefault = true;
                            }
                        }
                        if (hasDefault) this[fieldName] = nested;
                    }
                }
            }
        }

        Object.defineProperty(this, '_raw', { value: isFromDb ? { ...this } : {}, writable: true, enumerable: false });
        Object.defineProperty(this, '_isNew', { value: !isFromDb, writable: true, enumerable: false });
        Object.defineProperty(this, '_model', { value: model, writable: true, enumerable: false });

        const methods = model.schema.methods || {};
        for (const [methodName, fn] of Object.entries(methods)) {
            Object.defineProperty(this, methodName, { value: fn.bind(this), writable: true, enumerable: false, configurable: true });
        }
    }

    get isNew() {
        return this._isNew;
    }

    set isNew(val) {
        this._isNew = val;
    }

    get id() {
        return this._id ? String(this._id) : undefined;
    }

    toObject() {
        const obj = {};
        for (const [k, v] of Object.entries(this)) {
            if (typeof v !== 'function') obj[k] = v;
        }
        return obj;
    }

    toJSON() {
        if (this._model.schema.methods.toJSON) {
            return this._model.schema.methods.toJSON.call(this);
        }
        return this.toObject();
    }

    isModified(path) {
        if (this._isNew) return this[path] !== undefined;
        return JSON.stringify(toPlain(this[path])) !== JSON.stringify(toPlain(this._raw[path]));
    }

    async save() {
        const col = await this._model.getCollection();

        const preHooks = this._model.schema._hooks.pre['save'] || [];
        for (const hook of preHooks) {
            await new Promise((resolve, reject) => {
                let done = false;
                const next = (err) => {
                    if (done) return;
                    done = true;
                    if (err) reject(err); else resolve();
                };
                try {
                    const p = hook.call(this, next);
                    if (p && typeof p.then === 'function') {
                        p.then(() => next(), next);
                    }
                } catch (e) {
                    next(e);
                }
            });
        }

        if (this._model.schema.options.timestamps) {
            const now = new Date();
            if (!this.createdAt) this.createdAt = now;
            this.updatedAt = now;
        }

        const dataToSave = this.toObject();

        if (this._id) {
            await col.replaceById(this._id, dataToSave, { upsert: true });
        } else {
            const res = await col.insertOne(dataToSave);
            this._id = res.insertedId;
        }

        this._raw = { ...this.toObject() };
        this._isNew = false;

        const postHooks = this._model.schema._hooks.post['save'] || [];
        for (const hook of postHooks) {
            await hook.call(this);
        }

        return this;
    }
}

class QueryChain {
    constructor(model, query, isFind) {
        this._model = model;
        this._query = query;
        this._isFind = isFind;
        this._sort = null;
        this._skip = null;
        this._limit = null;
        this._lean = false;
        this._populatePaths = [];
        this._projection = null;
    }

    sort(sortObj) { this._sort = sortObj; return this; }
    skip(n) { this._skip = n; return this; }
    limit(n) { this._limit = n; return this; }
    lean() { this._lean = true; return this; }

    populate(path, select) {
        this._populatePaths.push({ path, select });
        return this;
    }

    select(selectParam) {
        if (!selectParam) return this;
        let proj = {};
        if (typeof selectParam === 'string') {
            const fields = selectParam.split(/\s+/).filter(Boolean);
            // "+field" means "also include a normally-hidden field": nothing is hidden here, so a
            // select made only of "+field" entries returns the whole document.
            if (fields.every((f) => f.startsWith('+'))) return this;
            for (const f of fields) {
                if (f.startsWith('-')) proj[f.slice(1)] = 0;
                else proj[f.startsWith('+') ? f.slice(1) : f] = 1;
            }
        } else if (typeof selectParam === 'object') {
            proj = selectParam;
        }
        this._projection = proj;
        return this;
    }

    async execute() {
        const col = await this._model.getCollection();
        const opts = { sort: this._sort, skip: this._skip, limit: this._limit, projection: this._projection };
        const results = this._isFind ? await col.find(this._query, opts) : await col.findOne(this._query, opts);
        if (!results) return this._isFind ? [] : null;

        const decorate = (rawDoc) => (this._lean ? rawDoc : new MongoDocument(rawDoc, this._model, true));
        const decorated = Array.isArray(results) ? results.map(decorate) : decorate(results);

        if (this._populatePaths.length > 0) {
            const docsToPopulate = Array.isArray(decorated) ? decorated : [decorated];
            for (const pop of this._populatePaths) {
                const fieldDef = this._model.schema.fields[pop.path] || {};
                const refModel = fieldDef.ref && modelsRegistry[fieldDef.ref];
                if (!refModel) continue;

                const ids = [...new Set(docsToPopulate.map((d) => d[pop.path]).filter((id) => id != null).map(String))];
                if (!ids.length) continue;

                const refDocs = await refModel.find({ _id: { $in: ids } }).lean();
                const refMap = new Map(refDocs.map((rd) => [String(rd._id), rd]));

                for (const doc of docsToPopulate) {
                    const val = doc[pop.path];
                    if (val == null) continue;
                    const rd = refMap.get(String(val));
                    if (!rd) continue;
                    if (pop.select) {
                        const filtered = { _id: rd._id };
                        for (const k of pop.select.split(' ').filter(Boolean)) filtered[k] = rd[k];
                        doc[pop.path] = filtered;
                    } else {
                        doc[pop.path] = this._lean ? rd : new MongoDocument(rd, refModel, true);
                    }
                }
            }
        }

        return decorated;
    }

    then(onfulfilled, onrejected) {
        return this.execute().then(onfulfilled, onrejected);
    }

    catch(onrejected) {
        return this.execute().catch(onrejected);
    }
}

const modelsRegistry = {};

class ModelCompat {
    constructor(name, schema) {
        this.name = name;
        this.schema = schema;
        this.collectionName = collectionMap[name] || name.toLowerCase() + 's';
    }

    async getCollection() {
        return getRawCollection(this.collectionName, indexSpecsFor(this.schema));
    }

    constructorFn(data) {
        return new MongoDocument(data, this);
    }

    find(query = {}) {
        return new QueryChain(this, query, true);
    }

    findOne(query = {}) {
        return new QueryChain(this, query, false);
    }

    findById(id) {
        if (id == null) return new QueryChain(this, { _id: '__none__' }, false);
        return this.findOne({ _id: String(id) });
    }

    async create(docOrDocs) {
        const isArray = Array.isArray(docOrDocs);
        const docs = isArray ? docOrDocs : [docOrDocs];
        const out = [];
        for (const data of docs) {
            const doc = new MongoDocument(data, this);
            await doc.save();
            out.push(doc);
        }
        return isArray ? out : out[0];
    }

    async insertMany(docs = []) {
        return this.create(Array.isArray(docs) ? docs : [docs]);
    }

    async deleteOne(query) {
        return (await this.getCollection()).deleteOne(query);
    }

    async deleteMany(query) {
        return (await this.getCollection()).deleteMany(query);
    }

    async countDocuments(query) {
        return (await this.getCollection()).countDocuments(query);
    }

    withTimestamps(update) {
        if (!this.schema.options.timestamps) return update;
        const norm = normalizeUpdate(update);
        return { ...norm, $set: { ...(norm.$set || {}), updatedAt: new Date() } };
    }

    async updateOne(query, update, options = {}) {
        return (await this.getCollection()).updateOne(query, this.withTimestamps(update), options);
    }

    async updateMany(query, update, options = {}) {
        return (await this.getCollection()).updateMany(query, this.withTimestamps(update), options);
    }

    async transition(query, fields) {
        return (await this.getCollection()).transition(query, fields);
    }

    async findByIdAndUpdate(id, update, options = {}) {
        return this.findOneAndUpdate({ _id: String(id) }, update, options);
    }

    async findOneAndUpdate(query, update, options = {}) {
        const col = await this.getCollection();
        const res = await col.findOneAndUpdate(query, this.withTimestamps(update), {
            new: !!options.new,
            upsert: !!options.upsert,
        });
        if (!res) return null;
        return new MongoDocument(res, this, true);
    }
}

class Schema {
    constructor(fields, options = {}) {
        this.fields = fields;
        this.options = options;
        this.methods = {};
        this._hooks = { pre: {}, post: {} };
        this._indexes = [];
    }
    index(fields, options = {}) {
        this._indexes.push({ fields, options });
        return this;
    }
    pre(event, fn) {
        this._hooks.pre[event] = this._hooks.pre[event] || [];
        this._hooks.pre[event].push(fn);
    }
    post(event, fn) {
        this._hooks.post[event] = this._hooks.post[event] || [];
        this._hooks.post[event].push(fn);
    }
}

Schema.Types = {
    ObjectId: 'ObjectId',
    Mixed: 'Mixed',
};

const mongooseCompat = {
    Schema,
    Types: {
        ObjectId: function ObjectId(v) { return v ? String(v) : newId(); },
        Mixed: 'Mixed',
    },
    model(name, schema) {
        if (modelsRegistry[name]) return modelsRegistry[name];
        const newModel = new ModelCompat(name, schema);

        const ModelClass = function (data) {
            return newModel.constructorFn(data);
        };

        Object.setPrototypeOf(ModelClass, newModel);
        Object.setPrototypeOf(ModelClass.prototype, MongoDocument.prototype);

        modelsRegistry[name] = ModelClass;
        return ModelClass;
    },
    connect: async (uri) => {
        const url = uri || getDatabaseUrl();
        if (!url) throw new Error('DATABASE_URL is not defined!');
        await runQuery('SELECT 1');
        return { connection: { host: new URL(url).hostname } };
    },
    connection: {
        on: () => { },
    },
    setGlobalEnv,
    getActiveEnv: () => activeEnv,
    getDB,
    dbStorage,
    newId,
};

module.exports = mongooseCompat;
