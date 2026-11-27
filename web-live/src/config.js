'use strict';

/**
 * Cấu hình tập trung cho toàn bộ ứng dụng.
 * Đọc từ biến môi trường (.env khi chạy local, Environment Variables khi chạy trên Render).
 */

const path = require('node:path');

try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
} catch {
  /* dotenv là tuỳ chọn, không có vẫn chạy được */
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on', 'y'].includes(String(value).trim().toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
}

function list(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function cleanUsername(value) {
  return String(value || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, '')
    .replace(/[/?#].*$/, '')
    .trim();
}

const config = {
  env: process.env.NODE_ENV || 'development',
  port: int(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',

  /** Token bảo vệ các API điều khiển. Để trống = ai cũng điều khiển được (chỉ nên dùng khi test). */
  adminToken: String(process.env.ADMIN_TOKEN || '').trim(),

  /** Kênh TikTok mặc định sẽ tự kết nối khi server khởi động. */
  tiktokUsername: cleanUsername(process.env.TIKTOK_USERNAME),
  /** Session id cookie (tuỳ chọn) — giúp giảm lỗi rate-limit / vào phòng private. */
  sessionId: String(process.env.TIKTOK_SESSION_ID || '').trim(),
  ttTargetIdc: String(process.env.TIKTOK_TARGET_IDC || '').trim(),

  autoConnect: bool(process.env.AUTO_CONNECT, true),
  /** Bật chế độ sinh dữ liệu giả để test overlay mà không cần live thật. */
  demoMode: bool(process.env.DEMO_MODE, false),

  allowedOrigins: list(process.env.ALLOWED_ORIGINS),
  maxClients: int(process.env.MAX_CLIENTS, 300),
  eventBuffer: int(process.env.EVENT_BUFFER, 250),

  reconnect: {
    minDelay: int(process.env.RECONNECT_MIN_MS, 2000),
    maxDelay: int(process.env.RECONNECT_MAX_MS, 60000),
  },

  rateLimit: {
    windowMs: int(process.env.RATE_WINDOW_MS, 60000),
    max: int(process.env.RATE_MAX, 90),
  },

  publicDir: path.join(__dirname, '..', 'public'),
};

module.exports = config;
module.exports.cleanUsername = cleanUsername;
