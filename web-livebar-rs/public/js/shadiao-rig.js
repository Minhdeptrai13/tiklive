/**
 * Crisp Cutout PNG 2D Skeletal Rigging Engine (60FPS)
 * Rigs real transparent sprite parts (/media/parts/*.png) around anatomical joints:
 * Hip/Legs -> Back Hair -> Torso -> Back/Front Arms -> Head -> Swap Face -> Front Hair/Hat.
 */
(function () {
  const PART_FILES = [
    'hoodie_0', 'hoodie_1', 'hoodie_2', 'hoodie_3', 'hoodie_4', 'hoodie_5', 'hoodie_6',
    'panda_0', 'panda_1', 'panda_2', 'panda_3', 'panda_4', 'panda_5', 'panda_6', 'panda_7', 'panda_8', 'panda_9',
    'female_0', 'female_1', 'female_2', 'female_3', 'female_4', 'female_5', 'female_6', 'female_7', 'female_8', 'female_9', 'female_10',
    'face_0', 'face_1', 'face_2', 'face_3', 'face_4', 'face_5'
  ];

  const P = {};
  PART_FILES.forEach((name) => {
    const im = new Image();
    im.src = `/media/parts/${name}.png`;
    P[name] = im;
  });

  // Dynamic colorful user avatar generator (fallback when viewer has no TikTok avatar URL)
  const AV_COLS = [['#fe2c55', '#991b1b'], ['#25f4ee', '#0e7490'], ['#a855f7', '#581c87'], ['#f59e0b', '#b45309'], ['#10b981', '#065f46'], ['#3b82f6', '#1e40af']];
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
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><text x="32" y="40" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="800" font-size="24">${ini}</text></svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  }

  // Exact proportions calibrated from extracted PNG dimensions (total character ~130px tall at scale=1)
  const BODIES = [
    {
      id: 'hoodie_red',
      head: 'hoodie_0', torso: 'hoodie_2',
      armL: 'hoodie_3', armR: 'hoodie_4',
      legL: 'hoodie_5', legR: 'hoodie_6',
      defaultWig: 1, supportsFaceSwap: true,
      armY: -50, armX: 17, legY: -22, legX: 11, headY: -66,
      torsoSize: [42, 62], armSize: [21, 50], legSize: [24, 52], headSize: [58, 60]
    },
    {
      id: 'panda_ancient',
      head: 'panda_0', torso: 'panda_3',
      armL: 'panda_5', armR: 'panda_6',
      legL: 'panda_7', legR: 'panda_8',
      defaultWig: 2, supportsFaceSwap: false,
      armY: -52, armX: 16, legY: -22, legX: 10, headY: -64,
      torsoSize: [44, 60], armSize: [34, 48], legSize: [22, 50], headSize: [60, 54]
    },
    {
      id: 'panda_boss',
      head: 'panda_0', torso: 'panda_2',
      armL: 'panda_4', armR: 'panda_9',
      legL: 'panda_7', legR: 'panda_8',
      defaultWig: 0, supportsFaceSwap: false,
      armY: -52, armX: 16, legY: -22, legX: 10, headY: -64,
      torsoSize: [44, 60], armSize: [22, 49], legSize: [22, 50], headSize: [60, 54]
    },
    {
      id: 'girl_glam',
      head: 'female_0', torso: 'female_3',
      armL: 'female_4', armR: 'female_5',
      legL: 'female_6', legR: 'female_7',
      defaultWig: 3, supportsFaceSwap: false, isFemale: true,
      armY: -49, armX: 12, legY: -21, legX: 8, headY: -64,
      torsoSize: [36, 56], armSize: [19, 44], legSize: [19, 52], headSize: [58, 54]
    }
  ];

  const FACES = ['face_0', 'face_1', 'face_2', 'face_3', 'face_4', 'face_5'];
  const FEMALE_HEADS = ['female_0', 'female_8', 'female_9', 'female_10'];
  const WIG_NAMES = ['Nguyên bản', 'Tóc Đỏ Nhọn', 'Nón Lá Cổ Đại', 'Tóc Tím Idol', 'Vương Miện VIP'];

  function drawPart(ctx, img, dx, dy, dw, dh) {
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, dx, dy, dw, dh);
    }
  }

  function drawActor(ctx, actor, x, y, scale, t, isVip) {
    const body = BODIES[actor.bodyIdx % BODIES.length];
    const mode = actor.mode || 'idle';
    const p = actor.phase || 0;
    const spd = mode === 'twerk' ? 11.5 : mode === 'dj_party' ? 10 : mode === 'spin' ? 5.2 : mode === 'shuffle' ? 8.5 : 4.2;
    const beat = Math.sin(t * spd + p);
    const beat2 = Math.cos(t * spd + p);

    // Skeletal Kinematics
    let hipX = 0, hipY = 0, torsoTilt = 0, bodyFlipX = 1;
    let legLAng = 0, legRAng = 0, legLY = 0, legRY = 0;
    let armLAng = 0.14, armRAng = -0.14, headTilt = beat * 0.05, headBob = 0;

    if (mode === 'idle') {
      hipY = Math.abs(beat) * 3;
      armLAng = 0.12 + beat * 0.12;
      armRAng = -0.25 - Math.abs(beat) * 0.35;
      torsoTilt = beat * 0.03;
    } else if (mode === 'shuffle') {
      hipX = beat * 6;
      hipY = Math.abs(beat2) * 8;
      legLAng = beat * 0.38;
      legRAng = -beat * 0.38;
      legLY = Math.max(0, beat) * 5;
      legRY = Math.max(0, -beat) * 5;
      armLAng = -0.35 + beat2 * 0.55;
      armRAng = 0.35 + beat2 * 0.55;
      torsoTilt = beat * 0.08;
    } else if (mode === 'spin') {
      const spinAng = t * 5.0 + p;
      bodyFlipX = Math.cos(spinAng);
      hipY = Math.abs(Math.sin(spinAng * 2)) * 9;
      armLAng = 0.8 + Math.sin(spinAng) * 0.4;
      armRAng = -0.8 - Math.sin(spinAng) * 0.4;
      legLAng = Math.sin(spinAng) * 0.22;
      legRAng = -Math.sin(spinAng) * 0.22;
      headTilt = Math.sin(spinAng) * 0.08;
    } else if (mode === 'twerk') {
      hipX = beat * 11;
      hipY = 5 + Math.abs(beat2) * 5;
      torsoTilt = -0.20 + beat * 0.12;
      legLAng = 0.18; legRAng = -0.18;
      armLAng = 0.38 + beat * 0.18;
      armRAng = -0.38 + beat * 0.18;
      headTilt = -torsoTilt * 0.75 + beat * 0.08;
      headBob = Math.abs(beat2) * 3;
    } else if (mode === 'dj_party') {
      hipY = Math.abs(beat) * 14;
      torsoTilt = beat * 0.12;
      armLAng = 2.1 + Math.sin(t * 14 + p) * 0.32;
      armRAng = -2.1 - Math.sin(t * 14 + p) * 0.32;
      legLAng = beat * 0.28; legRAng = -beat * 0.28;
      headTilt = beat * 0.12;
    } else if (mode === 'kungfu') {
      torsoTilt = 0.10 * beat;
      hipY = Math.abs(beat) * 5;
      armLAng = 1.2 + beat * 0.6;
      armRAng = -0.5 + beat2 * 0.8;
      legLAng = 0.25 + beat * 0.22;
      legRAng = -0.25;
    }

    ctx.save();
    // 1) Multi-color Disco Ring Glow under Feet
    const hue = ((t * 90 + (actor.domId || 1) * 65) % 360);
    const ringG = ctx.createRadialGradient(x, y + 2, 4, x, y + 2, (isVip ? 58 : 42) * scale);
    ringG.addColorStop(0, isVip ? 'rgba(251,191,36,0.78)' : `hsla(${hue}, 95%, 60%, 0.58)`);
    ringG.addColorStop(0.65, `hsla(${(hue + 110) % 360}, 95%, 55%, 0.25)`);
    ringG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ringG;
    ctx.beginPath(); ctx.ellipse(x, y + 2, (isVip ? 56 : 42) * scale, 13 * scale, 0, 0, Math.PI * 2); ctx.fill();

    // 2) Ground Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.58)';
    ctx.beginPath(); ctx.ellipse(x, y, 22 * scale, 6 * scale, 0, 0, Math.PI * 2); ctx.fill();

    // Anchor at bottom center (feet rest at y)
    ctx.translate(x + hipX * scale, y - (24 + hipY) * scale);
    const sx = Math.abs(bodyFlipX) < 0.18 ? (bodyFlipX >= 0 ? 0.18 : -0.18) : bodyFlipX;
    ctx.scale(scale * sx, scale);

    // 3) LEFT & RIGHT LEGS (Cutout PNGs!)
    const [lw, lh] = body.legSize;
    [[-body.legX, legLAng, legLY, body.legL], [body.legX, legRAng, legRY, body.legR]].forEach(([lx, lang, lift, partKey]) => {
      ctx.save();
      ctx.translate(lx, body.legY - lift);
      ctx.rotate(lang);
      drawPart(ctx, P[partKey], -lw / 2, -4, lw, lh);
      ctx.restore();
    });

    // 4) TORSO + BACK HAIR + ARMS + HEAD + FACE + FRONT WIG
    ctx.save();
    ctx.translate(0, body.legY);
    ctx.rotate(torsoTilt);

    const wigIdx = actor.wigIdx ?? body.defaultWig;
    // Back Hair layer behind Torso & Head when Purple Idol wig is active!
    if (wigIdx === 3) {
      drawPart(ctx, P.female_1, -46, body.headY - 34, 92, 114);
    }

    // Back Arms (drawn slightly behind torso edges for clean layering)
    const [aw, ah] = body.armSize;
    ctx.save();
    ctx.translate(-body.armX, body.armY - body.legY);
    ctx.rotate(armLAng);
    drawPart(ctx, P[body.armL], -aw * 0.65, -4, aw, ah);
    ctx.restore();

    ctx.save();
    ctx.translate(body.armX, body.armY - body.legY);
    ctx.rotate(armRAng);
    drawPart(ctx, P[body.armR], -aw * 0.35, -4, aw, ah);
    ctx.restore();

    // Torso Cutout PNG
    const [tw, th] = body.torsoSize;
    drawPart(ctx, P[body.torso], -tw / 2, -th + 8, tw, th);

    // Head Joint
    ctx.save();
    ctx.translate(0, (body.headY - body.legY) - headBob);
    ctx.rotate(headTilt);

    const [hw, hh] = body.headSize;
    let headKey = body.head;
    if (body.isFemale) {
      const fIdx = Math.abs(actor.faceIdx || 0) % FEMALE_HEADS.length;
      headKey = FEMALE_HEADS[fIdx];
    }
    drawPart(ctx, P[headKey], -hw / 2, -hh + 12, hw, hh);

    // Swap Meme Face PNG on blank white head!
    if (body.supportsFaceSwap && bodyFlipX > -0.25) {
      const fKey = FACES[Math.abs(actor.faceIdx || 0) % FACES.length];
      drawPart(ctx, P[fKey], -18, -hh + 34, 36, 28);
    }

    // Front Wig / Hat / Crown PNG!
    if (wigIdx === 1) {
      drawPart(ctx, P.hoodie_1, -38, -hh - 2, 76, 54);
    } else if (wigIdx === 2) {
      drawPart(ctx, P.panda_1, -46, -hh - 1, 92, 46);
    } else if (wigIdx === 3) {
      drawPart(ctx, P.female_2, -36, -hh + 6, 72, 58);
    } else if (wigIdx === 4) {
      // Gold VIP Crown
      ctx.fillStyle = '#fbbf24'; ctx.strokeStyle = '#141418'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-14, -hh + 14); ctx.lineTo(-9, -hh - 2); ctx.lineTo(0, -hh + 7); ctx.lineTo(9, -hh - 2); ctx.lineTo(14, -hh + 14); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }

    ctx.restore(); // end head
    ctx.restore(); // end torso
    ctx.restore(); // end root

    // 5) Crisp Viewer Nameplate + REAL Avatar Pill & Chat Bubble above Head
    const tagY = y - (116 + hipY) * scale;
    const tagW = Math.min(126, Math.max(66, (actor.name || 'Khách').length * 6.5 + 32));
    ctx.save();
    ctx.fillStyle = isVip ? 'rgba(30,18,6,0.92)' : 'rgba(9,9,14,0.88)';
    ctx.strokeStyle = isVip ? '#fbbf24' : 'rgba(255,255,255,0.32)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(x - tagW / 2, tagY - 12, tagW, 22, 11); ctx.fill(); ctx.stroke();

    const avIm = getAvatarImg(actor.avatar, actor.name);
    if (avIm && avIm.complete && avIm.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath(); ctx.arc(x - tagW / 2 + 11, tagY - 1, 8.5, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(avIm, x - tagW / 2 + 2.5, tagY - 9.5, 17, 17);
      ctx.restore();
    }
    ctx.fillStyle = isVip ? '#fde68a' : '#ffffff';
    ctx.font = '700 10px "Be Vietnam Pro", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText((actor.name || 'Khách').slice(0, 12), x - tagW / 2 + 24, tagY + 2.5);

    const now = performance.now();
    const bTxt = (actor.bubble && now < actor.bubbleUntil) ? actor.bubble : (actor.animLabel && isVip ? actor.animLabel : '');
    if (bTxt) {
      const bw = Math.min(144, Math.max(64, bTxt.length * 6.4 + 16));
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.roundRect(x - bw / 2, tagY - 36, bw, 20, 8); ctx.fill();
      ctx.fillStyle = '#09090b'; ctx.font = '700 9.5px "Be Vietnam Pro", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(bTxt.slice(0, 22), x, tagY - 22.5);
    }
    ctx.restore();
  }

  window.ShadiaoRig = {
    BODIES,
    FACES,
    WIG_NAMES,
    getAvatarImg,
    drawActor
  };
})();
