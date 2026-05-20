'use strict';

const express = require('express');
const router = express.Router();

const { validateBody, schemas } = require('../middleware/validate');
const { createRoomLimiter, voteLimiter } = require('../middleware/rateLimiter');
const { createError } = require('../middleware/errorHandler');
const roomService = require('../services/roomService');
const sessionService = require('../services/sessionService');
const { submitVote } = require('../services/voteService');
const { decrypt } = require('../services/cryptoService');
const { query } = require('../db');

// ─── POST /api/rooms ─────────────────────────────────────────────────────────
// Tạo phòng bình chọn mới
router.post(
  '/',
  createRoomLimiter,
  validateBody(schemas.createRoom),
  async (req, res, next) => {
    try {
      const result = await roomService.createRoom(req.body);
      res.status(201).json({
        message: 'Tạo phòng thành công',
        room: result.room,
        options: result.options,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /api/rooms/:code ─────────────────────────────────────────────────────
// Lấy thông tin phòng + options + vote counts
router.get('/:code', async (req, res, next) => {
  try {
    const room = await roomService.getRoomByCode(req.params.code);
    if (!room) {
      return next(createError('Phòng không tồn tại', 404, 'ROOM_NOT_FOUND'));
    }
    res.json({ room });
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/rooms/:code/join ───────────────────────────────────────────────
// Tham gia phòng → tạo session, trả về token
router.post(
  '/:code/join',
  validateBody(schemas.joinRoom),
  async (req, res, next) => {
    try {
      const room = await roomService.getRoomByCode(req.params.code);
      if (!room) {
        return next(createError('Phòng không tồn tại', 404, 'ROOM_NOT_FOUND'));
      }
      if (room.status !== 'open') {
        return next(createError('Phòng đã đóng', 403, 'ROOM_CLOSED'));
      }

      // Kiểm tra phòng hết hạn
      if (room.expires_at && new Date(room.expires_at) < new Date()) {
        return next(createError('Phòng đã hết hạn', 403, 'ROOM_EXPIRED'));
      }

      const ip = req.ip || req.connection.remoteAddress;
      const session = await sessionService.createSession(
        room.id,
        req.body.nickname,
        ip
      );

      res.status(201).json({
        message: 'Tham gia phòng thành công',
        session: {
          id: session.id,
          token: session.token,
          nickname: session.nickname,
          has_voted: session.has_voted,
        },
        room: {
          id: room.id,
          room_code: room.room_code,
          title: room.title,
          description: room.description,
          status: room.status,
          expires_at: room.expires_at,
          options: room.options,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── POST /api/rooms/:code/vote ───────────────────────────────────────────────
// REST vote endpoint — dự phòng khi WebSocket không khả dụng
// Header bắt buộc: X-Session-Token: <session_token>
// Body: { encrypted_data, room_code } HOẶC { option_id } (không mã hóa — dev mode)
router.post(
  '/:code/vote',
  voteLimiter,
  async (req, res, next) => {
    try {
      const roomCode = req.params.code.toUpperCase();
      const sessionToken = req.headers['x-session-token'];

      // ── Authenticate via header ───────────────────────────────────────
      if (!sessionToken) {
        return next(createError('Thiếu X-Session-Token header', 401, 'MISSING_TOKEN'));
      }

      // ── Validate phòng ────────────────────────────────────────────────
      const room = await roomService.getRoomByCode(roomCode);
      if (!room) {
        return next(createError('Phòng không tồn tại', 404, 'ROOM_NOT_FOUND'));
      }
      if (room.status !== 'open') {
        return next(createError('Phòng đã đóng', 403, 'ROOM_CLOSED'));
      }
      if (room.expires_at && new Date(room.expires_at) < new Date()) {
        return next(createError('Phòng đã hết hạn', 403, 'ROOM_EXPIRED'));
      }

      const { encrypted_data, option_id: rawOptionId } = req.body;

      let optionId;
      let timestamp = Date.now();

      if (encrypted_data) {
        // ── Chế độ mã hóa: giải mã AES-256 payload ───────────────────
        let decrypted;
        try {
          decrypted = decrypt(encrypted_data, roomCode, sessionToken);
        } catch {
          return next(createError('Không thể giải mã payload', 400, 'DECRYPT_FAILED'));
        }
        optionId = decrypted.option_id;
        timestamp = decrypted.timestamp || timestamp;
      } else if (rawOptionId) {
        // ── Chế độ plain (không mã hóa) — cho phép trong dev ─────────
        optionId = String(rawOptionId);
      } else {
        return next(createError('Thiếu encrypted_data hoặc option_id', 400, 'INVALID_PAYLOAD'));
      }

      // ── submitVote — atomic DB transaction ────────────────────────────
      const { vote, results } = await submitVote({
        sessionToken,
        optionId,
        roomId: room.id,
        timestamp,
      });

      // ── Broadcast kết quả qua Socket.IO nếu có ────────────────────────
      const io = req.app.get('io');
      if (io) {
        io.to(roomCode).emit('result_update', {
          room_code: roomCode,
          results,
          triggered_by: 'REST vote',
        });
      }

      res.status(201).json({
        message: 'Bình chọn thành công',
        voted_option_id: optionId,
        results,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── POST /api/rooms/:code/close ─────────────────────────────────────────────
// Đóng phòng (host action) — broadcast qua Socket.IO từ client hoặc server
router.post('/:code/close', async (req, res, next) => {
  try {
    const room = await roomService.getRoomByCode(req.params.code);
    if (!room) {
      return next(createError('Phòng không tồn tại', 404, 'ROOM_NOT_FOUND'));
    }

    const closedRoom = await roomService.closeRoom(room.id);

    // Phát sự kiện đóng phòng qua Socket.IO (io được gắn vào app)
    const io = req.app.get('io');
    if (io) {
      io.to(req.params.code.toUpperCase()).emit('room_closed', {
        room_code: req.params.code.toUpperCase(),
        message: 'Phòng bình chọn đã được đóng',
      });
    }

    res.json({ message: 'Đóng phòng thành công', room: closedRoom });
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/rooms/:code/results ────────────────────────────────────────────
// Lấy kết quả tổng hợp
router.get('/:code/results', async (req, res, next) => {
  try {
    const room = await roomService.getRoomByCode(req.params.code);
    if (!room) {
      return next(createError('Phòng không tồn tại', 404, 'ROOM_NOT_FOUND'));
    }

    const results = await roomService.getResults(room.id);
    res.json({
      room_code: room.room_code,
      title: room.title,
      status: room.status,
      ...results,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

