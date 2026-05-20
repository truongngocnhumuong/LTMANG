/**
 * crypto.js — AES-256 wrapper cho client side
 * Dùng CryptoJS từ CDN (cdnjs.cloudflare.com)
 *
 * Giai đoạn 3:
 *  - createVotePayload: Encrypt payload vote trước khi emit lên server
 *  - decryptResult: Decrypt payload result_update nhận từ server
 *  - tryDecrypt: Safe version — trả null thay vì throw
 */

const VoteCrypto = (() => {
  // ── Key derivation ────────────────────────────────────────────────────────
  function deriveKey(roomCode, sessionToken) {
    const material = `${roomCode}:${sessionToken}`;
    // Convert sang hex string — WordArray trực tiếp gây lỗi trong AES
    return CryptoJS.SHA256(material).toString();
  }

  // ── Encrypt ───────────────────────────────────────────────────────────────
  function encrypt(payload, roomCode, sessionToken) {
    const key = deriveKey(roomCode, sessionToken);
    return CryptoJS.AES.encrypt(JSON.stringify(payload), key).toString();
  }

  // ── Decrypt ───────────────────────────────────────────────────────────────
  function decrypt(ciphertext, roomCode, sessionToken) {
    const key = deriveKey(roomCode, sessionToken);
    const bytes = CryptoJS.AES.decrypt(ciphertext, key);
    return JSON.parse(bytes.toString(CryptoJS.enc.Utf8));
  }

  /**
   * Safe decrypt — trả về null nếu lỗi (không throw)
   * Dùng để thử decrypt payload từ server, fallback về plain JSON nếu thất bại
   *
   * @param {string} ciphertext
   * @param {string} roomCode
   * @param {string} sessionToken
   * @returns {Object|null}
   */
  function tryDecrypt(ciphertext, roomCode, sessionToken) {
    try {
      return decrypt(ciphertext, roomCode, sessionToken);
    } catch {
      return null;
    }
  }

  /**
   * Decrypt kết quả nhận từ server (result_update event)
   * Server có thể gửi plain JSON hoặc { encrypted_data: "..." }
   *
   * @param {Object|string} payload  — raw payload từ server
   * @param {string} roomCode
   * @param {string} sessionToken
   * @returns {Object}  — parsed result data
   */
  function decryptResult(payload, roomCode, sessionToken) {
    // Nếu payload đã là object có encrypted_data → decrypt
    if (payload && typeof payload === 'object' && payload.encrypted_data) {
      const decrypted = tryDecrypt(payload.encrypted_data, roomCode, sessionToken);
      // Fallback: nếu decrypt thất bại, thử dùng dữ liệu plain còn lại
      return decrypted || payload;
    }
    // Nếu payload là chuỗi cipher → decrypt trực tiếp
    if (typeof payload === 'string') {
      return tryDecrypt(payload, roomCode, sessionToken) || {};
    }
    // Plain JSON — dùng ngay
    return payload;
  }

  /**
   * Tạo vote payload đã mã hóa AES-256 — sẵn sàng gửi qua WebSocket
   *
   * @param {string} optionId
   * @param {string} roomCode
   * @param {string} sessionToken
   * @returns {{ encrypted_data: string, session_token: string, room_code: string }}
   */
  function createVotePayload(optionId, roomCode, sessionToken) {
    const payload = {
      option_id: optionId,
      timestamp: Date.now(), // Anti-replay
    };
    return {
      encrypted_data: encrypt(payload, roomCode, sessionToken),
      session_token: sessionToken,
      room_code: roomCode,
    };
  }

  return { encrypt, decrypt, tryDecrypt, decryptResult, deriveKey, createVotePayload };
})();
