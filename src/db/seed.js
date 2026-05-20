'use strict';

require('dotenv').config();
const { pool } = require('./index');
const { generateRoomCode } = require('../services/cryptoService');

async function seed() {
  const client = await pool.connect();
  try {
    console.log('[Seed] Xóa dữ liệu cũ...');
    await client.query('DELETE FROM votes');
    await client.query('DELETE FROM sessions');
    await client.query('DELETE FROM options');
    await client.query('DELETE FROM rooms');

    console.log('[Seed] Tạo phòng mẫu...');
    const roomCode = 'DEMO01';

    const roomResult = await client.query(
      `INSERT INTO rooms (room_code, title, description, host_name, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        roomCode,
        'Ngôn ngữ lập trình bạn yêu thích?',
        'Bình chọn cho môn Lập trình mạng',
        'Admin',
        new Date(Date.now() + 60 * 60_000).toISOString(), // 1 giờ
      ]
    );
    const room = roomResult.rows[0];

    const optionLabels = ['Python', 'JavaScript', 'Java', 'Go', 'Rust'];
    for (let i = 0; i < optionLabels.length; i++) {
      await client.query(
        `INSERT INTO options (room_id, label, order_index) VALUES ($1, $2, $3)`,
        [room.id, optionLabels[i], i]
      );
    }

    console.log(`[Seed] ✅ Phòng demo tạo thành công! Mã phòng: ${roomCode}`);
    console.log(`[Seed]    → Truy cập: http://localhost:3000/vote.html?code=${roomCode}`);
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('[Seed] ❌ Lỗi:', err.message);
  process.exit(1);
});
