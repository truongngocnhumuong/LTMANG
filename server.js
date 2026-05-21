'use strict';

const { exec } = require('child_process');

require('dotenv').config();

const http = require('http');
const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');

const config = require('./src/config');
const { apiLimiter } = require('./src/middleware/rateLimiter');
const { errorHandler, notFound } = require('./src/middleware/errorHandler');
const apiRoutes = require('./src/routes');
const { initSocketIO } = require('./src/socket');
const { runMigrations } = require('./src/db/migrations');
const { checkConnection } = require('./src/db');

async function bootstrap() {
  // ── 1. Kiểm tra kết nối DB ──────────────────────────────────────────────
  console.log('[Server] Kiểm tra kết nối PostgreSQL...');
  try {
    const dbTime = await checkConnection();
    console.log(`[Server] ✓ PostgreSQL kết nối OK — Server time: ${dbTime.now}`);
  } catch (err) {
    console.error('[Server] ❌ Không thể kết nối PostgreSQL:', err.message);
    console.error('[Server] Kiểm tra lại thông tin DB trong .env');
    process.exit(1);
  }

  // ── 2. Chạy DB migrations ────────────────────────────────────────────────
  console.log('[Server] Chạy DB migrations...');
  await runMigrations();

  // ── 3. Khởi tạo Express ──────────────────────────────────────────────────
  const app = express();

  // Security headers
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'cdnjs.cloudflare.com'],
          styleSrc: ["'self'", "'unsafe-inline'", 'fonts.googleapis.com'],
          fontSrc: ["'self'", 'fonts.gstatic.com'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          imgSrc: ["'self'", 'data:'],
        },
      },
    })
  );

  // CORS
  app.use(cors(config.cors));

  // Body parsing
  app.use(express.json({ limit: '10kb' }));
  app.use(express.urlencoded({ extended: true, limit: '10kb' }));

  // Trust proxy (nếu chạy sau nginx/reverse proxy)
  app.set('trust proxy', 1);

  // Rate limiting chung cho tất cả /api
  app.use('/api', apiLimiter);

  // ── 4. API Routes ────────────────────────────────────────────────────────
  app.use('/api', apiRoutes);

  // ── 5. Static files (Frontend) ───────────────────────────────────────────
  app.use(
    express.static(path.join(__dirname, 'public'), {
      maxAge: config.nodeEnv === 'production' ? '1d' : 0,
    })
  );

  // SPA fallback — tất cả route không phải /api trả về index.html
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });

  // ── 6. Error handlers ────────────────────────────────────────────────────
  app.use(notFound);
  app.use(errorHandler);

  // ── 7. Tạo HTTP server + khởi tạo Socket.IO ─────────────────────────────
  const httpServer = http.createServer(app);
  const io = initSocketIO(httpServer);

  // Gắn io vào app để routes có thể dùng (req.app.get('io'))
  app.set('io', io);

  // ── 8. Bắt đầu lắng nghe ─────────────────────────────────────────────────
  httpServer.listen(config.port, () => {
    const url = `http://localhost:${config.port}`;
    console.log('\n╔══════════════════════════════════════════════════╗');
    console.log(`║  🗳️  Voting System đang chạy                    ║`);
    console.log(`║  📡 HTTP  : ${url.padEnd(36)} ║`);
    console.log(`║  🔌 WS    : ws://localhost:${config.port}                ║`);
    console.log(`║  🌿 Môi trường : ${config.nodeEnv.padEnd(30)} ║`);
    console.log('╚══════════════════════════════════════════════════╝\n');

    // Tự động mở trình duyệt khi chạy ở development
    if (config.nodeEnv !== 'production') {
      const openCmd = process.platform === 'win32'
        ? `start ${url}`
        : process.platform === 'darwin'
          ? `open ${url}`
          : `xdg-open ${url}`;
      exec(openCmd, (err) => {
        if (err) console.log(`[Server] 💡 Mở trình duyệt thủ công tại: ${url}`);
        else console.log(`[Server] 🌐 Đã mở trình duyệt → ${url}`);
      });
    }
  });

  // ── 9. Graceful shutdown ──────────────────────────────────────────────────
  const shutdown = (signal) => {
    console.log(`\n[Server] Nhận tín hiệu ${signal}, đang tắt gracefully...`);
    httpServer.close(async () => {
      const { pool } = require('./src/db');
      await pool.end();
      console.log('[Server] ✓ Đã đóng tất cả kết nối. Tạm biệt!');
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('[Server] ❌ Khởi động thất bại:', err);
  process.exit(1);
});
