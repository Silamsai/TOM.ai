/**
 * textEdits.js — apply find/replace edits to a file and show the result as a diff.
 */
const CONTEXT_LINES = 3;
const MAX_LCS_CELLS = 250000;

/**
 * Applies edits to the original text. Each `find` must occur exactly once, so an
 * edit can never land in the wrong place. Files with CRLF line endings keep them.
 */
const applyEdits = (original, edits) => {
  const crlf = /\r\n/.test(original) && !/(^|[^\r])\n/.test(original);
  const toLf = (s) => String(s ?? '').replace(/\r\n/g, '\n');
  const text = crlf ? toLf(original) : original;

  const placed = edits.map(({ find, replace }, i) => {
    const needle = crlf ? toLf(find) : String(find ?? '');
    const label = `Edit ${i + 1}`;
    if (!needle) throw new Error(`${label}: "find" is empty.`);
    const start = text.indexOf(needle);
    if (start < 0) throw new Error(`${label}: the "find" text is not in the file. Read the file again and copy it exactly.`);
    if (text.indexOf(needle, start + 1) >= 0) throw new Error(`${label}: the "find" text appears more than once. Include more surrounding lines.`);
    return { start, end: start + needle.length, replace: crlf ? toLf(replace) : String(replace ?? '') };
  }).sort((a, b) => a.start - b.start);

  let out = '';
  let pos = 0;
  for (const edit of placed) {
    if (edit.start < pos) throw new Error('Two edits overlap. Combine them into one.');
    out += text.slice(pos, edit.start) + edit.replace;
    pos = edit.end;
  }
  out += text.slice(pos);
  return crlf ? out.replace(/\n/g, '\r\n') : out;
};

/** Line operations turning a into b: [' '|'-'|'+', line] */
const diffLines = (a, b) => {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;

  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const ops = a.slice(0, head).map((l) => [' ', l]);

  if (x.length * y.length > MAX_LCS_CELLS) {
    // Too big to align line by line: show it as one replaced block
    ops.push(...x.map((l) => ['-', l]), ...y.map((l) => ['+', l]));
  } else {
    const lcs = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { ops.push([' ', x[i]]); i++; j++; }
      else if (i < x.length && (j >= y.length || lcs[i + 1][j] >= lcs[i][j + 1])) ops.push(['-', x[i++]]);
      else ops.push(['+', y[j++]]);
    }
  }
  ops.push(...a.slice(a.length - tail).map((l) => [' ', l]));
  return ops;
};

/** Characters that can hide or reorder code on screen are written out, e.g. ⟨U+202E⟩. */
const showHidden = (line) =>
  line.replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069]/g, (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase()}⟩`);

/** Unified diff of two texts (null = file does not exist), with line counts. */
const unifiedDiff = (before, after) => {
  // The empty string after a final newline is only worth showing when that newline changes
  const endsWithNewline = (t) => !t || t.endsWith('\n');
  const trim = endsWithNewline(before) && endsWithNewline(after);
  const split = (t) => {
    if (!t) return [];
    const lines = t.replace(/\r\n/g, '\n').split('\n');
    return trim ? lines.slice(0, -1) : lines;
  };
  const ops = diffLines(split(before), split(after));
  const additions = ops.filter(([op]) => op === '+').length;
  const deletions = ops.filter(([op]) => op === '-').length;

  const keep = new Uint8Array(ops.length);
  ops.forEach(([op], i) => {
    if (op === ' ') return;
    keep.fill(1, Math.max(0, i - CONTEXT_LINES), Math.min(ops.length, i + CONTEXT_LINES + 1));
  });

  const out = [];
  let oldLine = 1;
  let newLine = 1;
  for (let i = 0; i < ops.length; i++) {
    if (keep[i] && !keep[i - 1]) {
      let end = i;
      while (end < ops.length && keep[end]) end++;
      const hunk = ops.slice(i, end);
      const oldCount = hunk.filter(([op]) => op !== '+').length;
      const newCount = hunk.filter(([op]) => op !== '-').length;
      out.push(`@@ -${oldCount ? oldLine : oldLine - 1},${oldCount} +${newCount ? newLine : newLine - 1},${newCount} @@`);
    }
    const [op, line] = ops[i];
    if (keep[i]) out.push(op + showHidden(line));
    if (op !== '+') oldLine++;
    if (op !== '-') newLine++;
  }
  return { diff: out.join('\n'), additions, deletions };
};

module.exports = { applyEdits, unifiedDiff };
