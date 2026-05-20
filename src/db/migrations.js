'use strict';

const { pool } = require('./index');

/**
 * Chạy tất cả migrations để tạo schema DB
 * Sử dụng IF NOT EXISTS → an toàn khi chạy nhiều lần
 */
async function runMigrations() {
  const client = await pool.connect();
  try {
    console.log('[Migration] Bắt đầu chạy migrations...');

    await client.query('BEGIN');

    // Bảng rooms — thông tin phòng bình chọn
    await client.query(`
      CREATE TABLE IF NOT EXISTS rooms (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        room_code   VARCHAR(6)  NOT NULL UNIQUE,
        title       VARCHAR(200) NOT NULL,
        description TEXT,
        host_name   VARCHAR(50)  NOT NULL,
        status      VARCHAR(10)  NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'closed')),
        expires_at  TIMESTAMPTZ,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[Migration] ✓ Bảng rooms');

    // Bảng options — các lựa chọn bình chọn trong mỗi phòng
    await client.query(`
      CREATE TABLE IF NOT EXISTS options (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        room_id     UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        label       VARCHAR(100) NOT NULL,
        order_index INT NOT NULL DEFAULT 0,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[Migration] ✓ Bảng options');

    // Bảng sessions — người tham gia phòng
    await client.query(`
      CREATE TABLE IF NOT EXISTS sessions (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        room_id     UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        nickname    VARCHAR(50) NOT NULL,
        token       VARCHAR(128) NOT NULL UNIQUE,
        ip_address  VARCHAR(45),
        has_voted   BOOLEAN NOT NULL DEFAULT FALSE,
        joined_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[Migration] ✓ Bảng sessions');

    // Bảng votes — bản ghi mỗi lượt vote
    await client.query(`
      CREATE TABLE IF NOT EXISTS votes (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        room_id     UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        option_id   UUID NOT NULL REFERENCES options(id) ON DELETE CASCADE,
        session_id  UUID NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
        voted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[Migration] ✓ Bảng votes (UNIQUE session_id → mỗi người chỉ vote 1 lần)');

    // Indexes để tăng tốc queries phổ biến
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_rooms_room_code   ON rooms(room_code);
      CREATE INDEX IF NOT EXISTS idx_options_room_id   ON options(room_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_room_id  ON sessions(room_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_token    ON sessions(token);
      CREATE INDEX IF NOT EXISTS idx_votes_room_id     ON votes(room_id);
      CREATE INDEX IF NOT EXISTS idx_votes_option_id   ON votes(option_id);
    `);
    console.log('[Migration] ✓ Indexes');

    await client.query('COMMIT');
    console.log('[Migration] ✅ Tất cả migrations hoàn thành!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[Migration] ❌ Migration thất bại:', err.message);
    throw err;
  } finally {
    client.release();
  }
}

// Cho phép chạy trực tiếp: node src/db/migrations.js
if (require.main === module) {
  runMigrations()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}

module.exports = { runMigrations };
