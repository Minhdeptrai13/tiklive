/**
 * LiveClient - ket noi WS toi server, tu reconnect, phat event.
 * Dung chung cho overlay.html va admin.html.
 */
export class LiveClient {
  constructor({ url, token = '', onEvent, onStatus, onRules, onOpen, onClose } = {}) {
    this.url = url || LiveClient.defaultUrl();
    this.token = token;
    this.onEvent = onEvent || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onRules = onRules || (() => {});
    this.onOpen = onOpen || (() => {});
    this.onClose = onClose || (() => {});

    this.ws = null;
    this.retry = 0;
    this.closedByUser = false;
    this.pingTimer = null;
  }

  static defaultUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  connect() {
    this.closedByUser = false;
    this._open();
  }

  _open() {
    try {
      this.ws = new WebSocket(this.url);
    } catch {
      this._scheduleReconnect();
      return;
    }

    this.ws.addEventListener('open', () => {
      this.retry = 0;
      this.onOpen();
      this._startPing();
    });

    this.ws.addEventListener('message', (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      switch (msg.t) {
        case 'hello':
          if (msg.status) this.onStatus(msg.status);
          if (msg.rules) this.onRules(msg.rules);
          break;
        case 'history':
          (msg.events || []).forEach((ev) => this.onEvent(ev, null, true));
          break;
        case 'event':
          this.onEvent(msg.event, msg.action, false);
          break;
        case 'status':
          this.onStatus(msg.status);
          break;
        case 'rules':
          this.onRules(msg.rules);
          break;
        case 'pong':
          break;
        default:
          break;
      }
    });

    this.ws.addEventListener('close', () => {
      this._stopPing();
      this.onClose();
      if (!this.closedByUser) this._scheduleReconnect();
    });

    this.ws.addEventListener('error', () => {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
    });
  }

  _scheduleReconnect() {
    this.retry += 1;
    const delay = Math.min(15_000, 800 * 2 ** Math.min(this.retry, 5));
    setTimeout(() => {
      if (!this.closedByUser) this._open();
    }, delay);
  }

  _startPing() {
    this._stopPing();
    this.pingTimer = setInterval(() => this.send({ t: 'ping' }), 25_000);
  }

  _stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(obj));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  simulate(type, payload) {
    return this.send({ t: 'cmd', cmd: 'simulate', token: this.token, type, payload });
  }

  pushRules(rules) {
    return this.send({ t: 'cmd', cmd: 'rules', token: this.token, rules });
  }

  close() {
    this.closedByUser = true;
    this._stopPing();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}

/* ---------------- helpers ---------------- */

export async function api(path, { method = 'GET', token = '', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const fmt = {
  num(n) {
    const v = Number(n) || 0;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
    return String(v);
  },
  dur(ms) {
    const s = Math.floor((Number(ms) || 0) / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m ${ss}s`;
    return `${ss}s`;
  },
  time(ts) {
    try {
      return new Date(ts).toLocaleTimeString('vi-VN', { hour12: false });
    } catch {
      return '';
    }
  },
};

/** Escapes HTML de tranh XSS khi render text tu TikTok */
export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
