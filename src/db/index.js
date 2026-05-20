'use strict';

const { Pool } = require('pg');
const config = require('../config');

// Singleton pool — tái sử dụng connections
const pool = new Pool(config.db);

pool.on('connect', () => {
  if (config.nodeEnv === 'development') {
    console.log('[DB] Kết nối PostgreSQL mới được tạo');
  }
});

pool.on('error', (err) => {
  console.error('[DB] Lỗi PostgreSQL pool:', err.message);
});

/**
 * Thực thi query với params, trả về rows
 * @param {string} text  SQL query string
 * @param {Array}  params Query parameters
 * @returns {Promise<Array>}
 */
async function query(text, params = []) {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;
    if (config.nodeEnv === 'development') {
      console.log(`[DB] Query (${duration}ms): ${text.substring(0, 80)}`);
    }
    return result.rows;
  } catch (err) {
    console.error('[DB] Query error:', err.message);
    throw err;
  }
}

/**
 * Lấy một client từ pool (dùng cho transactions)
 */
async function getClient() {
  return pool.connect();
}

/**
 * Chạy nhiều queries trong 1 transaction
 * @param {Function} callback  async (client) => { ... }
 */
async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Kiểm tra kết nối DB có sẵn không
 */
async function checkConnection() {
  const rows = await query('SELECT NOW() AS now');
  return rows[0];
}

module.exports = { query, getClient, withTransaction, checkConnection, pool };
