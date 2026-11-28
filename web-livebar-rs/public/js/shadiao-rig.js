/**
 * Authentic Pinterest + Cutout PNG 2D Skeletal Rigging Engine (60FPS, 100-Dancer Crowd)
 * Includes original character parts extracted directly from user's Pinterest board:
 * - pin_neko: White Cat Sailor Chibi (pneko_1/3/4/12/13/16/17)
 * - pin_suit: Black Mafia Gilet Suit (psuit_6/7/8/15/16 + hood_0 + meme/anime faces)
 * - pin_qipao: Red Cheongsam Girl (pqipao_0/1/2 + pface anime swap)
 * - pin_wuxia: White-Haired Wuxia Hero 10-pose frame switcher (pwuxia_0..9)
 * - Plus Hoodie Red-Hair, Ancient Panda, Boss Panda, Purple Glam Chibi
 */
(function () {
  const PART_FILES = [
    'hoodie_0', 'hoodie_1', 'hoodie_2', 'hoodie_3', 'hoodie_4', 'hoodie_5', 'hoodie_6',
    'panda_0', 'panda_1', 'panda_2', 'panda_3', 'panda_4', 'panda_5', 'panda_6', 'panda_7', 'panda_8', 'panda_9',
    'female_0', 'female_1', 'female_2', 'female_3', 'female_4', 'female_5', 'female_6', 'female_7', 'female_8', 'female_9', 'female_10',
    'face_0', 'face_1', 'face_2', 'face_3', 'face_4', 'face_5',
    'pneko_1', 'pneko_3', 'pneko_4', 'pneko_12', 'pneko_13', 'pneko_16', 'pneko_17',
    'psuit_1', 'psuit_6', 'psuit_7', 'psuit_8', 'psuit_15', 'psuit_16',
    'pqipao_0', 'pqipao_1', 'pqipao_2',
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

  const BODIES = [
    // 0: Authentic Pinterest White Cat Sailor Chibi!
    {
      id: 'pin_neko', head: 'pneko_1', torso: 'pneko_3', armL: 'pneko_16', armR: 'pneko_17', legL: 'pneko_12', legR: 'pneko_13',
      backHair: 'pneko_4', defaultWig: 0, supportsFaceSwap: false,
      armY: -47, armX: 14, legY: -22, legX: 9, headY: -62,
      torsoSize: [38, 56], armSize: [30, 32], legSize: [21, 46], headSize: [60, 56]
    },
    // 1: Authentic Pinterest Black Mafia Suit + Meme/Anime Face!
    {
      id: 'pin_suit', head: 'hoodie_0', torso: 'psuit_6', armL: 'psuit_7', armR: 'psuit_8', legL: 'psuit_15', legR: 'psuit_16',
      defaultWig: 1, supportsFaceSwap: true,
      armY: -50, armX: 15, legY: -24, legX: 10, headY: -66,
      torsoSize: [34, 62], armSize: [16, 44], legSize: [22, 48], headSize: [56, 58]
    },
    // 2: Authentic Pinterest Red Cheongsam Girl (3-pose swap + Anime face swap!)
    {
      id: 'pin_qipao', kind: 'pose_girl', poses: ['pqipao_0', 'pqipao_1', 'pqipao_2'], defaultWig: 0
    },
    // 3: Authentic Pinterest White-Haired Wuxia Hero (10-pose dynamic action flipbook!)
    {
      id: 'pin_wuxia', kind: 'pose_wuxia', poses: ['pwuxia_0', 'pwuxia_1', 'pwuxia_2', 'pwuxia_3', 'pwuxia_4', 'pwuxia_5', 'pwuxia_6', 'pwuxia_7', 'pwuxia_8', 'pwuxia_9'], defaultWig: 0
    },
    // 4: Hoodie Red-Hair + Meme Face
    {
      id: 'hoodie_red', head: 'hoodie_0', torso: 'hoodie_2', armL: 'hoodie_3', armR: 'hoodie_4', legL: 'hoodie_5', legR: 'hoodie_6',
      defaultWig: 1, supportsFaceSwap: true, armY: -50, armX: 17, legY: -22, legX: 11, headY: -66,
      torsoSize: [42, 62], armSize: [21, 50], legSize: [24, 52], headSize: [58, 60]
    },
    // 5: Ancient Bamboo-Hat Panda
    {
      id: 'panda_ancient', head: 'panda_0', torso: 'panda_3', armL: 'panda_5', armR: 'panda_6', legL: 'panda_7', legR: 'panda_8',
      defaultWig: 2, supportsFaceSwap: false, armY: -52, armX: 16, legY: -22, legX: 10, headY: -64,
      torsoSize: [44, 60], armSize: [34, 48], legSize: [22, 50], headSize: [60, 54]
    },
    // 6: Glam Purple Dress Chibi
    {
      id: 'girl_glam', head: 'female_0', torso: 'female_3', armL: 'female_4', armR: 'female_5', legL: 'female_6', legR: 'female_7',
      defaultWig: 3, supportsFaceSwap: false, isFemale: true, armY: -49, armX: 12, legY: -21, legX: 8, headY: -64,
      torsoSize: [36, 56], armSize: [19, 44], legSize: [19, 52], headSize: [58, 54]
    }
  ];

  // Combine meme faces + Pinterest cute anime faces!
  const FACES = ['face_0', 'pface_0', 'pface_6', 'pface_7', 'face_2', 'face_3', 'pface_1', 'pface_5', 'face_4', 'face_5'];
  const FEMALE_HEADS = ['female_0', 'female_8', 'female_9', 'female_10'];
  const WIG_NAMES = ['Nguyên bản', 'Tóc Đỏ Nhọn', 'Nón Lá Cổ Đại', 'Tóc Tím Idol', 'Vương Miện VIP'];

  function drawPart(ctx, img, dx, dy, dw, dh) {
    if (img && img.complete && img.naturalWidth > 0) ctx.drawImage(img, dx, dy, dw, dh);
  }

  function drawActor(ctx, actor, x, y, scale, t, isVip) {
    const body = BODIES[actor.bodyIdx % BODIES.length];
    const mode = actor.mode || 'idle';
    const p = actor.phase || 0;
    const spd = mode === 'twerk' ? 11.5 : mode === 'dj_party' ? 10 : mode === 'spin' ? 5.2 : mode === 'shuffle' ? 8.5 : 4.2;
    const beat = Math.sin(t * spd + p);
    const beat2 = Math.cos(t * spd + p);

    // Subtle floor ring & shadow
    ctx.save();
    const hue = ((t * 85 + (actor.domId || 1) * 55) % 360);
    if (isVip) {
      const ringG = ctx.createRadialGradient(x, y + 2, 2, x, y + 2, 54 * scale);
      ringG.addColorStop(0, 'rgba(37,244,238,0.65)');
      ringG.addColorStop(0.6, 'rgba(254,44,85,0.32)');
      ringG.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = ringG;
      ctx.beginPath(); ctx.ellipse(x, y + 2, 54 * scale, 13 * scale, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = `hsla(${hue}, 90%, 60%, 0.22)`;
      ctx.beginPath(); ctx.ellipse(x, y + 1, 26 * scale, 7 * scale, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(0,0,0,0.52)';
    ctx.beginPath(); ctx.ellipse(x, y, 20 * scale, 5.5 * scale, 0, 0, Math.PI * 2); ctx.fill();

    // Special Pose-Flipbook Characters from Pinterest (pqipao & pwuxia)!
    let tagOffsetY = 116;
    if (body.kind === 'pose_girl' || body.kind === 'pose_wuxia') {
      const poses = body.poses;
      const poseIdx = mode === 'idle' ? 0 : Math.floor(Math.abs(t * (mode === 'spin' ? 3.5 : 2.2) + p)) % poses.length;
      const im = P[poses[poseIdx]];
      const hop = Math.abs(beat) * (mode === 'dj_party' ? 12 : 6);
      const tilt = mode === 'twerk' ? beat * 0.14 : beat * 0.05;
      const flip = mode === 'spin' ? Math.cos(t * 4.5 + p) : 1;
      const sx = Math.abs(flip) < 0.2 ? (flip >= 0 ? 0.2 : -0.2) : flip;

      ctx.save();
      ctx.translate(x + (mode === 'twerk' ? beat * 8 * scale : 0), y - hop * scale);
      ctx.rotate(tilt);
      ctx.scale(scale * sx, scale * (1 + Math.sin(t * spd * 2 + p) * 0.04));
      if (im && im.complete && im.naturalWidth > 0) {
        const targetH = body.kind === 'pose_girl' ? 124 : 118;
        const targetW = (im.naturalWidth / im.naturalHeight) * targetH;
        ctx.drawImage(im, -targetW / 2, -targetH, targetW, targetH);
        // Put crisp Pinterest anime face onto blank pqipao face!
        if (body.kind === 'pose_girl' && flip > -0.2) {
          const fk = ['pface_0', 'pface_1', 'pface_6', 'pface_7'][Math.abs(actor.faceIdx || 0) % 4];
          drawPart(ctx, P[fk], -11, -targetH + 22, 22, 16);
        }
      }
      ctx.restore();
      tagOffsetY = 122 + hop;
    } else {
      // Full Skeletal Articulated PNG Rig
      let hipX = 0, hipY = 0, torsoTilt = 0, bodyFlipX = 1;
      let legLAng = 0, legRAng = 0, legLY = 0, legRY = 0;
      let armLAng = 0.14, armRAng = -0.14, headTilt = beat * 0.05, headBob = 0;

      if (mode === 'idle') {
        hipY = Math.abs(beat) * 3; armLAng = 0.12 + beat * 0.12; armRAng = -0.25 - Math.abs(beat) * 0.35; torsoTilt = beat * 0.03;
      } else if (mode === 'shuffle') {
        hipX = beat * 6; hipY = Math.abs(beat2) * 8; legLAng = beat * 0.38; legRAng = -beat * 0.38;
        legLY = Math.max(0, beat) * 5; legRY = Math.max(0, -beat) * 5; armLAng = -0.35 + beat2 * 0.55; armRAng = 0.35 + beat2 * 0.55; torsoTilt = beat * 0.08;
      } else if (mode === 'spin') {
        const spinAng = t * 5.0 + p; bodyFlipX = Math.cos(spinAng); hipY = Math.abs(Math.sin(spinAng * 2)) * 9;
        armLAng = 0.8 + Math.sin(spinAng) * 0.4; armRAng = -0.8 - Math.sin(spinAng) * 0.4;
        legLAng = Math.sin(spinAng) * 0.22; legRAng = -Math.sin(spinAng) * 0.22; headTilt = Math.sin(spinAng) * 0.08;
      } else if (mode === 'twerk') {
        hipX = beat * 11; hipY = 5 + Math.abs(beat2) * 5; torsoTilt = -0.20 + beat * 0.12;
        legLAng = 0.18; legRAng = -0.18; armLAng = 0.38 + beat * 0.18; armRAng = -0.38 + beat * 0.18;
        headTilt = -torsoTilt * 0.75 + beat * 0.08; headBob = Math.abs(beat2) * 3;
      } else if (mode === 'dj_party') {
        hipY = Math.abs(beat) * 14; torsoTilt = beat * 0.12; armLAng = 2.1 + Math.sin(t * 14 + p) * 0.32; armRAng = -2.1 - Math.sin(t * 14 + p) * 0.32;
        legLAng = beat * 0.28; legRAng = -beat * 0.28; headTilt = beat * 0.12;
      } else if (mode === 'kungfu') {
        torsoTilt = 0.10 * beat; hipY = Math.abs(beat) * 5; armLAng = 1.2 + beat * 0.6; armRAng = -0.5 + beat2 * 0.8;
        legLAng = 0.25 + beat * 0.22; legRAng = -0.25;
      }

      ctx.save();
      ctx.translate(x + hipX * scale, y - (24 + hipY) * scale);
      const sx = Math.abs(bodyFlipX) < 0.18 ? (bodyFlipX >= 0 ? 0.18 : -0.18) : bodyFlipX;
      ctx.scale(scale * sx, scale);

      const [lw, lh] = body.legSize;
      [[-body.legX, legLAng, legLY, body.legL], [body.legX, legRAng, legRY, body.legR]].forEach(([lx, lang, lift, partKey]) => {
        ctx.save(); ctx.translate(lx, body.legY - lift); ctx.rotate(lang);
        drawPart(ctx, P[partKey], -lw / 2, -4, lw, lh);
        ctx.restore();
      });

      ctx.save(); ctx.translate(0, body.legY); ctx.rotate(torsoTilt);
      const wigIdx = actor.wigIdx ?? body.defaultWig;
      if (wigIdx === 3) drawPart(ctx, P.female_1, -46, body.headY - 34, 92, 114);
      else if (body.backHair) drawPart(ctx, P[body.backHair], -32, body.headY - 12, 64, 42);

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
      let headKey = body.head;
      if (body.isFemale) headKey = FEMALE_HEADS[Math.abs(actor.faceIdx || 0) % FEMALE_HEADS.length];
      drawPart(ctx, P[headKey], -hw / 2, -hh + 12, hw, hh);

      if (body.supportsFaceSwap && bodyFlipX > -0.25) {
        drawPart(ctx, P[FACES[Math.abs(actor.faceIdx || 0) % FACES.length]], -18, -hh + 34, 36, 26);
      }

      if (wigIdx === 1) drawPart(ctx, P.hoodie_1, -38, -hh - 2, 76, 54);
      else if (wigIdx === 2) drawPart(ctx, P.panda_1, -46, -hh - 1, 92, 46);
      else if (wigIdx === 3) drawPart(ctx, P.female_2, -36, -hh + 6, 72, 58);
      else if (wigIdx === 4) {
        ctx.fillStyle = '#fbbf24'; ctx.strokeStyle = '#141418'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-14, -hh + 14); ctx.lineTo(-9, -hh - 2); ctx.lineTo(0, -hh + 7); ctx.lineTo(9, -hh - 2); ctx.lineTo(14, -hh + 14); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
      ctx.restore();
      ctx.restore();
      tagOffsetY = 116 + hipY;
    }

    // Compact Nameplate + Real Avatar
    const tagY = y - tagOffsetY * scale;
    const labelTxt = (actor.name || 'Khách').slice(0, 10);
    ctx.save();
    ctx.font = '700 9px "Be Vietnam Pro", sans-serif';
    const textW = ctx.measureText(labelTxt).width;
    const pillW = textW + 22;
    ctx.fillStyle = isVip ? 'rgba(12,18,28,0.88)' : 'rgba(9,9,14,0.78)';
    ctx.strokeStyle = isVip ? '#25f4ee' : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(x - pillW / 2, tagY - 9, pillW, 16, 8); ctx.fill(); ctx.stroke();

    const avIm = getAvatarImg(actor.avatar, actor.name);
    if (avIm && avIm.complete && avIm.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath(); ctx.arc(x - pillW / 2 + 8, tagY - 1, 6, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(avIm, x - pillW / 2 + 2, tagY - 7, 12, 12);
      ctx.restore();
    }
    ctx.fillStyle = isVip ? '#25f4ee' : '#f5f5f7';
    ctx.textAlign = 'left';
    ctx.fillText(labelTxt, x - pillW / 2 + 17, tagY + 2);

    const now = performance.now();
    if (actor.bubble && now < actor.bubbleUntil) {
      const bTxt = actor.bubble.slice(0, 18);
      const bw = Math.min(115, ctx.measureText(bTxt).width + 12);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.roundRect(x - bw / 2, tagY - 26, bw, 15, 6); ctx.fill();
      ctx.fillStyle = '#09090b'; ctx.font = '700 8.5px "Be Vietnam Pro", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(bTxt, x, tagY - 15.5);
    }
    ctx.restore();
    ctx.restore();
  }

  window.ShadiaoRig = { BODIES, FACES, WIG_NAMES, getAvatarImg, drawActor };
})();
