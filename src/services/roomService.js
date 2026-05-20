'use strict';

const { query, withTransaction } = require('../db');
const { generateRoomCode } = require('./cryptoService');
const { createError } = require('../middleware/errorHandler');

/**
 * Tạo phòng bình chọn mới cùng với danh sách options
 *
 * @param {Object} data
 * @param {string} data.title
 * @param {string} [data.description]
 * @param {string} data.host_name
 * @param {string[]} data.options       Mảng label options
 * @param {number}  [data.expires_minutes]
 * @returns {Promise<Object>}  { room, options }
 */
async function createRoom(data) {
  const { title, description, host_name, options, expires_minutes } = data;

  // Tạo room_code duy nhất — thử tối đa 5 lần nếu trùng
  let room_code = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateRoomCode();
    const existing = await query(
      'SELECT id FROM rooms WHERE room_code = $1',
      [candidate]
    );
    if (existing.length === 0) {
      room_code = candidate;
      break;
    }
  }
  if (!room_code) {
    throw createError('Không thể tạo mã phòng duy nhất, vui lòng thử lại', 500, 'ROOM_CODE_COLLISION');
  }

  const expires_at = expires_minutes
    ? new Date(Date.now() + expires_minutes * 60_000).toISOString()
    : null;

  return withTransaction(async (client) => {
    // Tạo room
    const roomResult = await client.query(
      `INSERT INTO rooms (room_code, title, description, host_name, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [room_code, title, description || null, host_name, expires_at]
    );
    const room = roomResult.rows[0];

    // Tạo options
    const createdOptions = [];
    for (let i = 0; i < options.length; i++) {
      const optResult = await client.query(
        `INSERT INTO options (room_id, label, order_index)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [room.id, options[i], i]
      );
      createdOptions.push(optResult.rows[0]);
    }

    return { room, options: createdOptions };
  });
}

/**
 * Lấy thông tin phòng + options + số vote hiện tại theo room_code
 *
 * @param {string} roomCode  Mã phòng 6 ký tự
 * @returns {Promise<Object|null>}
 */
async function getRoomByCode(roomCode) {
  const rooms = await query(
    'SELECT * FROM rooms WHERE room_code = $1',
    [roomCode.toUpperCase()]
  );
  if (rooms.length === 0) return null;

  const room = rooms[0];

  // Lấy options kèm vote count
  const options = await query(
    `SELECT o.id, o.label, o.order_index,
            COUNT(v.id)::int AS vote_count
     FROM options o
     LEFT JOIN votes v ON v.option_id = o.id
     WHERE o.room_id = $1
     GROUP BY o.id, o.label, o.order_index
     ORDER BY o.order_index`,
    [room.id]
  );

  // Tổng số người tham gia
  const sessionCount = await query(
    'SELECT COUNT(*)::int AS count FROM sessions WHERE room_id = $1',
    [room.id]
  );

  return {
    ...room,
    options,
    participant_count: sessionCount[0].count,
  };
}

/**
 * Đóng phòng bình chọn
 *
 * @param {string} roomId  UUID của phòng
 * @returns {Promise<Object>}  Room đã cập nhật
 */
async function closeRoom(roomId) {
  const rows = await query(
    `UPDATE rooms SET status = 'closed' WHERE id = $1 RETURNING *`,
    [roomId]
  );
  if (rows.length === 0) {
    throw createError('Phòng không tồn tại', 404, 'ROOM_NOT_FOUND');
  }
  return rows[0];
}

/**
 * Lấy kết quả tổng hợp của phòng (aggregate vote counts + %)
 *
 * @param {string} roomId
 * @returns {Promise<Object>}
 */
async function getResults(roomId) {
  const options = await query(
    `SELECT o.id, o.label, o.order_index,
            COUNT(v.id)::int AS vote_count
     FROM options o
     LEFT JOIN votes v ON v.option_id = o.id
     WHERE o.room_id = $1
     GROUP BY o.id, o.label, o.order_index
     ORDER BY o.order_index`,
    [roomId]
  );

  const totalVotes = options.reduce((sum, o) => sum + o.vote_count, 0);

  return {
    options: options.map((o) => ({
      ...o,
      percentage: totalVotes > 0
        ? Math.round((o.vote_count / totalVotes) * 100)
        : 0,
    })),
    total_votes: totalVotes,
  };
}

module.exports = { createRoom, getRoomByCode, closeRoom, getResults };
