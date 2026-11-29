const db = require('./dbCompat');

/**
 * Checks the Postgres (Neon) connection using DATABASE_URL.
 * Tables are created automatically on first use by dbCompat.
 * @returns {Promise<void>}
 */
const connectDB = async () => {
  try {
    const conn = await db.connect(process.env.DATABASE_URL);
    console.log(`✅ Postgres (Neon) connected: ${conn.connection.host}`);

    if (!process.env.ADMIN_PASSWORD) {
      console.warn('⚠️ ADMIN_PASSWORD is not configured. Admin login is disabled until it is set.');
    }
  } catch (error) {
    console.error(`❌ Postgres connection error: ${error.message}`);
    throw error;
  }
};

module.exports = connectDB;
