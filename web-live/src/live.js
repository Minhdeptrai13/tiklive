'use strict';

/**
 * LiveManager — lớp bọc quanh tiktok-live-connector.
 *
 * Trách nhiệm:
 *  - Kết nối / ngắt kết nối tới TikTok LIVE theo username.
 *  - Tự động reconnect với exponential backoff.
 *  - Chuẩn hoá event thô -> schema thống nhất (normalize.js).
 *  - Giữ thống kê phòng live (viewer, tim, quà, follow...).
 *  - Chế độ DEMO sinh dữ liệu giả để test overlay không cần live thật.
 *
 * Không bao giờ throw ra ngoài: mọi lỗi được bắt và phát qua sự kiện 'status'.
 */

const { EventEmitter } = require('node:events');
const config = require('./config');
const { normalizeEvent } = require('./normalize');
const { isValidUsername, sanitizeText } = require('./security');

const STATUS = {
  IDLE: 'idle',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  RECONNECTING: 'reconnecting',
  DISCONNECTED: 'disconnected',
  ERROR: 'error',
};

const DEMO_USERS = [
  { nickname: 'Mèo Lười', uniqueId: 'meoluoi' },
  { nickname: 'Bé Bắp', uniqueId: 'bebap2k3' },
  { nickname: 'Hoàng Tử Gió', uniqueId: 'hoangtugio' },
  { nickname: 'Cô Đơn', uniqueId: 'codon_99' },
  { nickname: 'Trà Sữa', uniqueId: 'trasua.full' },
  { nickname: 'Dế Mèn', uniqueId: 'demen' },
  { nickname: 'Anh Ba Khía', uniqueId: 'anhbakhia' },
  { nickname: 'Ngọc Trinh', uniqueId: 'ngoctrinh' },
];

const DEMO_CHATS = [
  'Live hay quá ad ơi',
  'Cho em xin bài này với',
  'Chào mọi người',
  'Đẹp trai quá',
  'Ai đang xem vậy',
  'Nhạc hay thật sự',
  'Ủng hộ kênh nha',
  'Hôm nay live mấy tiếng vậy',
  'Có ai ở Hà Nội không',
  'Quà to quá',
  'Xin chào từ Đà Nẵng',
  'Mới vào phòng',
];

const DEMO_GIFTS = [
  { name: 'Rose', diamond: 1 },
  { name: 'TikTok', diamond: 1 },
  { name: 'Finger Heart', diamond: 5 },
  { name: 'Ice Cream', diamond: 10 },
  { name: 'Corgi', diamond: 299 },
  { name: 'Galaxy', diamond: 1000 },
  { name: 'Universe', diamond: 34999 },
];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

