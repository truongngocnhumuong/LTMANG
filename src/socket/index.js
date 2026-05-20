'use strict';

const { Server } = require('socket.io');
const config = require('../config');
const { registerVoteHandlers } = require('./handlers/voteHandler');
const { registerRoomHandlers } = require('./handlers/roomHandler');
const { getSessionByToken } = require('../services/sessionService');

/**
 * Khởi tạo và cấu hình Socket.IO server
 *
 * @param {import('http').Server} httpServer
 * @returns {import('socket.io').Server}
 */
function initSocketIO(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: config.cors.origin,
      methods: ['GET', 'POST'],
      credentials: true,
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ['websocket', 'polling'],
  });

  // ── Bảo mật: Socket Authentication Middleware ────────────────────────────
  // Chạy trước khi connection được thiết lập
  // Client phải gửi session_token trong handshake auth HOẶC để trống (guest)
  // Nếu gửi token nhưng token không hợp lệ → từ chối kết nối
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.session_token
        || socket.handshake.query?.session_token;

      if (token) {
        // Có token → validate
        const session = await getSessionByToken(token);
        if (!session) {
          // Token tồn tại nhưng không hợp lệ → reject
          return next(new Error('AUTH_INVALID_TOKEN'));
        }
        // Lưu session vào socket data để handlers dùng lại (không cần query lại)
        socket.data.preloadedSession = session;
        socket.data.sessionToken = token;
        console.log(`[Socket.IO] Auth OK: ${session.nickname} (${socket.id})`);
      } else {
        // Không có token → guest mode, vẫn cho kết nối (join_room sẽ validate)
        console.log(`[Socket.IO] Guest connect: ${socket.id} (${socket.handshake.address})`);
      }

      next();
    } catch (err) {
      console.error('[Socket.IO] Auth middleware lỗi:', err.message);
      next(new Error('AUTH_ERROR'));
    }
  });

  // ── Connection handler ────────────────────────────────────────────────────
  io.on('connection', (socket) => {
    const ip = socket.handshake.address;
    const mode = socket.data.sessionToken ? 'authenticated' : 'guest';
    console.log(`[Socket.IO] Client kết nối: ${socket.id} (IP: ${ip}) [${mode}]`);

    // Đăng ký handlers cho socket này
    registerRoomHandlers(socket, io);
    registerVoteHandlers(socket, io);

    // Log disconnect
    socket.on('disconnect', (reason) => {
      console.log(`[Socket.IO] Client ngắt kết nối: ${socket.id} — Lý do: ${reason}`);
    });

    // Bắt lỗi không xử lý được
    socket.on('error', (err) => {
      console.error(`[Socket.IO] Lỗi socket ${socket.id}:`, err.message);
    });
  });

  // Log tổng số connections mỗi 30 giây (chỉ trong dev)
  if (config.nodeEnv === 'development') {
    setInterval(async () => {
      const sockets = await io.fetchSockets();
      console.log(`[Socket.IO] Đang hoạt động: ${sockets.length} kết nối`);
    }, 30_000);
  }

  return io;
}

module.exports = { initSocketIO };

