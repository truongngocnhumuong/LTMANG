'use strict';

const crypto = require('crypto');
const { query } = require('../db');
const { createError } = require('../middleware/errorHandler');

/**
 * Tạo session token ngẫu nhiên an toàn
 * @returns {string}  64 ký tự hex
 */
function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Tạo session cho người tham gia phòng
 *
 * @param {string} roomId    UUID phòng
 * @param {string} nickname  Tên người dùng
 * @param {string} ipAddress IP của client
 * @returns {Promise<Object>}  { session, token }
 */
async function createSession(roomId, nickname, ipAddress) {
  const token = generateToken();

  const rows = await query(
    `INSERT INTO sessions (room_id, nickname, token, ip_address)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [roomId, nickname, token, ipAddress || null]
  );

  return rows[0];
}

/**
 * Tìm session theo token và kiểm tra thuộc đúng phòng
 *
 * @param {string} token    Session token từ client
 * @param {string} roomId   UUID phòng cần kiểm tra (optional, nếu có sẽ validate)
 * @returns {Promise<Object|null>}
 */
async function getSessionByToken(token, roomId = null) {
  let sql = 'SELECT * FROM sessions WHERE token = $1';
  const params = [token];

  if (roomId) {
    sql += ' AND room_id = $2';
    params.push(roomId);
  }

  const rows = await query(sql, params);
  return rows[0] || null;
}

/**
 * Validate token + kiểm tra chưa vote + phòng đang mở
 *
 * @param {string} token
 * @param {string} roomId
 * @returns {Promise<Object>}  Session object
 * @throws {Error}  Nếu token không hợp lệ hoặc đã vote
 */
async function validateSessionForVote(token, roomId) {
  const rows = await query(
    `SELECT s.*, r.status AS room_status
     FROM sessions s
     JOIN rooms r ON r.id = s.room_id
     WHERE s.token = $1 AND s.room_id = $2`,
    [token, roomId]
  );

  if (rows.length === 0) {
    throw createError('Session không hợp lệ', 401, 'INVALID_SESSION');
  }

  const session = rows[0];

  if (session.room_status !== 'open') {
    throw createError('Phòng đã đóng, không thể vote', 403, 'ROOM_CLOSED');
  }

  if (session.has_voted) {
    throw createError('Bạn đã bình chọn rồi', 409, 'ALREADY_VOTED');
  }

  return session;
}

/**
 * Đánh dấu session đã vote
 *
 * @param {string} sessionId  UUID session
 * @returns {Promise<void>}
 */
async function markVoted(sessionId) {
  await query(
    'UPDATE sessions SET has_voted = TRUE WHERE id = $1',
    [sessionId]
  );
}

module.exports = {
  createSession,
  getSessionByToken,
  validateSessionForVote,
  markVoted,
};
