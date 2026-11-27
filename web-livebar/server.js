/* ============================================================================
   TikTok Live Bar — Web Edition (Render-ready)
   ----------------------------------------------------------------------------
   - Nguồn dữ liệu : tiktok-live-connector (đọc live CÔNG KHAI, KHÔNG cần mật khẩu)
   - Tài nguyên    : dùng lại bộ frame DJ_GIF của project gốc (../LiveAssets/DJ_GIF)
   - Kiến trúc     : 1 process Node duy nhất (Express + WebSocket) -> deploy free Render
   - Endpoint      : /            -> bảng điều khiển (control panel)
                     /overlay     -> lớp phủ trong suốt cho OBS / TikTok Studio
                     /api/*       -> REST điều khiển
                     /frames/*    -> ảnh frame DJ
   ========================================================================== */
'use strict';

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const WebSocket = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, maxPayload: 16 * 1024 });

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const FRAMES_DIR = path.join(__dirname, '..', 'LiveAssets', 'DJ_GIF');
const MAX_EVENTS = 60;

/* ── Trạng thái toàn cục ─────────────────────────────────────────────────── */
const state = {
  status: 'idle', // idle | connecting | live | error
  username: null,
  message: 'Chưa kết nối',
  roomId: null,
  title: null,
  startedAt: null,
  metrics: { viewers: 0, chats: 0, gifts: 0, diamonds: 0, likes: 0, follows: 0, shares: 0 }
};

let connection = null;
let connecting = false;
let lastConnectAt = 0;
const topGifters = new Map(); // uniqueId -> { user, diamonds, count }
const events = [];            // ring buffer sự kiện gần nhất

/* ── Tiện ích ────────────────────────────────────────────────────────────── */
function clean(value, max) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max || 200).trim();
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function userOf(data) {
  const u = (data && data.user) || {};
  return {
    id: clean(u.userId || u.id, 40),
    uniqueId: clean(u.uniqueId, 60),
    nickname: clean(u.nickname || u.uniqueId, 60),
    avatar: clean(u.profilePicture && (u.profilePicture.url || u.profilePicture), 400),
    isModerator: !!u.isModerator,
    isSubscriber: !!u.isSubscriber
  };
}

function pushEvent(ev) {
  events.push(ev);
  if (events.length > MAX_EVENTS) events.shift();
}

function sortedTopGifters(limit) {
  return Array.from(topGifters.values())
    .sort(function (a, b) { return b.diamonds - a.diamonds; })
    .slice(0, limit || 5);
}

function snapshot() {
  return {
    type: 'snapshot',
    status: state.status,
    username: state.username,
    message: state.message,
    roomId: state.roomId,
    title: state.title,
    startedAt: state.startedAt,
    metrics: state.metrics,
    topGifters: sortedTopGifters(5),
    events: events.slice(-20),
    clients: wss.clients.size,
    uptime: Math.round(process.uptime())
  };
}

/* ── WebSocket broadcast ─────────────────────────────────────────────────── */
function broadcast(data) {
  let payload;
  try { payload = JSON.stringify(data); } catch (e) { return; }
  wss.clients.forEach(function (client) {
    if (client.readyState === WebSocket.OPEN) {
      try { client.send(payload); } catch (e) { /* bỏ qua client lỗi */ }
    }
  });
}

function setStatus(status, message) {
  state.status = status;
  state.message = message || '';
  broadcast({ type: 'status', status: state.status, message: state.message, username: state.username });
}

/* ── Kết nối TikTok ──────────────────────────────────────────────────────── */
function loadConnector() {
  const lib = require('tiktok-live-connector');
  // v2.x: TikTokLiveConnection | v1.x: WebcastPushConnection
  return lib.TikTokLiveConnection || lib.WebcastPushConnection || null;
}

function resetSession() {
  state.metrics = { viewers: 0, chats: 0, gifts: 0, diamonds: 0, likes: 0, follows: 0, shares: 0 };
  state.roomId = null;
  state.title = null;
  state.startedAt = null;
  topGifters.clear();
  events.length = 0;
}

function disconnect(silent) {
  if (connection) {
    try { connection.disconnect(); } catch (e) { /* ignore */ }
    connection = null;
  }
  connecting = false;
  if (!silent) setStatus('idle', 'Đã ngắt kết nối');
}

