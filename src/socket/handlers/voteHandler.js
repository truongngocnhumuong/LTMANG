'use strict';

const { decrypt, encrypt } = require('../../services/cryptoService');
const { getSessionByToken } = require('../../services/sessionService');
const { submitVote } = require('../../services/voteService');
const { socketVoteRateLimit } = require('../../middleware/rateLimiter');

/**
 * Debounce broadcast buffer — gom nhiều vote trong 100ms thành 1 lần emit
 *
 * Map<roomCode, { timer: NodeJS.Timeout, latestResults: Object, triggeredBy: string }>
 *
 * Phase 4 Optimization: Thay vì emit ngay sau mỗi vote, gom lại
 * Nếu phòng nhận ≥ 2 votes trong 100ms → chỉ emit 1 lần với kết quả cuối cùng
 */
const broadcastBuffer = new Map();

/**
 * PHASE 4 — ROOM-LEVEL SYMMETRIC ENCRYPTION for result_update
 *
 * Server gửi result_update dưới dạng cipher thay vì plain JSON.
 * Key = deriveRoomKey(roomCode) dùng chung cho tất cả client trong phòng.
 * Client (socket.js _maybeDecrypt) sẽ dùng roomCode để decrypt.
 *
 * Dùng roomCode làm "sessionToken" phía server vì đây là key phòng —
 * không phải key cá nhân. Client biết roomCode nên tái tạo được key.
 */
const ROOM_BROADCAST_SALT = 'voteroom-broadcast-v1';

function encryptBroadcast(results, roomCode) {
  try {
    // Key = roomCode:ROOM_BROADCAST_SALT — tất cả client trong phòng đều biết
    return encrypt(results, roomCode, ROOM_BROADCAST_SALT);
  } catch {
    return null; // Fallback plain nếu encrypt lỗi
  }
}

/**
 * Debounce emit result_update cho 1 phòng.
 * Mỗi lần gọi → cancel timer cũ → set timer 100ms mới.
 * Khi timer cháy → emit 1 lần duy nhất.
 *
 * @param {import('socket.io').Server} io
 * @param {string} roomCode
 * @param {Object} results  — kết quả mới nhất
 * @param {string} triggeredBy — nickname người vote
 */
function scheduleBroadcast(io, roomCode, results, triggeredBy) {
  const existing = broadcastBuffer.get(roomCode);
  if (existing) {
    clearTimeout(existing.timer);
  }

  const timer = setTimeout(() => {
    broadcastBuffer.delete(roomCode);

    // Encrypt payload trước khi broadcast
    const encryptedData = encryptBroadcast(results, roomCode);

    const payload = encryptedData
      ? {
          encrypted_data: encryptedData,
          room_code: roomCode,
          // Metadata không mã hóa để client biết có payload mới
          _meta: { triggered_by: triggeredBy, ts: Date.now() },
        }
      : { room_code: roomCode, results, triggered_by: triggeredBy }; // fallback

    io.to(roomCode).emit('result_update', payload);

    console.log(
      `[Broadcast] Debounced emit → phòng ${roomCode} (triggered_by: ${triggeredBy})`
    );
  }, 100);

  broadcastBuffer.set(roomCode, { timer, latestResults: results, triggeredBy });
}

/**
 * Đăng ký các event handlers liên quan đến vote cho một socket kết nối
 *
 * @param {import('socket.io').Socket} socket
 * @param {import('socket.io').Server}  io
 */
