'use strict';

const express = require('express');
const router = express.Router();
const roomsRouter = require('./rooms');

// Health check
router.get('/health', async (req, res) => {
  try {
    const { checkConnection } = require('../db');
    const dbTime = await checkConnection();
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      db: dbTime.now,
    });
  } catch (err) {
    res.status(503).json({ status: 'error', message: 'DB không kết nối được' });
  }
});

// Mount routes
router.use('/rooms', roomsRouter);

module.exports = router;