async function connect(rawUsername) {
  const username = clean(rawUsername, 60).replace(/^@+/, '');
  if (!username) throw new Error('Thiếu username TikTok');
  if (!/^[A-Za-z0-9._]{2,40}$/.test(username)) throw new Error('Username không hợp lệ');

  // Chống spam: tối thiểu 5s giữa 2 lần connect
  const now = Date.now();
  if (now - lastConnectAt < 5000) throw new Error('Vui lòng chờ vài giây rồi thử lại');
  lastConnectAt = now;

  disconnect(true);
  resetSession();
  state.username = username;
  connecting = true;
  setStatus('connecting', 'Đang kết nối tới @' + username + ' ...');

  const Connector = loadConnector();
  if (!Connector) {
    connecting = false;
    setStatus('error', 'Thiếu thư viện tiktok-live-connector');
    throw new Error('Thiếu thư viện tiktok-live-connector');
  }

  const options = {
    processInitialData: false,
    enableExtendedGiftInfo: true,
    enableWebsocketUpgrade: true,
    requestPollingIntervalMs: 2000
  };
  if (process.env.TIKTOK_SESSIONID) options.sessionId = process.env.TIKTOK_SESSIONID;
  if (process.env.TIKTOK_SIGN_API_KEY) options.signApiKey = process.env.TIKTOK_SIGN_API_KEY;

  const conn = new Connector(username, options);
  connection = conn;

  conn.on('connected', function (info) {
    connecting = false;
    state.roomId = clean(info && info.roomId, 40) || null;
    state.startedAt = Date.now();
    setStatus('live', 'Đang LIVE — @' + username);
    broadcast(snapshot());
  });

  conn.on('roomUser', function (data) {
    const viewers = num(data && data.viewerCount);
    if (viewers) state.metrics.viewers = viewers;
    broadcast({ type: 'metrics', metrics: state.metrics });
  });

  conn.on('member', function (data) {
    const viewers = num(data && data.viewerCount);
    if (viewers) state.metrics.viewers = viewers;
    broadcast({ type: 'member', user: userOf(data), viewerCount: state.metrics.viewers });
    broadcast({ type: 'metrics', metrics: state.metrics });
  });

  conn.on('chat', function (data) {
    const ev = { type: 'chat', user: userOf(data), comment: clean(data && data.comment, 300), ts: Date.now() };
    state.metrics.chats += 1;
    pushEvent(ev);
    broadcast(ev);
    broadcast({ type: 'metrics', metrics: state.metrics });
  });

  conn.on('gift', function (data) {
    const gift = data && data.gift;
    if (!gift) return;
    const repeat = Math.max(1, num(data.repeatCount) || 1);
    const isStreak = gift.giftType === 1 || gift.type === 1;
    const diamonds = num(gift.diamondCount) * repeat;

    // Với quà dạng streak: chỉ chốt khi kết thúc chuỗi để không đếm trùng
    const finalize = !isStreak || data.repeatEnd === true || data.repeatEnd === 1;
    if (finalize) {
      state.metrics.gifts += 1;
      state.metrics.diamonds += diamonds;
      const user = userOf(data);
      const key = user.uniqueId || user.id || 'unknown';
      const prev = topGifters.get(key) || { user: user, diamonds: 0, count: 0 };
      prev.user = user;
      prev.diamonds += diamonds;
      prev.count += 1;
      topGifters.set(key, prev);
    }

    const ev = {
      type: 'gift',
      user: userOf(data),
      gift: {
        id: num(gift.id),
        name: clean(gift.name, 60),
        image: clean(gift.image && (gift.image.url || gift.image), 400),
        diamondCount: num(gift.diamondCount),
        repeatCount: repeat,
        streak: isStreak,
        final: finalize
      },
      ts: Date.now()
    };
    pushEvent(ev);
    broadcast(ev);
    broadcast({ type: 'metrics', metrics: state.metrics });
    broadcast({ type: 'top_gifters', topGifters: sortedTopGifters(5) });
  });

  conn.on('like', function (data) {
    const count = Math.max(1, num(data && data.likeCount) || 1);
    state.metrics.likes += count;
    broadcast({ type: 'like', user: userOf(data), count: count, total: state.metrics.likes });
    broadcast({ type: 'metrics', metrics: state.metrics });
  });

  conn.on('follow', function (data) {
    state.metrics.follows += 1;
    const ev = { type: 'follow', user: userOf(data), ts: Date.now() };
    pushEvent(ev);
    broadcast(ev);
    broadcast({ type: 'metrics', metrics: state.metrics });
  });

  conn.on('share', function (data) {
    state.metrics.shares += 1;
    const ev = { type: 'share', user: userOf(data), ts: Date.now() };
    pushEvent(ev);
    broadcast(ev);
    broadcast({ type: 'metrics', metrics: state.metrics });
  });

  conn.on('streamEnd', function () {
    connecting = false;
    setStatus('idle', 'Live đã kết thúc');
  });

  conn.on('disconnected', function () {
    connecting = false;
    if (state.status === 'live') setStatus('idle', 'Mất kết nối tới TikTok');
  });

  conn.on('error', function (err) {
    connecting = false;
    const msg = clean(err && (err.message || err.info || err), 200) || 'Lỗi kết nối';
    setStatus('error', msg);
  });

  try {
    await conn.connect();
  } catch (err) {
    connecting = false;
    connection = null;
    const msg = clean(err && (err.message || err), 200) || 'Không kết nối được';
    setStatus('error', msg);
    throw new Error(msg);
  }

  return { username: username };
}

