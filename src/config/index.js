'use strict';

require('dotenv').config();

const config = {
  port: parseInt(process.env.PORT, 10) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',

  db: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || 5432,
    database: process.env.DB_NAME || 'voting_db',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    // Connection pool
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
  },

  cors: {
    origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    credentials: true,
  },

  crypto: {
    secret: process.env.CRYPTO_SECRET,
  },

  session: {
    secret: process.env.SESSION_SECRET,
  },

  rateLimit: {
    windowMs: parseInt(process.env.VOTE_RATE_LIMIT_WINDOW, 10) || 60000,
    max: parseInt(process.env.VOTE_RATE_LIMIT_MAX, 10) || 5,
  },
};

// Validate bắt buộc
const required = ['CRYPTO_SECRET', 'SESSION_SECRET'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length > 0) {
  console.error(`[Config] Thiếu biến môi trường bắt buộc: ${missing.join(', ')}`);
  process.exit(1);
}

module.exports = config;
