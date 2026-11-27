'use strict';

/**
 * Chuẩn hoá dữ liệu thô từ TikTok Webcast thành schema thống nhất.
 * Mọi dữ liệu đi ra khỏi đây đều đã được làm sạch (sanitize) và giới hạn độ dài.
 */

const crypto = require('node:crypto');
const { sanitizeText, safeImageUrl } = require('./security');

const MAX_TEXT = 200;
const MAX_NAME = 40;

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeUser(raw) {
  const u = raw && typeof raw === 'object' ? raw : {};
  const uniqueId = sanitizeText(String(u.uniqueId || u.unique_id || u.userId || ''), 64);
  return {
    id: sanitizeText(String(u.userId || u.id || uniqueId || ''), 64),
    uniqueId,
    nickname: sanitizeText(String(u.nickname || u.nickName || uniqueId || 'Ẩn danh'), MAX_NAME),
    avatar: safeImageUrl(u.profilePictureUrl || u.avatarThumb || u.avatarMedium || ''),
    isModerator: Boolean(u.isModerator || u.moderator),
    isSubscriber: Boolean(u.isSubscriber || u.subscriber),
    isFollower: Boolean(u.isFollower || u.followRole > 0),
  };
}

function baseEvent(type, raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    id: crypto.randomUUID(),
    type,
    ts: Date.now(),
    user: normalizeUser(data.user || data.userInfo || data),
  };
}

/**
 * @param {'chat'|'gift'|'like'|'member'|'follow'|'share'|'subscribe'|'roomUser'|'streamEnd'} type
 * @param {object} raw
 */
function normalizeEvent(type, raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const event = baseEvent(type, data);

  switch (type) {
    case 'chat': {
      event.text = sanitizeText(String(data.comment ?? data.content ?? data.text ?? ''), MAX_TEXT);
      event.isQuestion = Boolean(data.isQuestion);
      break;
    }
    case 'gift': {
      const gift = data.gift && typeof data.gift === 'object' ? data.gift : data;
      const repeatCount = Math.max(1, toNumber(data.repeatCount ?? gift.repeatCount, 1));
      event.gift = {
        id: sanitizeText(String(gift.giftId ?? gift.id ?? ''), 32),
        name: sanitizeText(String(gift.name ?? gift.giftName ?? gift.describe ?? 'Quà tặng'), MAX_NAME),
        diamond: Math.max(0, toNumber(gift.diamondCount ?? gift.diamond_count, 0)),
        count: repeatCount,
        totalDiamond: Math.max(0, toNumber(gift.diamondCount ?? gift.diamond_count, 0)) * repeatCount,
        type: toNumber(gift.giftType ?? data.giftType, 0),
        repeatEnd: toNumber(data.repeatEnd ?? 1, 1),
        streakable: Boolean(gift.isStreakable ?? gift.streakable),
      };
      break;
    }
    case 'like': {
      const count = Math.max(1, toNumber(data.likeCount ?? data.count, 1));
      event.like = {
        count,
        total: Math.max(count, toNumber(data.totalLikeCount ?? data.total, count)),
      };
      break;
    }
    case 'member': {
      event.action = toNumber(data.action, 1);
      break;
    }
    case 'roomUser': {
      event.viewers = Math.max(0, toNumber(data.viewerCount ?? data.viewers, 0));
      break;
    }
    case 'streamEnd': {
      event.reason = sanitizeText(String(data.reason ?? ''), 80);
      break;
    }
    default:
      break;
  }

  return event;
}

module.exports = { normalizeEvent, normalizeUser };
