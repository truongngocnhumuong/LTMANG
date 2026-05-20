'use strict';

const rateLimit = require('express-rate-limit');
const config = require('../config');

/**
 * Rate limiter chung cho API
 */
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 phút
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'RATE_LIMIT_EXCEEDED',
    message: 'Quá nhiều request, vui lòng thử lại sau',
  },
});

/**
 * Rate limiter nghiêm ngặt hơn cho vote endpoint (REST)
 * Default: 5 votes / 60 giây / IP
 */
const voteLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    // Key theo IP + room code để tránh ảnh hưởng cross-room
    return `${req.ip}:${req.params.code || 'unknown'}`;
  },
  message: {
    error: 'VOTE_RATE_LIMIT',
    message: 'Bạn đã vote quá nhiều lần, vui lòng thử lại sau',
  },
});

/**
 * Rate limiter cho tạo phòng (ngăn spam tạo phòng)
 */
const createRoomLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 giờ
  max: 10,
  message: {
    error: 'CREATE_ROOM_RATE_LIMIT',
    message: 'Bạn đã tạo quá nhiều phòng, vui lòng thử lại sau 1 giờ',
  },
});

// ─── Socket Rate Limiter (In-Memory) ─────────────────────────────────────────
// Dùng Map để track số lần gọi event 'vote' qua WebSocket per sessionToken
// Tách riêng vì REST rate limiter không cover WebSocket events

/** @type {Map<string, { count: number; resetAt: number }>} */
const _socketVoteMap = new Map();

// Tự dọn dẹp entries hết hạn mỗi 5 phút để tránh memory leak
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of _socketVoteMap) {
    if (now > entry.resetAt) _socketVoteMap.delete(key);
  }
}, 5 * 60_000);

/**
 * Kiểm tra rate limit cho WebSocket vote event
 *
 * @param {string} key           sessionToken hoặc IP của socket
 * @param {number} [windowMs]    Cửa sổ thời gian (ms), mặc định từ config
 * @param {number} [maxAttempts] Số lần tối đa trong cửa sổ, mặc định từ config
 * @returns {{ allowed: boolean; remaining: number; resetAt: number }}
 */
function socketVoteRateLimit(key, windowMs = config.rateLimit.windowMs, maxAttempts = config.rateLimit.max) {
  const now = Date.now();
  let entry = _socketVoteMap.get(key);

  // Nếu chưa có hoặc đã hết window → reset
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    _socketVoteMap.set(key, entry);
  }

  entry.count += 1;

  return {
    allowed: entry.count <= maxAttempts,
    remaining: Math.max(0, maxAttempts - entry.count),
    resetAt: entry.resetAt,
  };
}

/**
 * Kiểm tra rate limit cho Socket.IO join_room event
 * Dùng window nhỏ hơn: 10 lần / 60 giây
 *
 * @param {string} key  socketId hoặc IP
 * @returns {{ allowed: boolean }}
 */
function socketJoinRateLimit(key) {
  return socketVoteRateLimit(key + ':join', 60_000, 10);
}

module.exports = {
  apiLimiter,
  voteLimiter,
  createRoomLimiter,
  socketVoteRateLimit,
  socketJoinRateLimit,
};
