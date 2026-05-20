/**
 * socket.js — Socket.IO client helper
 *
 * Giai đoạn 3:
 *  - Toast system với animation
 *  - Reconnect banner DOM: "Đang kết nối lại..." thay vì trắng trang
 *  - reconnecting event → cập nhật số lần thử, hiện spinner
 *  - reconnect_failed → báo lỗi vĩnh viễn + nút reload
 *  - Tất cả API call dùng async/await
 *  - onResultUpdate: thử decrypt payload qua VoteCrypto trước khi truyền vào UI
 *
 * Giai đoạn 4 — Tối ưu & Kiểm thử:
 *  - Exponential backoff với jitter (tránh thundering herd)
 *  - window online/offline events → tự reconnect ngay khi mạng trở lại
 *  - Pending vote queue: nếu offline khi vote → queue → gửi khi online
 *  - Decrypt encrypted result_update (room-level key: roomCode:voteroom-broadcast-v1)
 */

// ── Toast System ────────────────────────────────────────────────────────────
const Toast = (() => {
  let container;

  function getContainer() {
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      document.body.appendChild(container);
    }
    return container;
  }

  function show(message, type = 'info', duration = 3500) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const icons = { success: '✅', error: '❌', info: 'ℹ️', warning: '⚠️' };
    el.innerHTML = `<span class="toast-icon">${icons[type] || ''}</span><span class="toast-msg">${message}</span>`;
    getContainer().appendChild(el);
    requestAnimationFrame(() => el.classList.add('toast-visible'));
    setTimeout(() => {
      el.classList.add('toast-hide');
      setTimeout(() => el.remove(), 400);
    }, duration);
  }

  return {
    show,
    success: (m) => show(m, 'success'),
    error:   (m) => show(m, 'error'),
    info:    (m) => show(m, 'info'),
    warning: (m) => show(m, 'warning'),
  };
})();

// ── Reconnect Banner ────────────────────────────────────────────────────────
const ReconnectBanner = (() => {
  let banner = null;

  function create() {
    if (banner) return;
    banner = document.createElement('div');
    banner.id = 'reconnect-banner';
    banner.innerHTML = `
      <div class="reconnect-inner">
        <div class="reconnect-spinner"></div>
        <span id="reconnect-msg">Mất kết nối — đang kết nối lại...</span>
        <button class="reconnect-reload-btn hidden" id="reconnect-reload" onclick="location.reload()">
          🔄 Tải lại trang
        </button>
      </div>`;
    document.body.appendChild(banner);
  }

  function show(msg) {
    create();
    document.getElementById('reconnect-msg').textContent = msg || 'Đang kết nối lại...';
    document.getElementById('reconnect-reload').classList.add('hidden');
    banner.classList.add('reconnect-visible');
    banner.classList.remove('reconnect-failed');
  }

  function showFailed() {
    create();
    document.getElementById('reconnect-msg').textContent = 'Không thể kết nối lại. Vui lòng tải lại trang.';
    document.getElementById('reconnect-reload').classList.remove('hidden');
    banner.classList.add('reconnect-failed');
  }

  function hide() {
    if (!banner) return;
    banner.classList.remove('reconnect-visible', 'reconnect-failed');
  }

  return { show, showFailed, hide };
})();

