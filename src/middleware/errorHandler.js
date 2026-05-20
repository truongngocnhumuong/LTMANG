'use strict';

const config = require('../config');

/**
 * Global error handler — phải đặt SAU tất cả routes
 * Express nhận ra error handler qua 4 tham số (err, req, res, next)
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const statusCode = err.statusCode || err.status || 500;
  const isDev = config.nodeEnv === 'development';

  // Log lỗi server (không log 4xx)
  if (statusCode >= 500) {
    console.error('[Error]', {
      message: err.message,
      stack: isDev ? err.stack : undefined,
      path: req.path,
      method: req.method,
    });
  }

  res.status(statusCode).json({
    error: err.code || 'INTERNAL_ERROR',
    message: err.message || 'Đã xảy ra lỗi không mong muốn',
    ...(isDev && statusCode >= 500 ? { stack: err.stack } : {}),
  });
}

/**
 * Middleware bắt route không tồn tại → 404
 */
function notFound(req, res) {
  res.status(404).json({
    error: 'NOT_FOUND',
    message: `Endpoint ${req.method} ${req.path} không tồn tại`,
  });
}

/**
 * Helper tạo lỗi có statusCode
 * @param {string} message
 * @param {number} statusCode
 * @param {string} code  Error code ngắn gọn
 */
function createError(message, statusCode = 500, code = 'ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

module.exports = { errorHandler, notFound, createError };
