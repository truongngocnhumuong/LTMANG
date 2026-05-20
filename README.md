# 🗳️ Real-Time Voting System

Hệ thống bình chọn trực tiếp sử dụng **Node.js + Socket.IO + PostgreSQL** với mã hóa **AES-256** trên toàn bộ dữ liệu WebSocket.

> **Môn học:** Lập trình Mạng  
> **Stack:** Node.js · Express · Socket.IO · PostgreSQL · Vanilla HTML/CSS/JS

---

## 📋 Yêu cầu hệ thống

| Phần mềm | Phiên bản tối thiểu | Link tải |
|---|---|---|
| Node.js | 18.x trở lên | https://nodejs.org |
| npm | 9.x trở lên | (kèm theo Node.js) |
| PostgreSQL | 14.x trở lên | https://www.postgresql.org/download |

---

## 🚀 Hướng dẫn cài đặt từng bước

### Bước 1 — Cài đặt PostgreSQL

1. Truy cập https://www.postgresql.org/download và tải bản phù hợp với hệ điều hành.
2. Chạy file cài đặt, giữ nguyên các tùy chọn mặc định.
3. Khi được hỏi **mật khẩu cho tài khoản `postgres`**, hãy đặt một mật khẩu và **ghi nhớ lại** — bạn sẽ cần điền vào file `.env` ở bước 4.
4. Cổng mặc định là `5432`, giữ nguyên.
5. Hoàn tất cài đặt và khởi động dịch vụ PostgreSQL.

> **Kiểm tra:** Mở terminal và chạy `psql --version`. Nếu hiển thị số phiên bản thì cài đặt thành công.

---

### Bước 2 — Tạo database

Mở **psql** (hoặc **pgAdmin**) và tạo database cho ứng dụng:

**Cách 1 — Dùng terminal:**

```bash
# Đăng nhập vào PostgreSQL với tài khoản postgres
psql -U postgres

# Trong psql shell, tạo database
CREATE DATABASE voting_db;

# Kiểm tra đã tạo thành công
\l

# Thoát
\q
```

**Cách 2 — Dùng pgAdmin (GUI):**
1. Mở pgAdmin → kết nối tới server PostgreSQL.
2. Chuột phải vào **Databases** → **Create** → **Database…**
3. Đặt tên `voting_db` → nhấn **Save**.

---

### Bước 3 — Clone và di chuyển vào thư mục project

```bash
git clone <repository-url>
cd voting-system
```

---

### Bước 4 — Copy file cấu hình môi trường

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

**macOS / Linux:**
```bash
cp .env.example .env
```

---

### Bước 5 — Điền thông tin vào file `.env`

Mở file `.env` vừa tạo bằng bất kỳ trình soạn thảo nào (VS Code, Notepad…) và cập nhật **3 giá trị bắt buộc**:

```env
PORT=3000
NODE_ENV=development

# PostgreSQL — đổi theo cấu hình local của bạn
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/voting_db
DB_HOST=localhost
DB_PORT=5432
DB_NAME=voting_db
DB_USER=postgres
DB_PASSWORD=your_password_here        # ← ĐỔI thành mật khẩu postgres của bạn

# CORS
CORS_ORIGIN=http://localhost:3000

# Security — ĐẶT CHUỖI NGẪU NHIÊN ≥ 32 ký tự
CRYPTO_SECRET=change_this_to_random_string_min_32_chars   # ← ĐỔI thành chuỗi bí mật
SESSION_SECRET=change_this_to_another_random_min_32_chars # ← ĐỔI thành chuỗi bí mật khác

# Rate limiting (giữ nguyên)
VOTE_RATE_LIMIT_WINDOW=60000
VOTE_RATE_LIMIT_MAX=5
```

#### Cách tạo SECRET KEY ngẫu nhiên

Chạy một trong các lệnh sau để tạo chuỗi ngẫu nhiên an toàn:

**Node.js (khuyến nghị):**
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**PowerShell:**
```powershell
# Chạy 2 lần, lấy 2 giá trị khác nhau cho CRYPTO_SECRET và SESSION_SECRET
-join ((65..90) + (97..122) + (48..57) | Get-Random -Count 40 | ForEach-Object {[char]$_})
```

