'use strict';

const { query, withTransaction } = require('../db');
const { validateSessionForVote, markVoted } = require('./sessionService');
const { getResults } = require('./roomService');
const { isTimestampValid } = require('./cryptoService');
const { createError } = require('../middleware/errorHandler');

/**
 * Xử lý lượt vote từ client
 *
 * Flow:
 *  1. Validate session (chưa vote + phòng mở)
 *  2. Anti-replay: kiểm tra timestamp ±30s
 *  3. Kiểm tra option thuộc đúng phòng
 *  4. Atomic: INSERT vote + UPDATE session.has_voted
 *  5. Trả về kết quả mới nhất
 *
 * @param {Object} params
 * @param {string} params.sessionToken  Token của session
 * @param {string} params.optionId      UUID option được chọn
 * @param {string} params.roomId        UUID phòng
 * @param {number} params.timestamp     Unix ms từ client (anti-replay)
 * @returns {Promise<Object>}  { vote, results }
 */
async function submitVote({ sessionToken, optionId, roomId, timestamp }) {
  // 1. Validate session
  const session = await validateSessionForVote(sessionToken, roomId);

  // 2. Anti-replay timestamp check
  if (!isTimestampValid(timestamp)) {
    throw createError(
      'Timestamp không hợp lệ — có thể là replay attack',
      400,
      'INVALID_TIMESTAMP'
    );
  }

  // 3. Kiểm tra option thuộc đúng phòng
  const options = await query(
    'SELECT id FROM options WHERE id = $1 AND room_id = $2',
    [optionId, roomId]
  );
  if (options.length === 0) {
    throw createError('Lựa chọn không hợp lệ', 400, 'INVALID_OPTION');
  }

  // 4. Atomic transaction: INSERT vote + mark session voted
  let vote;
  await withTransaction(async (client) => {
    const voteResult = await client.query(
      `INSERT INTO votes (room_id, option_id, session_id)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [roomId, optionId, session.id]
    );
    vote = voteResult.rows[0];

    await client.query(
      'UPDATE sessions SET has_voted = TRUE WHERE id = $1',
      [session.id]
    );
  });

  // 5. Lấy kết quả mới nhất để broadcast
  const results = await getResults(roomId);

  return { vote, results };
}

/**
 * Lấy vote counts hiện tại của phòng (không cần auth)
 *
 * @param {string} roomId
 * @returns {Promise<Object>}
 */
async function getVoteCounts(roomId) {
  return getResults(roomId);
}

module.exports = { submitVote, getVoteCounts };