/* ── Middleware ──────────────────────────────────────────────────────────── */
app.disable('x-powered-by');
app.use(function (_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json({ limit: '8kb' }));

/* ── REST API ────────────────────────────────────────────────────────────── */
app.get('/api/health', function (_req, res) {
  res.json({ ok: true, status: state.status, uptime: Math.round(process.uptime()) });
});

app.get('/api/state', function (_req, res) { res.json(snapshot()); });

app.post('/api/connect', async function (req, res) {
  try {
    const result = await connect(req.body && req.body.username);
    res.json({ ok: true, username: result.username });
  } catch (err) {
    res.status(400).json({ ok: false, error: clean(err && err.message, 200) || 'Lỗi kết nối' });
  }
});

app.post('/api/disconnect', function (_req, res) {
  disconnect(false);
  res.json({ ok: true });
});

app.get('/api/frames', function (_req, res) {
  fs.readdir(FRAMES_DIR, function (err, files) {
    if (err) return res.json({ frames: [] });
    const frames = files
      .filter(function (f) { return /^frame_\d+\.png$/i.test(f); })
      .sort()
      .map(function (f) { return '/frames/' + f; });
    res.json({ frames: frames });
  });
});

/* ── Static ──────────────────────────────────────────────────────────────── */
app.use('/frames', express.static(FRAMES_DIR, { maxAge: '1h', dotfiles: 'deny', index: false }));
app.use(express.static(PUBLIC_DIR, { index: ['index.html'], dotfiles: 'deny' }));

app.get('/overlay', function (_req, res) {
  res.sendFile(path.join(PUBLIC_DIR, 'overlay.html'));
});
app.get('/', function (_req, res) {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

/* ── WebSocket: gửi snapshot ngay khi client kết nối ─────────────────────── */
wss.on('connection', function (socket) {
  try { socket.send(JSON.stringify(snapshot())); } catch (e) { /* ignore */ }
  socket.on('error', function () { /* ignore */ });
});

const heartbeat = setInterval(function () {
  wss.clients.forEach(function (client) {
    if (client.isAlive === false) return client.terminate();
    client.isAlive = false;
    try { client.ping(); } catch (e) { /* ignore */ }
  });
}, 30000);
wss.on('connection', function (socket) {
  socket.isAlive = true;
  socket.on('pong', function () { socket.isAlive = true; });
});
wss.on('close', function () { clearInterval(heartbeat); });

/* ── Keep-alive cho Render free tier (tự ping mỗi 10 phút) ───────────────── */
const SELF_URL = process.env.RENDER_EXTERNAL_URL || process.env.SELF_URL;
if (SELF_URL) {
  setInterval(function () {
    const url = SELF_URL.replace(/\/+$/, '') + '/api/health';
    fetch(url).catch(function () { /* ignore */ });
  }, 10 * 60 * 1000);
}

/* ── Khởi động ───────────────────────────────────────────────────────────── */
server.listen(PORT, '0.0.0.0', function () {
  console.log('[tiktok-livebar] đang chạy tại cổng ' + PORT);
  if (process.env.TIKTOK_USERNAME) {
    connect(process.env.TIKTOK_USERNAME).catch(function (err) {
      console.error('[tiktok-livebar] auto-connect lỗi:', err.message);
    });
  }
});

function shutdown() {
  clearInterval(heartbeat);
  disconnect(true);
  server.close(function () { process.exit(0); });
  setTimeout(function () { process.exit(0); }, 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('unhandledRejection', function (err) {
  console.error('[tiktok-livebar] unhandledRejection:', err && err.message);
});
