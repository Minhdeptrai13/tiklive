'use strict';

/**
 * Tiện ích bảo mật: làm sạch dữ liệu từ TikTok (không tin tưởng nguồn),
 * so sánh token an toàn, rate limit trong bộ nhớ và header bảo mật.
 */

const crypto = require('node:crypto');

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

/** Cắt chuỗi về độ dài an toàn, bỏ ký tự điều khiển và ký tự vô hình. */
function sanitizeText(input, maxLength = 200) {
  if (typeof input !== 'string') return '';
  return input
    .replace(CONTROL_CHARS, '')
    .replace(ZERO_WIDTH, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/** Escape HTML — dùng khi cần chèn text vào thuộc tính/HTML thủ công. */
function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Chỉ chấp nhận URL ảnh https tuyệt đối. */
function safeImageUrl(input) {
  if (typeof input !== 'string') return '';
  const value = input.trim();
  if (!/^https:\/\/[^\s"'<>]+$/i.test(value)) return '';
  if (value.length > 500) return '';
  return value;
}

/** So sánh chuỗi chống timing attack. */
function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''), 'utf8');
  const right = Buffer.from(String(b ?? ''), 'utf8');
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

/** TikTok username hợp lệ: 2-24 ký tự, chữ/số/chấm/gạch dưới. */
function isValidUsername(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9._]{2,24}$/.test(value);
}

/** Rate limiter cửa sổ trượt đơn giản, đủ dùng cho 1 instance Render. */
function createRateLimiter({ windowMs = 60000, max = 60 } = {}) {
  const hits = new Map();

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (now - entry.start > windowMs) hits.delete(key);
    }
  }, Math.max(windowMs, 30000));
  if (typeof timer.unref === 'function') timer.unref();

  return function rateLimit(req, res, next) {
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) {
      entry = { start: now, count: 0 };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.start + windowMs - now) / 1000));
      return res.status(429).json({ ok: false, error: 'too_many_requests' });
    }
    return next();
  };
}

/** Header bảo mật cơ bản (không cần dependency helmet). */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "img-src 'self' https: data: blob:",
      "media-src 'self' https: data: blob:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self' ws: wss:",
      "font-src 'self' data:",
      "frame-ancestors *",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ')
  );
  next();
}

module.exports = {
  sanitizeText,
  escapeHtml,
  safeImageUrl,
  safeEqual,
  isValidUsername,
  createRateLimiter,
  securityHeaders,
};