class LiveManager extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(50);

    this.status = STATUS.IDLE;
    this.username = '';
    this.connection = null;
    this.connectorLib = null;
    this.connectorError = null;

    this.autoReconnect = true;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.manualStop = false;

    this.demoTimer = null;
    this.demo = config.demoMode;

    this.stats = this._emptyStats();
    this.lastError = '';
    this.connectedAt = 0;
  }

  _emptyStats() {
    return {
      viewers: 0,
      likes: 0,
      diamonds: 0,
      gifts: 0,
      chats: 0,
      follows: 0,
      shares: 0,
      subscribes: 0,
      members: 0,
      events: 0,
    };
  }

  /** Trạng thái gọn để trả về API. */
  snapshot() {
    return {
      status: this.status,
      username: this.username,
      demo: this.demo,
      autoReconnect: this.autoReconnect,
      reconnectAttempt: this.reconnectAttempt,
      connectedAt: this.connectedAt,
      uptimeMs: this.connectedAt ? Date.now() - this.connectedAt : 0,
      lastError: this.lastError,
      connectorReady: Boolean(this.connectorLib),
      connectorError: this.connectorError,
      stats: { ...this.stats },
    };
  }

  _setStatus(status, extra) {
    this.status = status;
    this.emit('status', { ...this.snapshot(), ...(extra || {}) });
  }

  /** Nạp thư viện tiktok-live-connector (ESM) bằng dynamic import. */
  async loadConnector() {
    if (this.connectorLib) return this.connectorLib;
    if (this.connectorError) throw new Error(this.connectorError);

    try {
      const mod = await import('tiktok-live-connector');
      const Ctor =
        mod.WebcastPushConnection ||
        mod.TikTokLiveConnection ||
        (mod.default && (mod.default.WebcastPushConnection || mod.default.TikTokLiveConnection)) ||
        (typeof mod.default === 'function' ? mod.default : null);

      if (!Ctor) throw new Error('Không tìm thấy class kết nối trong tiktok-live-connector');
      this.connectorLib = Ctor;
      return Ctor;
    } catch (err) {
      this.connectorError =
        'Không nạp được tiktok-live-connector: ' +
        (err && err.message ? err.message : String(err)) +
        ' — hãy chạy "npm install" và dùng Node >= 18.';
      throw new Error(this.connectorError);
    }
  }

  /**
   * Kết nối tới 1 username.
   * @param {string} username
   * @param {{ demo?: boolean }} [options]
   */
  async connect(username, options) {
    const opts = options || {};
    const clean = String(username || '').trim().replace(/^@+/, '');

    if (!isValidUsername(clean)) {
      const err = new Error('Username TikTok không hợp lệ (2-24 ký tự: a-z, 0-9, ".", "_")');
      err.code = 'INVALID_USERNAME';
      throw err;
    }

    await this.disconnect({ silent: true });

    this.username = clean;
    this.manualStop = false;
    this.reconnectAttempt = 0;
    this.stats = this._emptyStats();
    this.lastError = '';

    if (opts.demo === true || this.demo) {
      this.demo = true;
      this._startDemo();
      return this.snapshot();
    }

    this._setStatus(STATUS.CONNECTING);

    let Ctor;
    try {
      Ctor = await this.loadConnector();
    } catch (err) {
      this.lastError = err.message;
      this._setStatus(STATUS.ERROR);
      throw err;
    }

    const connOptions = {
      processInitialData: false,
      enableExtendedGiftInfo: true,
      enableWebsocketUpgrade: true,
      requestPollingIntervalMs: 2000,
      clientParams: {},
      sessionId: config.sessionId || undefined,
      ttTargetIdc: config.ttTargetIdc || undefined,
    };

    const connection = new Ctor(clean, connOptions);
    this.connection = connection;
    this._bindEvents(connection);

    try {
      await connection.connect();
      this.connectedAt = Date.now();
      this.reconnectAttempt = 0;
      this._setStatus(STATUS.CONNECTED);
      return this.snapshot();
    } catch (err) {
      this.lastError = err && err.message ? err.message : String(err);
      this._setStatus(STATUS.ERROR);
      this._scheduleReconnect();
      throw err;
    }
  }

  _bindEvents(connection) {
    const emit = (type, raw) => {
      try {
        const event = normalizeEvent(type, raw);
        this._trackStats(event);
        this.emit('event', event);
      } catch (err) {
        this.emit('warn', { message: 'normalize_failed', type, error: String(err) });
      }
    };

    connection.on('chat', (data) => emit('chat', data));
    connection.on('gift', (data) => emit('gift', data));
    connection.on('like', (data) => emit('like', data));
    connection.on('member', (data) => emit('member', data));
    connection.on('subscribe', (data) => emit('subscribe', data));
    connection.on('roomUser', (data) => emit('roomUser', data));

    // v2 gộp follow/share vào event 'social'; bản cũ tách riêng.
    connection.on('social', (data) => {
      const label = String((data && data.label) || '').toLowerCase();
      if (label === 'follow') emit('follow', data);
      else if (label === 'share') emit('share', data);
    });
    connection.on('follow', (data) => emit('follow', data));
    connection.on('share', (data) => emit('share', data));

    connection.on('streamEnd', (data) => {
      this.lastError = 'Live đã kết thúc';
      this._setStatus(STATUS.DISCONNECTED, { reason: 'stream_end' });
      this.emit('event', normalizeEvent('streamEnd', data || {}));
      this._cleanupConnection();
    });

    connection.on('disconnected', () => {
      this._cleanupConnection();
      if (this.manualStop) {
        this._setStatus(STATUS.DISCONNECTED);
        return;
      }
      this._setStatus(STATUS.RECONNECTING);
      this._scheduleReconnect();
    });

    connection.on('error', (err) => {
      this.lastError = err && err.message ? err.message : String(err);
      this.emit('warn', { message: 'connection_error', error: this.lastError });
    });
  }

  _trackStats(event) {
    this.stats.events += 1;
    switch (event.type) {
      case 'chat':
        this.stats.chats += 1;
        break;
      case 'gift':
        this.stats.gifts += 1;
        this.stats.diamonds += event.gift ? event.gift.totalDiamond : 0;
        break;
      case 'like':
        this.stats.likes = Math.max(this.stats.likes, event.like ? event.like.total : 0);
        break;
      case 'follow':
        this.stats.follows += 1;
        break;
      case 'share':
        this.stats.shares += 1;
        break;
      case 'subscribe':
        this.stats.subscribes += 1;
        break;
      case 'member':
        this.stats.members += 1;
        break;
      case 'roomUser':
        this.stats.viewers = event.viewers || 0;
        break;
      default:
        break;
    }
  }

  _scheduleReconnect() {
    if (!this.autoReconnect || this.manualStop || this.demo) return;
    if (this.reconnectTimer) return;

    this.reconnectAttempt += 1;
    const base = config.reconnect.minDelay;
    const max = config.reconnect.maxDelay;
    const delay = Math.min(max, base * Math.pow(1.7, Math.min(this.reconnectAttempt - 1, 8)));
    const jitter = Math.floor(Math.random() * 800);

    this.emit('warn', {
      message: 'reconnect_scheduled',
      attempt: this.reconnectAttempt,
      delayMs: delay + jitter,
    });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualStop || !this.username) return;
      this.connect(this.username, { demo: false }).catch((err) => {
        this.lastError = err && err.message ? err.message : String(err);
        this._scheduleReconnect();
      });
    }, delay + jitter);

    if (typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref();
  }

  _cleanupConnection() {
    if (!this.connection) return;
    try {
      this.connection.removeAllListeners();
    } catch {
      /* ignore */
    }
    this.connection = null;
  }

  async disconnect(options) {
    const opts = options || {};
    this.manualStop = true;
    this.autoReconnect = false;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._stopDemo();

    const conn = this.connection;
    this._cleanupConnection();

    if (conn) {
      try {
        if (typeof conn.disconnect === 'function') await conn.disconnect();
      } catch {
        /* ignore */
      }
    }

    this.connectedAt = 0;
    this.reconnectAttempt = 0;
    if (!opts.silent) this._setStatus(STATUS.DISCONNECTED);
    return this.snapshot();
  }

  setAutoReconnect(value) {
    this.autoReconnect = Boolean(value);
    if (this.autoReconnect && this.status === STATUS.RECONNECTING) this._scheduleReconnect();
    return this.snapshot();
  }

  /* ----------------------------- DEMO MODE ----------------------------- */

  _startDemo() {
    this._stopDemo();
    this.connectedAt = Date.now();
    this._setStatus(STATUS.CONNECTED, { demo: true });

    const tick = () => {
      const roll = Math.random();
      const user = pick(DEMO_USERS);

      if (roll < 0.55) {
        this._emitDemo('chat', { user, comment: pick(DEMO_CHATS) });
      } else if (roll < 0.75) {
        const gift = pick(DEMO_GIFTS);
        this._emitDemo('gift', {
          user,
          gift: {
            giftId: String(gift.diamond),
            name: gift.name,
            diamondCount: gift.diamond,
            isStreakable: false,
          },
          repeatCount: randomInt(1, 5),
          repeatEnd: 1,
        });
      } else if (roll < 0.87) {
        this._emitDemo('like', { user, likeCount: randomInt(1, 30), totalLikeCount: this.stats.likes + randomInt(1, 30) });
      } else if (roll < 0.93) {
        this._emitDemo('follow', { user });
      } else if (roll < 0.97) {
        this._emitDemo('share', { user });
      } else {
        this._emitDemo('member', { user, action: 1 });
      }

      this.stats.viewers = Math.max(1, this.stats.viewers + randomInt(-3, 5));
      this.emit('event', normalizeEvent('roomUser', { viewerCount: this.stats.viewers }));

      this.demoTimer = setTimeout(tick, randomInt(700, 2200));
      if (typeof this.demoTimer.unref === 'function') this.demoTimer.unref();
    };

    this.demoTimer = setTimeout(tick, 600);
    if (typeof this.demoTimer.unref === 'function') this.demoTimer.unref();
  }

  _emitDemo(type, raw) {
    const event = normalizeEvent(type, raw);
    this._trackStats(event);
    this.emit('event', event);
  }

  _stopDemo() {
    if (this.demoTimer) {
      clearTimeout(this.demoTimer);
      this.demoTimer = null;
    }
  }

  /** Bắn 1 event thủ công để test overlay. */
  inject(type, payload) {
    const allowed = ['chat', 'gift', 'like', 'follow', 'share', 'subscribe', 'member', 'roomUser'];
    const safeType = allowed.includes(type) ? type : 'chat';
    const event = normalizeEvent(safeType, payload || {});
    this._trackStats(event);
    this.emit('event', event);
    return event;
  }

  shutdown() {
    this.manualStop = true;
    this.autoReconnect = false;
    this._stopDemo();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this._cleanupConnection();
  }
}

module.exports = { LiveManager, STATUS, sanitizeText };