> ⚠️ **Quan trọng:** `CRYPTO_SECRET` và `SESSION_SECRET` **phải khác nhau** và **tối thiểu 32 ký tự**.

---

### Bước 6 — Cài đặt dependencies, chạy migration và khởi động server

Thực hiện **3 lệnh theo thứ tự** trong terminal (tại thư mục gốc của project):

```bash
# 1. Cài tất cả packages
npm install

# 2. Tạo bảng trong database (chạy migration)
npm run migrate

# 3. Khởi động server
npm start
```

Nếu thành công, terminal sẽ hiển thị:
```
🚀 Server running on http://localhost:3000
✅ Database connected
```

---

## 🌐 Truy cập ứng dụng

Mở trình duyệt và truy cập:

| Trang | URL |
|---|---|
| Trang chủ / Tạo phòng bình chọn | http://localhost:3000 |
| Trang bình chọn | http://localhost:3000/vote.html |
| Xem kết quả real-time | http://localhost:3000/results.html |
| Test panel (multi-tab sync) | http://localhost:3000/test-panel.html |

---

## 🛠️ Scripts có sẵn

```bash
npm start          # Khởi động server (production)
npm run dev        # Khởi động server với hot-reload (nodemon, dành cho dev)
npm run migrate    # Tạo/cập nhật bảng trong database
npm run seed       # Nạp dữ liệu mẫu vào database
```

---

## 🔧 Xử lý lỗi thường gặp

### ❌ `Error: password authentication failed for user "postgres"`
→ Kiểm tra lại `DB_PASSWORD` trong file `.env`, đảm bảo khớp với mật khẩu đã đặt khi cài PostgreSQL.

### ❌ `Error: database "voting_db" does not exist`
→ Quay lại **Bước 2** và tạo database `voting_db`.

### ❌ `EADDRINUSE: address already in use :::3000`
→ Cổng 3000 đang bận. Đổi `PORT=3001` trong `.env` và truy cập `http://localhost:3001`.

### ❌ `Cannot find module` sau khi `npm install`
→ Xóa `node_modules` và cài lại:
```bash
# Windows
Remove-Item -Recurse -Force node_modules
npm install

# macOS / Linux
rm -rf node_modules && npm install
```

---

## 📁 Cấu trúc project

```
voting-system/
├── public/               # Frontend (HTML, CSS, JS)
│   ├── index.html        # Trang chủ / tạo phòng
│   ├── vote.html         # Trang bình chọn
│   ├── results.html      # Kết quả real-time
│   ├── test-panel.html   # Panel kiểm thử
│   ├── css/style.css
│   └── js/
│       ├── api.js        # REST API client
│       ├── socket.js     # Socket.IO client + reconnect logic
│       └── crypto.js     # AES-256 client-side encryption
├── src/
│   ├── db/
│   │   ├── migrations.js # Script tạo bảng
│   │   └── seed.js       # Dữ liệu mẫu
│   ├── middleware/
│   │   └── rateLimiter.js
│   ├── routes/
│   │   └── rooms.js      # REST API routes
│   ├── services/
│   │   └── cryptoService.js  # AES-256 server-side
│   └── socket/
│       ├── index.js      # Socket.IO setup
│       └── handlers/
│           ├── roomHandler.js
│           └── voteHandler.js
├── server.js             # Entry point
├── .env.example          # Template cấu hình (commit lên git)
├── .env                  # Cấu hình thực tế (KHÔNG commit lên git)
└── package.json
```

---

## 🔐 Tính năng bảo mật

- **AES-256 Encryption** — Toàn bộ payload WebSocket được mã hóa hai chiều (client ↔ server).
- **Rate Limiting** — Giới hạn tối đa 5 lượt bình chọn / phút / IP.
- **Helmet.js** — Bảo vệ HTTP headers.
- **Input Validation** — Joi schema validation trên mọi API endpoint.
- **Reconnection Logic** — Exponential backoff tự động kết nối lại khi mất mạng.

---

*Được xây dựng cho môn học Lập trình Mạng — 2026*