// ── Socket Manager ───────────────────────────────────────────────────────────
const SocketManager = (() => {
  let socket = null;

  // ── Phase 4: Pending vote queue ───────────────────────────────────────────
  // Khi offline, vote được lưu vào queue và gửi khi reconnect
  const pendingVoteQueue = [];
  let isFlushingQueue = false;

  // ── Phase 4: Exponential backoff với jitter ───────────────────────────────
  // reconnectionDelay tính bằng: base * 2^attempt + random jitter
  // Tránh "thundering herd" khi nhiều client reconnect cùng lúc
  function calcBackoff(attempt, baseMs = 1000, maxMs = 30000) {
    const exp = Math.min(baseMs * Math.pow(2, attempt), maxMs);
    const jitter = Math.random() * 1000; // 0–1000ms ngẫu nhiên
    return Math.min(exp + jitter, maxMs);
  }

  // ── Phase 4: Room-level broadcast decryption ──────────────────────────────
  // Server gửi result_update với encrypted_data dùng key = roomCode:voteroom-broadcast-v1
  // Client dùng VoteCrypto.tryDecrypt với salt tương tự để giải mã
  const BROADCAST_SALT = 'voteroom-broadcast-v1';

  function decryptBroadcast(data, roomCode) {
    if (!data || !data.encrypted_data) return data; // plain fallback

    if (typeof VoteCrypto === 'undefined') {
      console.warn('[Socket] VoteCrypto không khả dụng, dùng plain fallback');
      return data;
    }

    try {
      const decrypted = VoteCrypto.tryDecrypt(data.encrypted_data, roomCode, BROADCAST_SALT);
      if (decrypted) {
        return { results: decrypted, room_code: roomCode, _meta: data._meta };
      }
    } catch (e) {
      console.warn('[Socket] Decrypt broadcast thất bại:', e.message);
    }
    return data; // fallback nếu decrypt lỗi
  }

  /**
   * Kết nối Socket.IO
   *
   * @param {string} [sessionToken]
   */
  function connect(sessionToken = null) {
    if (socket && socket.connected) return socket;

    socket = io({
      transports: ['websocket', 'polling'],
      // Phase 4: Exponential backoff — Socket.IO dùng các giá trị này làm base
      reconnectionDelay: 1000,
      reconnectionDelayMax: 30000, // tăng lên 30s (từ 5s)
      randomizationFactor: 0.5,   // thêm jitter built-in của Socket.IO
      reconnectionAttempts: 10,
      auth: sessionToken ? { session_token: sessionToken } : {},
    });

    // ── Lifecycle events ───────────────────────────────────────────────────
    socket.on('connect', () => {
      console.log('[Socket] Kết nối:', socket.id);
      ReconnectBanner.hide();
      Toast.success('Đã kết nối realtime ✨');

      // Phase 4: Flush pending votes sau khi reconnect
      _flushPendingVotes();
    });

    socket.on('disconnect', (reason) => {
      console.warn('[Socket] Ngắt kết nối:', reason);
      if (reason !== 'io client disconnect') {
        ReconnectBanner.show('Mất kết nối — đang kết nối lại...');
        Toast.warning('Mất kết nối — đang kết nối lại...');
      }
    });

    socket.on('reconnecting', (attempt) => {
      console.log(`[Socket] Đang thử kết nối lại lần ${attempt}...`);
      const delay = Math.round(calcBackoff(attempt - 1) / 1000);
      ReconnectBanner.show(`Đang kết nối lại... (lần ${attempt}/10, ~${delay}s)`);
    });

    socket.on('reconnect', (attempt) => {
      console.log(`[Socket] Kết nối lại thành công sau ${attempt} lần thử`);
      ReconnectBanner.hide();
      Toast.success('Kết nối lại thành công 🎉');
    });

    socket.on('reconnect_failed', () => {
      console.error('[Socket] Không thể kết nối lại sau 10 lần thử');
      ReconnectBanner.showFailed();
      Toast.error('Kết nối thất bại — vui lòng tải lại trang');
    });

    socket.on('connect_error', (err) => {
      console.error('[Socket] Lỗi kết nối:', err.message);
      if (err.message === 'AUTH_INVALID_TOKEN') {
        Toast.error('Xác thực thất bại — vui lòng đăng nhập lại');
        socket.disconnect();
        ReconnectBanner.hide();
      }
    });

    // ── Phase 4: Online/Offline detection ────────────────────────────────
    // Khi browser báo mạng trở lại → kết nối lại ngay, không chờ Socket.IO timer
    window.addEventListener('online', () => {
      console.log('[Socket] Mạng trở lại, đang kết nối lại...');
      Toast.info('Mạng trở lại — đang kết nối lại...');
      if (socket && !socket.connected) {
        socket.connect();
      }
    });

    window.addEventListener('offline', () => {
      console.warn('[Socket] Mạng bị mất');
      Toast.warning('Mất kết nối mạng');
      ReconnectBanner.show('Mất kết nối mạng — sẽ kết nối lại khi có mạng');
    });

    return socket;
  }

  /**
   * Tham gia phòng qua WebSocket
   *
   * @param {string} roomCode
   * @param {string} sessionToken
   * @param {Object} callbacks
   */
  function joinRoom(roomCode, sessionToken, callbacks = {}) {
    if (!socket) connect(sessionToken);

    socket.emit('join_room', { room_code: roomCode, session_token: sessionToken }, (err, data) => {
      if (err) {
        console.error('[Socket] join_room error:', err);
        callbacks.onError?.(err);
        return;
      }
      callbacks.onJoined?.(data);
    });

    // Lắng nghe events từ server
    socket.on('result_update', (data) => {
      // Phase 4: Decrypt encrypted broadcast (room-level AES key)
      const decrypted = decryptBroadcast(data, roomCode);
      callbacks.onResultUpdate?.(decrypted);
    });

    socket.on('room_closed', (data) => callbacks.onRoomClosed?.(data));
    socket.on('participant_joined', (data) => callbacks.onParticipantJoined?.(data));
    socket.on('participant_left', (data) => callbacks.onParticipantLeft?.(data));
  }

  /**
   * Gửi vote qua WebSocket với fallback sang REST nếu WS lỗi
   * Phase 4: Nếu offline → queue vote lại, gửi khi reconnect
   *
   * @param {Object} payload        { encrypted_data, session_token, room_code }
   * @param {Object} callbacks      { onSuccess, onError }
   * @param {string} [sessionToken] Dùng cho REST fallback
   */
  function sendVote(payload, callbacks = {}, sessionToken = null) {
    // Phase 4: Kiểm tra offline trước
    if (!navigator.onLine) {
      console.warn('[Socket] Đang offline, thêm vote vào queue...');
      Toast.warning('Đang offline — phiếu bầu sẽ được gửi khi có mạng 📭');
      pendingVoteQueue.push({ payload, callbacks, sessionToken });
      return;
    }

    if (!socket || !socket.connected) {
      console.warn('[Socket] WS không kết nối, chuyển sang REST fallback...');
      _restVoteFallback(payload, callbacks, sessionToken);
      return;
    }

    socket.emit('vote', payload, (err, data) => {
      if (err) {
        if (err.error === 'SOCKET_RATE_LIMIT') {
          Toast.warning(err.message);
          callbacks.onError?.(err);
          return;
        }
        console.warn('[Socket] vote WS lỗi, thử REST fallback:', err.error);
        _restVoteFallback(payload, callbacks, sessionToken);
        return;
      }
      callbacks.onSuccess?.(data);
    });
  }

  /**
   * Phase 4: Gửi tất cả vote đang queue sau khi reconnect
   * @private
   */
  async function _flushPendingVotes() {
    if (isFlushingQueue || pendingVoteQueue.length === 0) return;
    isFlushingQueue = true;

    console.log(`[Socket] Flushing ${pendingVoteQueue.length} pending vote(s)...`);
    Toast.info(`Đang gửi ${pendingVoteQueue.length} phiếu bầu đã queue... 📤`);

    while (pendingVoteQueue.length > 0) {
      const { payload, callbacks, sessionToken } = pendingVoteQueue.shift();
      try {
        await new Promise((resolve) => {
          if (socket && socket.connected) {
            socket.emit('vote', payload, (err, data) => {
              if (err) {
                console.warn('[Socket] Flush vote WS lỗi, thử REST:', err.error);
                _restVoteFallback(payload, callbacks, sessionToken);
              } else {
                callbacks.onSuccess?.(data);
              }
              resolve();
            });
          } else {
            _restVoteFallback(payload, callbacks, sessionToken).then(resolve).catch(resolve);
          }
        });
        // Delay nhỏ giữa các vote tránh rate limit
        await new Promise((r) => setTimeout(r, 200));
      } catch {
        // Tiếp tục flush dù 1 vote lỗi
      }
    }

    isFlushingQueue = false;
    Toast.success('Đã gửi tất cả phiếu bầu đã queue ✅');
  }

  /**
   * REST fallback khi WebSocket vote thất bại
   * @private
   */
  async function _restVoteFallback(payload, callbacks, sessionToken) {
    try {
      const token = sessionToken || payload.session_token;
      const code  = payload.room_code;
      if (!token || !code) throw new Error('Thiếu thông tin session hoặc phòng');

      const result = await API.vote(code, token, payload);
      callbacks.onSuccess?.({ success: true, message: 'Bình chọn thành công (REST)', ...result });
      Toast.info('Đã vote qua kết nối dự phòng');
    } catch (err) {
      callbacks.onError?.(err);
    }
  }

  function disconnect() { socket?.disconnect(); }

  // Phase 4: Expose queue info cho test panel
  function getPendingQueueLength() { return pendingVoteQueue.length; }

  return {
    connect,
    joinRoom,
    sendVote,
    disconnect,
    get: () => socket,
    getPendingQueueLength,
  };
})();