function registerVoteHandlers(socket, io) {
  /**
   * Xử lý core logic vote — dùng chung cho cả 'vote' và 'submit-vote' event
   *
   * Flow:
   *  1. Socket Rate Limit (per sessionToken, chống spam WS)
   *  2. Validate payload fields
   *  3. Lấy session (ưu tiên preloaded từ auth middleware)
   *  4. AES-256 Decrypt payload
   *  5. Validate option_id + timestamp (anti-replay)
   *  6. submitVote() → atomic DB transaction
   *  7. Debounce broadcast kết quả mới tới toàn phòng (Phase 4)
   */
  async function handleVote(payload, callback) {
    const start = Date.now();
    try {
      const { encrypted_data, session_token, room_code } = payload || {};

      // ── Bước 1: Validate input cơ bản ──────────────────────────────────
      if (!encrypted_data || !session_token || !room_code) {
        const err = { error: 'INVALID_PAYLOAD', message: 'Thiếu encrypted_data, session_token hoặc room_code' };
        return callback ? callback(err) : socket.emit('vote_error', err);
      }

      // Sanitize room_code
      const sanitizedRoomCode = String(room_code).toUpperCase().slice(0, 6);

      // ── Bước 2: Socket Rate Limit (per sessionToken) ────────────────────
      const rl = socketVoteRateLimit(session_token);
      if (!rl.allowed) {
        const resetSec = Math.ceil((rl.resetAt - Date.now()) / 1000);
        const err = {
          error: 'SOCKET_RATE_LIMIT',
          message: `Quá nhiều lần thử. Vui lòng thử lại sau ${resetSec} giây`,
        };
        console.warn(`[Vote] Rate limit: ${socket.id} (token: ${session_token.slice(0, 8)}...)`);
        return callback ? callback(err) : socket.emit('vote_error', err);
      }

      // ── Bước 3: Lấy session ──────────────────────────────────────────────
      // Ưu tiên dùng preloadedSession từ auth middleware (tránh query DB thêm)
      let session = socket.data.preloadedSession;
      if (!session || session.token !== session_token) {
        session = await getSessionByToken(session_token);
      }
      if (!session) {
        const err = { error: 'INVALID_SESSION', message: 'Session không hợp lệ hoặc đã hết hạn' };
        return callback ? callback(err) : socket.emit('vote_error', err);
      }

      // ── Bước 4: AES-256 Decrypt ──────────────────────────────────────────
      let decryptedPayload;
      try {
        decryptedPayload = decrypt(encrypted_data, sanitizedRoomCode, session_token);
      } catch {
        const err = { error: 'DECRYPT_FAILED', message: 'Không thể giải mã dữ liệu vote — key sai hoặc dữ liệu hỏng' };
        return callback ? callback(err) : socket.emit('vote_error', err);
      }

      // ── Bước 5: Validate decrypted fields ───────────────────────────────
      const { option_id, timestamp } = decryptedPayload;
      if (!option_id || typeof option_id !== 'string') {
        const err = { error: 'INVALID_PAYLOAD', message: 'option_id không hợp lệ' };
        return callback ? callback(err) : socket.emit('vote_error', err);
      }
      if (!timestamp || typeof timestamp !== 'number') {
        const err = { error: 'INVALID_PAYLOAD', message: 'timestamp không hợp lệ' };
        return callback ? callback(err) : socket.emit('vote_error', err);
      }

      // ── Bước 6: submitVote (atomic DB) ──────────────────────────────────
      const { vote, results } = await submitVote({
        sessionToken: session_token,
        optionId: option_id,
        roomId: session.room_id,
        timestamp,
      });

      // ── Bước 7: Response + Debounced Broadcast ───────────────────────────
      const successResponse = {
        success: true,
        message: 'Bình chọn thành công!',
        voted_option_id: option_id,
      };
      if (callback) callback(null, successResponse);
      else socket.emit('vote_success', successResponse);

      // Phase 4: Debounce broadcast — gom nhiều vote trong 100ms thành 1 emit
      scheduleBroadcast(io, sanitizedRoomCode, results, session.nickname);

      const elapsed = Date.now() - start;
      console.log(
        `[Vote] ✅ ${session.nickname} vote option ${option_id.slice(0, 8)}... ` +
        `phòng ${sanitizedRoomCode} (${elapsed}ms) [debounced]`
      );
    } catch (err) {
      const errorResponse = {
        error: err.code || 'VOTE_ERROR',
        message: err.message || 'Bình chọn thất bại',
      };
      console.error('[Vote] ❌ Lỗi xử lý vote:', err.message);
      if (callback) callback(errorResponse);
      else socket.emit('vote_error', errorResponse);
    }
  }

  // Event 'vote' — tên gốc
  socket.on('vote', async (payload, callback) => handleVote(payload, callback));

  // Event 'submit-vote' — alias theo spec Stage 2 (kebab-case)
  socket.on('submit-vote', async (payload, callback) => handleVote(payload, callback));
}

module.exports = { registerVoteHandlers };
