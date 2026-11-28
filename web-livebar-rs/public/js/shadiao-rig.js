/**
 * Curated Pinterest Cutout 2D/3D Skeletal Rigging Engine (60FPS, 100-Dancer 3D Bar Stage)
 * Strictly curated top-tier characters only (filterable via allowedChars):
 * 1. pin_neko    - White Cat Sailor Chibi (pneko_1/3/4/12/13/16/17)
 * 2. pin_suit    - Black Mafia Gilet Suit + Anime/Meme Face Swap (psuit + hoodie_0 + pface/face)
 * 3. pin_wuxia   - White-Haired Wuxia Hero 10-pose frame switcher (pwuxia_0..9)
 * 4. china_waifu - Original nhanvatchinh.gif 475-frame dancer (rendered directly into 3D space!)
 */
(function () {
  const PART_FILES = [
    'hoodie_0', 'hoodie_1',
    'face_0', 'face_1', 'face_2', 'face_3', 'face_4', 'face_5',
    'pneko_1', 'pneko_3', 'pneko_4', 'pneko_12', 'pneko_13', 'pneko_16', 'pneko_17',
    'psuit_1', 'psuit_6', 'psuit_7', 'psuit_8', 'psuit_15', 'psuit_16',
    'pqipao_0', 'pqipao_2',
    'pwuxia_0', 'pwuxia_1', 'pwuxia_2', 'pwuxia_3', 'pwuxia_4', 'pwuxia_5', 'pwuxia_6', 'pwuxia_7', 'pwuxia_8', 'pwuxia_9',
    'pface_0', 'pface_1', 'pface_3', 'pface_5', 'pface_6', 'pface_7'
  ];

  const P = {};
  PART_FILES.forEach((name) => {
    const im = new Image();
    im.src = `/media/parts/${name}.png`;
    P[name] = im;
  });

  const AV_COLS = [['#fe2c55', '#991b1b'], ['#25f4ee', '#0e7490'], ['#a855f7', '#581c87'], ['#38bdf8', '#1d4ed8'], ['#10b981', '#065f46'], ['#ec4899', '#9d174d']];
  const imgCache = new Map();
  function getAvatarImg(url, name) {
    const key = (url && /^https?:\/\//.test(url)) ? url : ('fb:' + (name || 'VIP'));
    if (imgCache.has(key)) return imgCache.get(key);
    const im = new Image();
    if (url && /^https?:\/\//.test(url)) {
      im.crossOrigin = 'anonymous';
      im.onerror = () => { im.src = makeSvgAv(name); };
      im.src = url;
    } else {
      im.src = makeSvgAv(name);
    }
    imgCache.set(key, im);
    return im;
  }
  function makeSvgAv(name) {
    const label = String(name || 'VIP').trim() || 'VIP';
    let h = 0; for (let i = 0; i < label.length; i++) h = (h * 31 + label.charCodeAt(i)) >>> 0;
    const [c1, c2] = AV_COLS[h % AV_COLS.length];
    const ini = label.slice(0, 2).toUpperCase().replace(/[<>&"]/g, '');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><circle cx="24" cy="24" r="24" fill="url(#g)"/><text x="24" y="30" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="800" font-size="18">${ini}</text></svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  }

  // Strictly curated 4 top-tier character rigs (standing neatly in place!)
  const CURATED = {
    pin_neko: {
      id: 'pin_neko', label: 'Bé Mèo Thủy Thủ',
      head: 'pneko_1', torso: 'pneko_3', armL: 'pneko_16', armR: 'pneko_17', legL: 'pneko_12', legR: 'pneko_13',
      backHair: 'pneko_4', defaultWig: 0, supportsFaceSwap: false,
      armY: -47, armX: 14, legY: -22, legX: 9, headY: -62,
      torsoSize: [38, 56], armSize: [30, 32], legSize: [21, 46], headSize: [60, 56]
    },
    pin_suit: {
      id: 'pin_suit', label: 'Tổng Tài Vest Đen',
      head: 'hoodie_0', torso: 'psuit_6', armL: 'psuit_7', armR: 'psuit_8', legL: 'psuit_15', legR: 'psuit_16',
      defaultWig: 1, supportsFaceSwap: true,
      armY: -50, armX: 15, legY: -24, legX: 10, headY: -66,
      torsoSize: [34, 62], armSize: [16, 44], legSize: [22, 48], headSize: [56, 58]
    },
    pin_wuxia: {
      id: 'pin_wuxia', label: 'Cao Thủ Cổ Trang',
      kind: 'pose_wuxia', poses: ['pwuxia_0', 'pwuxia_1', 'pwuxia_2', 'pwuxia_3', 'pwuxia_4', 'pwuxia_5', 'pwuxia_6', 'pwuxia_7', 'pwuxia_8', 'pwuxia_9'],
      defaultWig: 0
    },
    china_waifu: {
      id: 'china_waifu', label: 'Sườn Xám Cổ Trang',
      kind: 'china_waifu', poses: ['pqipao_0', 'pqipao_2'], defaultWig: 0
    }
  };
  const BODIES = [CURATED.pin_neko, CURATED.pin_suit, CURATED.pin_wuxia, CURATED.china_waifu];

  const FACES = ['pface_0', 'pface_1', 'pface_6', 'pface_7', 'face_0', 'face_2', 'face_3', 'face_4', 'face_5'];
  const WIG_NAMES = ['Nguyên bản', 'Tóc Đỏ Nhọn', 'Vương Miện VIP'];

  function drawPart(ctx, img, dx, dy, dw, dh) {
    if (img && img.complete && img.naturalWidth > 0) ctx.drawImage(img, dx, dy, dw, dh);
  }

  /**
   * Draw one character anchored at (x, y) on any Canvas 2D context (works for both 3D sprite textures and 2D overlays).
   * Characters dance in place cleanly without drifting horizontally off their floor tiles.
   */
  function drawActor(ctx, actor, x, y, scale, t, isVip, chinaFrameImg) {
    const body = CURATED[actor.charType] || BODIES[(actor.bodyIdx || 0) % BODIES.length];
    const mode = actor.mode || 'idle';
    const p = actor.phase || 0;
    const spd = mode === 'twerk' ? 11 : mode === 'dj_party' ? 10 : mode === 'spin' ? 5.2 : mode === 'shuffle' ? 8 : 4.2;
    const beat = Math.sin(t * spd + p);
    const beat2 = Math.cos(t * spd + p);

    ctx.save();
    // Subtle ground glow + shadow (zero orange tint)
    if (isVip) {
      const ringG = ctx.createRadialGradient(x, y + 2, 2, x, y + 2, 54 * scale);
      ringG.addColorStop(0, 'rgba(37,244,238,0.7)');
      ringG.addColorStop(0.6, 'rgba(254,44,85,0.35)');
      ringG.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = ringG;
      ctx.beginPath(); ctx.ellipse(x, y + 2, 54 * scale, 13 * scale, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(0,0,0,0.52)';
    ctx.beginPath(); ctx.ellipse(x, y, 22 * scale, 6 * scale, 0, 0, Math.PI * 2); ctx.fill();

    let tagOffsetY = 122;

    if (body.kind === 'china_waifu') {
      // Standing Dancing Cheongsam Waifu (uses live DJ_GIF frame if loaded, or pqipao_0/2 fallback)
      const hop = Math.abs(beat) * (mode === 'dj_party' ? 9 : 4);
      const tilt = mode === 'twerk' ? beat * 0.1 : beat * 0.04;
      const flip = mode === 'spin' ? Math.cos(t * 4.5 + p) : 1;
      const sx = Math.abs(flip) < 0.2 ? (flip >= 0 ? 0.2 : -0.2) : flip;

      ctx.save();
      ctx.translate(x, y - hop * scale);
      ctx.rotate(tilt);
      ctx.scale(scale * sx, scale * (1 + Math.sin(t * spd * 2 + p) * 0.03));
      if (chinaFrameImg && chinaFrameImg.complete && chinaFrameImg.naturalWidth > 0) {
        const aspect = chinaFrameImg.naturalWidth / Math.max(1, chinaFrameImg.naturalHeight);
        const targetH = 148;
        const targetW = aspect * targetH;
        ctx.drawImage(chinaFrameImg, -targetW / 2, -targetH + 6, targetW, targetH);
        tagOffsetY = 134 + hop;
      } else {
        const im = P[body.poses[Math.floor(Math.abs(t * 2 + p)) % body.poses.length]];
        if (im && im.complete && im.naturalWidth > 0) {
          const targetH = 124;
          const targetW = (im.naturalWidth / im.naturalHeight) * targetH;
          ctx.drawImage(im, -targetW / 2, -targetH, targetW, targetH);
          if (flip > -0.2) {
            const fk = ['pface_0', 'pface_1', 'pface_6', 'pface_7'][Math.abs(actor.faceIdx || 0) % 4];
            drawPart(ctx, P[fk], -11, -targetH + 22, 22, 16);
          }
        }
        tagOffsetY = 128 + hop;
      }
      ctx.restore();
    } else if (body.kind === 'pose_wuxia') {
      const poses = body.poses;
      const poseIdx = mode === 'idle' ? 0 : Math.floor(Math.abs(t * (mode === 'spin' ? 3.5 : 2.3) + p)) % poses.length;
      const im = P[poses[poseIdx]];
      const hop = Math.abs(beat) * (mode === 'dj_party' ? 10 : 5);
      const tilt = mode === 'twerk' ? beat * 0.12 : beat * 0.04;
      const flip = mode === 'spin' ? Math.cos(t * 4.5 + p) : 1;
      const sx = Math.abs(flip) < 0.2 ? (flip >= 0 ? 0.2 : -0.2) : flip;

      ctx.save();
      ctx.translate(x, y - hop * scale);
      ctx.rotate(tilt);
      ctx.scale(scale * sx, scale * (1 + Math.sin(t * spd * 2 + p) * 0.035));
      if (im && im.complete && im.naturalWidth > 0) {
        const targetH = 122;
        const targetW = (im.naturalWidth / im.naturalHeight) * targetH;
        ctx.drawImage(im, -targetW / 2, -targetH, targetW, targetH);
      }
      ctx.restore();
      tagOffsetY = 126 + hop;
    } else {
      // Standing In-Place Skeletal Cutout PNG Rig (pin_neko / pin_suit)
      let hipY = 0, torsoTilt = 0, bodyFlipX = 1;
      let legLAng = 0, legRAng = 0, legLY = 0, legRY = 0;
      let armLAng = 0.14, armRAng = -0.14, headTilt = beat * 0.05, headBob = 0;

      if (mode === 'idle') {
        hipY = Math.abs(beat) * 3; armLAng = 0.12 + beat * 0.12; armRAng = -0.25 - Math.abs(beat) * 0.35; torsoTilt = beat * 0.03;
      } else if (mode === 'shuffle') {
        hipY = Math.abs(beat2) * 8; legLAng = beat * 0.32; legRAng = -beat * 0.32;
        legLY = Math.max(0, beat) * 5; legRY = Math.max(0, -beat) * 5; armLAng = -0.35 + beat2 * 0.52; armRAng = 0.35 + beat2 * 0.52; torsoTilt = beat * 0.07;
      } else if (mode === 'spin') {
        const spinAng = t * 4.8 + p; bodyFlipX = Math.cos(spinAng); hipY = Math.abs(Math.sin(spinAng * 2)) * 8;
        armLAng = 0.75 + Math.sin(spinAng) * 0.38; armRAng = -0.75 - Math.sin(spinAng) * 0.38;
        legLAng = Math.sin(spinAng) * 0.18; legRAng = -Math.sin(spinAng) * 0.18; headTilt = Math.sin(spinAng) * 0.08;
      } else if (mode === 'twerk') {
        hipY = 4 + Math.abs(beat2) * 5; torsoTilt = -0.18 + beat * 0.12;
        legLAng = 0.14; legRAng = -0.14; armLAng = 0.35 + beat * 0.18; armRAng = -0.35 + beat * 0.18;
        headTilt = -torsoTilt * 0.75 + beat * 0.08; headBob = Math.abs(beat2) * 3;
      } else if (mode === 'dj_party') {
        hipY = Math.abs(beat) * 12; torsoTilt = beat * 0.1; armLAng = 2.0 + Math.sin(t * 14 + p) * 0.3; armRAng = -2.0 - Math.sin(t * 14 + p) * 0.3;
        legLAng = beat * 0.24; legRAng = -beat * 0.24; headTilt = beat * 0.1;
      } else if (mode === 'kungfu') {
        torsoTilt = 0.09 * beat; hipY = Math.abs(beat) * 5; armLAng = 1.1 + beat * 0.55; armRAng = -0.45 + beat2 * 0.75;
        legLAng = 0.2 + beat * 0.18; legRAng = -0.2;
      }

      ctx.save();
      ctx.translate(x, y - (24 + hipY) * scale);
      const sx = Math.abs(bodyFlipX) < 0.18 ? (bodyFlipX >= 0 ? 0.18 : -0.18) : bodyFlipX;
      ctx.scale(scale * sx, scale);

      const [lw, lh] = body.legSize;
      [[-body.legX, legLAng, legLY, body.legL], [body.legX, legRAng, legRY, body.legR]].forEach(([lx, lang, lift, partKey]) => {
        ctx.save(); ctx.translate(lx, body.legY - lift); ctx.rotate(lang);
        drawPart(ctx, P[partKey], -lw / 2, -4, lw, lh);
        ctx.restore();
      });

      ctx.save(); ctx.translate(0, body.legY); ctx.rotate(torsoTilt);
      if (body.backHair) drawPart(ctx, P[body.backHair], -32, body.headY - 12, 64, 42);

      const [aw, ah] = body.armSize;
      ctx.save(); ctx.translate(-body.armX, body.armY - body.legY); ctx.rotate(armLAng);
      drawPart(ctx, P[body.armL], -aw * 0.65, -4, aw, ah); ctx.restore();
      ctx.save(); ctx.translate(body.armX, body.armY - body.legY); ctx.rotate(armRAng);
      drawPart(ctx, P[body.armR], -aw * 0.35, -4, aw, ah); ctx.restore();

      const [tw, th] = body.torsoSize;
      drawPart(ctx, P[body.torso], -tw / 2, -th + 8, tw, th);
      if (body.id === 'pin_suit') drawPart(ctx, P.psuit_1, -9, -th + 10, 18, 42);

      ctx.save(); ctx.translate(0, (body.headY - body.legY) - headBob); ctx.rotate(headTilt);
      const [hw, hh] = body.headSize;
      drawPart(ctx, P[body.head], -hw / 2, -hh + 12, hw, hh);

      if (body.supportsFaceSwap && bodyFlipX > -0.25) {
        drawPart(ctx, P[FACES[Math.abs(actor.faceIdx || 0) % FACES.length]], -18, -hh + 34, 36, 26);
      }

      const wigIdx = actor.wigIdx ?? body.defaultWig;
      if (wigIdx === 1) drawPart(ctx, P.hoodie_1, -38, -hh - 2, 76, 54);
      else if (wigIdx === 2) {
        ctx.fillStyle = '#fbbf24'; ctx.strokeStyle = '#141418'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-14, -hh + 14); ctx.lineTo(-9, -hh - 2); ctx.lineTo(0, -hh + 7); ctx.lineTo(9, -hh - 2); ctx.lineTo(14, -hh + 14); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
      ctx.restore();
      ctx.restore();
      tagOffsetY = 120 + hipY;
    }

    // Crisp Avatar Pill + Nameplate
    const tagY = y - tagOffsetY * scale;
    const labelTxt = (actor.name || 'Khách').slice(0, 10);
    ctx.save();
    ctx.font = '700 10px "Be Vietnam Pro", sans-serif';
    const textW = ctx.measureText(labelTxt).width;
    const pillW = textW + 24;
    ctx.fillStyle = isVip ? 'rgba(12,18,28,0.9)' : 'rgba(9,9,14,0.82)';
    ctx.strokeStyle = isVip ? '#25f4ee' : 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(x - pillW / 2, tagY - 10, pillW, 18, 9); ctx.fill(); ctx.stroke();

    const avIm = getAvatarImg(actor.avatar, actor.name);
    if (avIm && avIm.complete && avIm.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath(); ctx.arc(x - pillW / 2 + 9, tagY - 1, 7, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(avIm, x - pillW / 2 + 2, tagY - 8, 14, 14);
      ctx.restore();
    }
    ctx.fillStyle = isVip ? '#25f4ee' : '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText(labelTxt, x - pillW / 2 + 19, tagY + 2.5);

    const now = performance.now();
    if (actor.bubble && now < actor.bubbleUntil) {
      const bTxt = actor.bubble.slice(0, 18);
      const bw = Math.min(124, ctx.measureText(bTxt).width + 12);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.roundRect(x - bw / 2, tagY - 28, bw, 16, 6); ctx.fill();
      ctx.fillStyle = '#09090b'; ctx.font = '700 9px "Be Vietnam Pro", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(bTxt, x, tagY - 17);
    }
    ctx.restore();
    ctx.restore();
  }

  window.ShadiaoRig = { CURATED, BODIES, FACES, WIG_NAMES, getAvatarImg, drawActor };
})();
