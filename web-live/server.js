'use strict';

/**
 * TikTok LIVE Bar — Web Server
 * ---------------------------------------------------------------
 * Kiến trúc:
 *   TikTok WebCast  ──►  LiveManager (src/live.js)
 *                          │  normalize + rules
 *                          ▼
 *                       WebSocket Hub (/ws)  ──►  Overlay OBS (public/overlay.html)
 *                          │                  └─►  Dashboard  (public/index.html)
 *                          ▼
 *                       REST API (/api/*)
 *
 * Chạy local:  npm start
 * Chạy Render: web service, build = npm install, start = npm start
 */

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');

const config = require('./src/config');
const { LiveManager, STATUS } = require('./src/live');
const { createHub } = require('./src/hub');
const { DEFAULT_RULES, mergeRules, applyRules } = require('./src/rules');
const {
  sanitizeText,
  safeEqual,
  isValidUsername,
  createRateLimiter,
  securityHeaders,
} = require('./src/security');

const app = express();
const server = http.createServer(app);

const live = new LiveManager();
const hub = createHub(server, {
  allowedOrigins: config.allowedOrigins,
  maxClients: config.maxClients,
  onJoin: (ws) => {
    hub.send(ws, { type: 'status', data: live.snapshot() });
    hub.send(ws, { type: 'rules', data: rules });
    if (recentChats.length) hub.send(ws, { type: 'chat:history', data: recentChats });
  },
});

/* ------------------------------- STATE -------------------------------- */

let rules = structuredClone(DEFAULT_RULES);
const recentChats = [];
const recentAlerts = [];
const startedAt = Date.now();

function pushCapped(list, item, max) {
  list.push(item);
  while (list.length > max) list.shift();
}

/* ------------------------------ MIDDLEWARE ---------------------------- */

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeaders);
app.use(express.json({ limit: '32kb' }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));

const apiLimiter = createRateLimiter(config.rateLimit);

/** Xác thực token admin cho các route điều khiển. */
function requireAdmin(req, res, next) {
  if (!config.adminToken) return next(); // chưa cấu hình => mở (chỉ nên dùng khi test)
  const header = req.get('authorization') || '';
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const token = bearer || req.get('x-admin-token') || req.query.token || '';
  if (!safeEqual(token, config.adminToken)) {
    return res.status(401).json({ ok: false, error: 'unauthorized' });
  }
  return next();
}

/* -------------------------------- STATIC ------------------------------ */

app.use(
  express.static(config.publicDir, {
    index: 'index.html',
    maxAge: config.env === 'production' ? '1h' : 0,
    etag: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

/* --------------------------------- API -------------------------------- */

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    status: 'up',
    env: config.env,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    clients: hub.size,
    live: live.status,
    demo: live.demo,
    ts: Date.now(),
  });
});

app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    data: {
      ...live.snapshot(),
      clients: hub.size,
      rulesVersion: rules.version,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      adminProtected: Boolean(config.adminToken),
    },
  });
});

app.get('/api/rules', (req, res) => {
  res.json({ ok: true, data: rules });
});

app.put('/api/rules', apiLimiter, requireAdmin, (req, res) => {
  rules = mergeRules(rules, req.body);
  rules.version = Number(rules.version || 1) + 1;
  hub.broadcast({ type: 'rules', data: rules });
  res.json({ ok: true, data: rules });
});

app.post('/api/rules/reset', apiLimiter, requireAdmin, (req, res) => {
  rules = structuredClone(DEFAULT_RULES);
  hub.broadcast({ type: 'rules', data: rules });
  res.json({ ok: true, data: rules });
});

app.post('/api/connect', apiLimiter, requireAdmin, async (req, res) => {
  const raw = req.body && (req.body.username || req.body.channel);
  const username = String(raw || config.tiktokUsername || '').trim().replace(/^@+/, '');

  if (!isValidUsername(username)) {
    return res.status(400).json({ ok: false, error: 'invalid_username' });
  }

  try {
    const snapshot = await live.connect(username, { demo: Boolean(req.body && req.body.demo) });
    res.json({ ok: true, data: snapshot });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: 'connect_failed',
      message: err && err.message ? err.message : String(err),
      data: live.snapshot(),
    });
  }
});

