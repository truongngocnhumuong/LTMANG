'use strict';

const CryptoJS = require('crypto-js');

/**
 * Tạo AES key từ roomCode + sessionToken dùng HMAC-SHA256
 * Key KHÔNG được truyền qua network — cả client và server tái tạo độc lập
 *
 * @param {string} roomCode     Mã phòng 6 ký tự
 * @param {string} sessionToken Token của session
 * @returns {CryptoJS.lib.WordArray} AES key
 */
function deriveKey(roomCode, sessionToken) {
  // QUAN TRỌNG: Phải gọi .toString() — WordArray trực tiếp gây lỗi trong AES.encrypt/decrypt
  // Phải khớp với client (public/js/crypto.js)
  const material = `${roomCode}:${sessionToken}`;
  return CryptoJS.SHA256(material).toString();
}

/**
 * Mã hóa payload object thành chuỗi AES-256-CBC
 *
 * @param {Object} payload  Dữ liệu cần mã hóa
 * @param {string} roomCode
 * @param {string} sessionToken
 * @returns {string} Ciphertext (base64)
 */
function encrypt(payload, roomCode, sessionToken) {
  const key = deriveKey(roomCode, sessionToken);
  const plaintext = JSON.stringify(payload);
  return CryptoJS.AES.encrypt(plaintext, key).toString();
}

/**
 * Giải mã ciphertext → object
 *
 * @param {string} ciphertext  Base64 ciphertext từ client
 * @param {string} roomCode
 * @param {string} sessionToken
 * @returns {Object} Payload đã giải mã
 * @throws {Error} Nếu giải mã thất bại hoặc JSON không hợp lệ
 */
function decrypt(ciphertext, roomCode, sessionToken) {
  const key = deriveKey(roomCode, sessionToken);
  const bytes = CryptoJS.AES.decrypt(ciphertext, key);
  const plaintext = bytes.toString(CryptoJS.enc.Utf8);
  if (!plaintext) {
    throw new Error('Giải mã thất bại — key không khớp hoặc dữ liệu bị hỏng');
  }
  return JSON.parse(plaintext);
}

/**
 * Tạo mã phòng ngẫu nhiên 6 ký tự alphanumeric (chữ HOA + số)
 * Ví dụ: "A3K9ZX"
 *
 * @returns {string}
 */
function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Bỏ O,0,I,1 dễ nhầm
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

/**
 * Kiểm tra anti-replay: timestamp trong payload phải nằm trong ±30 giây
 *
 * @param {number} timestamp  Unix timestamp (ms) từ client
 * @returns {boolean}
 */
function isTimestampValid(timestamp) {
  const delta = Math.abs(Date.now() - timestamp);
  return delta <= 30_000; // 30 giây
}

module.exports = { encrypt, decrypt, deriveKey, generateRoomCode, isTimestampValid };
