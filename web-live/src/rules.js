'use strict';

/**
 * Rule engine: quyết định sự kiện nào được hiển thị trên overlay,
 * nội dung text ra sao, có phải "quà lớn" (big gift) hay không.
 * Toàn bộ cấu hình có thể chỉnh trực tiếp từ dashboard qua PUT /api/rules.
 */

const { sanitizeText } = require('./security');

const DEFAULT_RULES = {
  version: 1,
  chat: {
    enabled: true,
    minLength: 1,
    maxLength: 140,
    template: '{nickname}: {text}',
  },
  gift: {
    enabled: true,
    minDiamond: 0,
    skipStreak: true,
    bigGiftDiamond: 100,
    template: '{nickname} đã tặng {giftName} ×{count}',
  },
  like: {
    enabled: true,
    milestone: 100,
    template: '{nickname} đã thả {count} tim',
  },
  follow: {
    enabled: true,
    template: '{nickname} vừa theo dõi kênh!',
  },
  share: {
    enabled: true,
    template: '{nickname} vừa chia sẻ live',
  },
  subscribe: {
    enabled: true,
    template: '{nickname} vừa đăng ký kênh',
  },
  member: {
    enabled: false,
    template: '{nickname} đã vào phòng',
  },
  alerts: {
    enabled: true,
    types: ['gift', 'follow', 'share', 'subscribe'],
    minDiamond: 1,
    durationMs: 6000,
    maxQueue: 5,
  },
};

const ALERT_TYPES = new Set(['gift', 'follow', 'share', 'subscribe', 'like', 'member']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Deep merge có kiểm soát: chỉ nhận key đã tồn tại trong default, ép kiểu an toàn. */
function mergeRules(base, patch) {
  const out = structuredClone(base);
  if (!isPlainObject(patch)) return out;

  for (const [key, value] of Object.entries(patch)) {
    if (!(key in out)) continue;
    const current = out[key];

    if (isPlainObject(current) && isPlainObject(value)) {
      for (const [subKey, subValue] of Object.entries(value)) {
        if (!(subKey in current)) continue;
        const ref = current[subKey];
        if (typeof ref === 'boolean') current[subKey] = Boolean(subValue);
        else if (typeof ref === 'number') {
          const n = Number(subValue);
          if (Number.isFinite(n)) current[subKey] = Math.max(0, n);
        } else if (Array.isArray(ref)) {
          if (Array.isArray(subValue)) {
            current[subKey] = subValue
              .filter((item) => typeof item === 'string' && ALERT_TYPES.has(item))
              .slice(0, 8);
          }
        } else if (typeof ref === 'string') {
          current[subKey] = sanitizeText(String(subValue), 160);
        }
      }
    } else if (typeof current === 'boolean') {
      out[key] = Boolean(value);
    } else if (typeof current === 'number') {
      const n = Number(value);
      if (Number.isFinite(n)) out[key] = Math.max(0, n);
    }
  }

  out.version = Number(base.version || 1);
  return out;
}

function renderTemplate(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (match, key) => {
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

function buildVars(event) {
  return {
    nickname: event.user?.nickname || event.user?.uniqueId || 'Ai đó',
    uniqueId: event.user?.uniqueId || '',
    text: event.text || '',
    giftName: event.gift?.name || 'Quà',
    count: event.gift?.count ?? event.like?.count ?? 0,
    diamond: event.gift?.totalDiamond ?? 0,
    total: event.like?.total ?? 0,
  };
}

/**
 * Áp dụng rule cho 1 event.
 * @returns {{ chat: object|null, alert: object|null }}
 */
function applyRules(event, rules) {
  const r = rules || DEFAULT_RULES;
  const result = { chat: null, alert: null };
  const cfg = r[event.type];
  if (!cfg || !cfg.enabled) return result;

  const vars = buildVars(event);

  if (event.type === 'chat') {
    const text = event.text || '';
    if (text.length < (cfg.minLength ?? 1)) return result;
    if (text.length > (cfg.maxLength ?? 140)) return result;
    result.chat = {
      id: event.id,
      ts: event.ts,
      user: event.user,
      text,
      rendered: renderTemplate(cfg.template, vars),
    };
    return result;
  }

  if (!ALERT_TYPES.has(event.type)) return result;
  if (!r.alerts?.enabled) return result;
  if (Array.isArray(r.alerts.types) && !r.alerts.types.includes(event.type)) return result;

  let tier = 'normal';

  if (event.type === 'gift') {
    const gift = event.gift || {};
    if (cfg.skipStreak && gift.streakable && gift.repeatEnd === 0) return result;
    if (gift.totalDiamond < (cfg.minDiamond ?? 0)) return result;
    if (gift.totalDiamond < (r.alerts.minDiamond ?? 0)) return result;
    if (gift.totalDiamond >= (cfg.bigGiftDiamond ?? 100)) tier = 'big';
  }

  if (event.type === 'like') {
    const milestone = Math.max(1, cfg.milestone ?? 100);
    const total = event.like?.total ?? event.like?.count ?? 0;
    const count = event.like?.count ?? 0;
    const before = Math.max(0, total - count);
    const crossed = Math.floor(total / milestone) > Math.floor(before / milestone);
    if (!crossed) return result;
    vars.count = total;
  }

  result.alert = {
    id: event.id,
    ts: event.ts,
    type: event.type,
    tier,
    user: event.user,
    gift: event.gift || null,
    durationMs: Math.min(20000, Math.max(1500, r.alerts.durationMs ?? 6000)),
    rendered: renderTemplate(cfg.template, vars),
  };

  return result;
}

module.exports = { DEFAULT_RULES, ALERT_TYPES, mergeRules, applyRules, renderTemplate };