app.post('/api/disconnect', apiLimiter, requireAdmin, async (req, res) => {
  const snapshot = await live.disconnect();
  res.json({ ok: true, data: snapshot });
});

app.post('/api/autoreconnect', apiLimiter, requireAdmin, (req, res) => {
  const value = Boolean(req.body && req.body.enabled);
  res.json({ ok: true, data: live.setAutoReconnect(value) });
});

app.post('/api/test-event', apiLimiter, requireAdmin, (req, res) => {
  const type = sanitizeText(String((req.body && req.body.type) || 'chat'), 20);
  const payload = (req.body && req.body.payload) || {};
  const event = live.inject(type, payload);
  res.json({ ok: true, data: event });
});

app.get('/api/history', (req, res) => {
  res.json({ ok: true, data: { chats: recentChats, alerts: recentAlerts } });
});

/* ------------------------------ 404 / ERROR --------------------------- */

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ ok: false, error: 'not_found' });
  }
  return res.status(404).sendFile(path.join(config.publicDir, '404.html'), (err) => {
    if (err) res.type('text/plain').send('404 Not Found');
  });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err && err.message ? err.message : err);
  if (res.headersSent) return;
  res.status(500).json({ ok: false, error: 'internal_error' });
});

/* --------------------------- EVENT PIPELINE --------------------------- */

live.on('event', (event) => {
  const { chat, alert } = applyRules(event, rules);

  if (chat) {
    pushCapped(recentChats, chat, config.eventBuffer);
    hub.broadcast({ type: 'chat', data: chat });
  }

  if (alert) {
    pushCapped(recentAlerts, alert, 50);
    hub.broadcast({ type: 'alert', data: alert });
  }

  if (event.type === 'roomUser') {
    hub.broadcast({ type: 'viewers', data: { viewers: event.viewers, ts: event.ts } });
  }

  hub.broadcast({ type: 'stats', data: live.snapshot().stats });
});

let lastStatusJson = '';
live.on('status', (snapshot) => {
  const json = JSON.stringify(snapshot);
  if (json === lastStatusJson) return;
  lastStatusJson = json;
  hub.broadcast({ type: 'status', data: snapshot });
});

live.on('warn', (info) => {
  if (config.env !== 'production') console.warn('[live]', info);
});

/* ------------------------------- BOOTSTRAP ---------------------------- */

function autoStart() {
  if (!config.autoConnect) return;
  if (!config.tiktokUsername && !config.demoMode) {
    console.log('[boot] Chưa cấu hình TIKTOK_USERNAME — chờ lệnh từ dashboard.');
    return;
  }
  const target = config.tiktokUsername || 'demo';
  live
    .connect(target, { demo: config.demoMode })
    .then((s) => console.log(`[boot] Đã kết nối ${s.username} (demo=${s.demo})`))
    .catch((err) => console.error('[boot] Kết nối thất bại:', err.message));
}

server.listen(config.port, config.host, () => {
  console.log(`\n  🎵 TikTok LIVE Bar`);
  console.log(`  ├─ Server   : http://localhost:${config.port}`);
  console.log(`  ├─ Overlay  : http://localhost:${config.port}/overlay.html`);
  console.log(`  ├─ Dashboard: http://localhost:${config.port}/`);
  console.log(`  ├─ Env      : ${config.env}`);
  console.log(`  └─ Admin    : ${config.adminToken ? 'BẬT (cần token)' : 'TẮT (công khai)'}\n`);
  autoStart();
});

/* ------------------------------- SHUTDOWN ----------------------------- */

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[shutdown] ${signal} — đang đóng kết nối...`);
  live.shutdown();
  hub.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});

module.exports = { app, server, live, hub };
