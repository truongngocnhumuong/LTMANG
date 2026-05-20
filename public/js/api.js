/**
 * api.js — REST API helper cho Frontend
 *
 * Giai đoạn 3 — Yêu cầu A:
 *  - Mọi call dùng async/await: const room = await createRoom(data)
 *  - Timeout 10s với AbortController → giao diện không bao giờ bị đơ
 *  - apiFetchWithRetry → tự retry 2 lần khi gặp network error
 *  - Error object nhất quán: { status, error, message }
 */

const API_BASE = '/api';
const DEFAULT_TIMEOUT_MS = 10_000; // 10 giây

/**
 * Fetch wrapper với timeout + chuẩn hoá error
 *
 * @param {string} path
 * @param {Object} options
 * @param {number} [timeoutMs]
 * @returns {Promise<Object>}
 */
async function apiFetch(path, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      headers: { 'Content-Type': 'application/json', ...options.headers },
      signal: controller.signal,
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    const data = await res.json();
    if (!res.ok) {
      // Chuẩn hoá error object
      const err = new Error(data.message || data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.error = data.error;
      err.data = data;
      throw err;
    }
    return data;
  } catch (err) {
    // AbortController timeout
    if (err.name === 'AbortError') {
      const timeoutErr = new Error('Yêu cầu quá thời gian chờ (10s). Vui lòng thử lại.');
      timeoutErr.status = 408;
      timeoutErr.error = 'REQUEST_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch với retry — tự thử lại khi gặp lỗi mạng (không retry 4xx)
 *
 * @param {string} path
 * @param {Object} options
 * @param {number} [retries=2]
 * @returns {Promise<Object>}
 */
async function apiFetchWithRetry(path, options = {}, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await apiFetch(path, options);
    } catch (err) {
      // Không retry với lỗi client (4xx) hoặc lần cuối
      const isClientError = err.status >= 400 && err.status < 500;
      if (isClientError || attempt === retries) throw err;

      // Exponential backoff: 500ms, 1000ms
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
    }
  }
}

const API = {
  // ── Phòng ──────────────────────────────────────────────────────────────────
  /** Tạo phòng mới
   * @param {{ title, description, host_name, options, expires_minutes }} body
   */
  createRoom: (body) => apiFetchWithRetry('/rooms', { method: 'POST', body }),

  /** Lấy thông tin phòng theo mã
   * @param {string} code
   */
  getRoom: (code) => apiFetchWithRetry(`/rooms/${code}`),

  /** Tham gia phòng (tạo session)
   * @param {string} code
   * @param {{ nickname }} body
   */
  joinRoom: (code, body) => apiFetchWithRetry(`/rooms/${code}/join`, { method: 'POST', body }),

  /** Đóng phòng (chỉ host)
   * @param {string} code
   */
  closeRoom: (code) => apiFetch(`/rooms/${code}/close`, { method: 'POST' }),

  /** Lấy kết quả bình chọn
   * @param {string} code
   */
  getResults: (code) => apiFetchWithRetry(`/rooms/${code}/results`),

  /**
   * REST vote — dự phòng khi WebSocket không khả dụng
   * Gửi payload đã mã hóa AES-256 (tạo từ VoteCrypto.createVotePayload)
   *
   * @param {string} code          Mã phòng
   * @param {string} sessionToken  Token của session (dùng làm auth header)
   * @param {Object} encryptedPayload  { encrypted_data, session_token, room_code }
   */
  vote: (code, sessionToken, encryptedPayload) =>
    apiFetch(`/rooms/${code}/vote`, {
      method: 'POST',
      headers: { 'X-Session-Token': sessionToken },
      body: encryptedPayload,
    }),

  // ── Health ─────────────────────────────────────────────────────────────────
  health: () => apiFetch('/health'),
};
