'use strict';

const { getRoomByCode } = require('../../services/roomService');
const { getSessionByToken } = require('../../services/sessionService');
const { getVoteCounts } = require('../../services/voteService');
const { socketJoinRateLimit } = require('../../middleware/rateLimiter');
const { query } = require('../../db');

/**
 * Đăng ký các event handlers liên quan đến quản lý phòng
 *
 * @param {import('socket.io').Socket} socket
 * @param {import('socket.io').Server}  io
 */
function registerRoomHandlers(socket, io) {
  /**
   * Core logic join room — dùng chung cho 'join_room' và 'join-room'
   *
   * Bảo mật:
   *  - Rate limit: tối đa 10 lần join / 60 giây / socketId
   *  - Sanitize room_code (chỉ giữ [A-Z0-9], max 6 ký tự)
   *  - Validate session thuộc đúng phòng
   */
  async function handleJoinRoom({ room_code, session_token } = {}, callback) {
    try {
      // ── Rate limit ──────────────────────────────────────────────────────
      const rl = socketJoinRateLimit(socket.id);
      if (!rl.allowed) {
        const err = { error: 'JOIN_RATE_LIMIT', message: 'Quá nhiều lần tham gia, vui lòng thử lại sau' };
        return callback ? callback(err) : socket.emit('error', err);
      }

      // ── Validate + Sanitize ────────────────────────────────────────────
      if (!room_code || !session_token) {
        const err = { error: 'INVALID_PAYLOAD', message: 'Thiếu room_code hoặc session_token' };
        return callback ? callback(err) : socket.emit('error', err);
      }

      // Sanitize: chỉ giữ ký tự chữ/số, uppercase, tối đa 6 ký tự
      const sanitizedCode = String(room_code).replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6);
      if (sanitizedCode.length < 4) {
        const err = { error: 'INVALID_ROOM_CODE', message: 'Mã phòng không hợp lệ' };
        return callback ? callback(err) : socket.emit('error', err);
      }

      // ── Validate phòng ─────────────────────────────────────────────────
      const room = await getRoomByCode(sanitizedCode);
      if (!room) {
        const err = { error: 'ROOM_NOT_FOUND', message: 'Phòng không tồn tại' };
        return callback ? callback(err) : socket.emit('error', err);
      }

      // ── Validate session ───────────────────────────────────────────────
      // Ưu tiên preloadedSession từ auth middleware nếu token khớp
      let session = socket.data.preloadedSession;
      if (!session || session.token !== session_token || session.room_id !== room.id) {
        session = await getSessionByToken(session_token, room.id);
      }
      if (!session) {
        const err = { error: 'INVALID_SESSION', message: 'Session không hợp lệ' };
        return callback ? callback(err) : socket.emit('error', err);
      }

      // ── Join socket.io room channel ────────────────────────────────────
      socket.join(sanitizedCode);
      socket.data.roomCode = sanitizedCode;
      socket.data.sessionToken = session_token;
      socket.data.nickname = session.nickname;

      console.log(`[Room] ${session.nickname} (${socket.id}) đã vào phòng ${sanitizedCode}`);

      // ── Gửi kết quả hiện tại cho người mới vào ─────────────────────────
      const results = await getVoteCounts(room.id);

      // Dùng DB session count (tổng người đã join) thay vì socket count
      // vì socket count chỉ tính người đang online, không phản ánh đúng thực tế
      const sessionCountRows = await query(
        'SELECT COUNT(*)::int AS count FROM sessions WHERE room_id = $1',
        [room.id]
      );
      const participantCount = sessionCountRows[0].count;

      const joinedResponse = {
        success: true,
        room_code: sanitizedCode,
        participant_count: participantCount,
        current_results: results,
        has_voted: session.has_voted,
      };

      if (callback) callback(null, joinedResponse);
      else socket.emit('joined_room', joinedResponse);

      // ── Thông báo cho người khác trong phòng ──────────────────────────
      socket.to(sanitizedCode).emit('participant_joined', {
        nickname: session.nickname,
        participant_count: participantCount,
      });
    } catch (err) {
      console.error('[Room] Lỗi join_room:', err.message);
      const errorResponse = { error: 'JOIN_ERROR', message: err.message };
      if (callback) callback(errorResponse);
      else socket.emit('error', errorResponse);
    }
  }

  // Event 'join_room' — tên gốc (snake_case)
  socket.on('join_room', async (data, callback) => handleJoinRoom(data, callback));

  // Event 'join-room' — alias theo spec Stage 2 (kebab-case)
  socket.on('join-room', async (data, callback) => handleJoinRoom(data, callback));

  /**
   * Event: "leave_room"
   * Client gửi khi thoát khỏi phòng (optional, disconnect tự handle)
   */
  socket.on('leave_room', ({ room_code } = {}) => {
    if (!room_code) return;
    const channel = String(room_code).toUpperCase().slice(0, 6);
    socket.leave(channel);
    console.log(`[Room] ${socket.data.nickname || socket.id} rời phòng ${channel}`);
  });

  /**
   * Xử lý disconnect — thông báo participant_left cho phòng
   */
  socket.on('disconnect', async () => {
    const { roomCode, nickname } = socket.data || {};
    if (roomCode) {
      console.log(`[Room] ${nickname || socket.id} ngắt kết nối khỏi phòng ${roomCode}`);
      try {
        // Dùng DB session count để participant_count không giảm khi ai đó offline tạm
        const room = await require('../../services/roomService').getRoomByCode(roomCode);
        let participantCount = 0;
        if (room) {
          const rows = await query(
            'SELECT COUNT(*)::int AS count FROM sessions WHERE room_id = $1',
            [room.id]
          );
          participantCount = rows[0].count;
        }
        socket.to(roomCode).emit('participant_left', {
          nickname: nickname || 'Người dùng ẩn danh',
          participant_count: participantCount,
        });
      } catch {
        // Ignore nếu io đã shutdown
      }
    }
  });
}

module.exports = { registerRoomHandlers };

