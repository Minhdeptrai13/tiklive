'use strict';

/**
 * WebSocket hub: quản lý client overlay/dashboard, broadcast event,
 * heartbeat chống chết kết nối trên Render (proxy idle timeout ~55s).
 */

const { WebSocketServer, WebSocket } = require('ws');

const HEARTBEAT_MS = 25000;

function createHub(server, options) {
  const opts = options || {};
  const allowedOrigins = Array.isArray(opts.allowedOrigins) ? opts.allowedOrigins : [];
  const maxClients = Number(opts.maxClients) || 300;

  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 8 * 1024,
    perMessageDeflate: false,
    verifyClient(info, done) {
      if (wss.clients.size >= maxClients) {
        return done(false, 503, 'Too many clients');
      }
      if (allowedOrigins.length > 0) {
        const origin = info.origin || info.req.headers.origin || '';
        const ok = allowedOrigins.some((o) => o === '*' || origin === o);
        if (!ok) return done(false, 403, 'Origin not allowed');
      }
      return done(true);
    },
  });

  const clients = new Set();

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.role = 'viewer';
    ws.id = Math.random().toString(36).slice(2, 10);
    clients.add(ws);

    try {
      const url = new URL(req.url, 'http://localhost');
      const role = url.searchParams.get('role');
      if (role === 'dashboard') ws.role = 'dashboard';
    } catch {
      /* ignore */
    }

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw) => {
      if (raw.length > 2048) return;
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg && msg.type === 'ping') {
        send(ws, { type: 'pong', ts: Date.now() });
      }
    });

    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));

    send(ws, { type: 'hello', ts: Date.now(), role: ws.role });
    if (typeof opts.onJoin === 'function') {
      try {
        opts.onJoin(ws);
      } catch {
        /* ignore */
      }
    }
  });

  const heartbeat = setInterval(() => {
    for (const ws of clients) {
      if (ws.isAlive === false) {
        clients.delete(ws);
        try {
          ws.terminate();
        } catch {
          /* ignore */
        }
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, HEARTBEAT_MS);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  function send(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      /* ignore */
    }
  }

  function broadcast(payload, filter) {
    const data = JSON.stringify(payload);
    for (const ws of clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (typeof filter === 'function' && !filter(ws)) continue;
      try {
        ws.send(data);
      } catch {
        /* ignore */
      }
    }
  }

  function close() {
    clearInterval(heartbeat);
    for (const ws of clients) {
      try {
        ws.close(1001, 'server shutting down');
      } catch {
        /* ignore */
      }
    }
    clients.clear();
    wss.close();
  }

  return {
    wss,
    broadcast,
    send,
    close,
    get size() {
      return clients.size;
    },
  };
}

module.exports = { createHub };
