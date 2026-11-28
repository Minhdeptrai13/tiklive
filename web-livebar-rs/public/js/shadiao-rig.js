/**
 * Shadiao / Chinese Bear Animation 2D Skeletal Rigging Engine (60FPS)
 * Modular bone-jointed characters: Legs, Torso/Outfit, Left/Right Arms, Head, Expression Face, Swap Wigs.
 * Matches styles: Chibi Hoodie Red-Hair, Ancient Bamboo-Hat Panda, Suit Boss Panda, Wuxia Warrior, Glam Dress Girl.
 */
(function () {
  const INK = '#141418';

  // Dynamic colorful SVG avatar generator (fallback when viewer has no TikTok avatar URL)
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

  const BODIES = [
    { id: 'hoodie_red',    skin: '#fff7ed', jacket: '#3b4d3b', inner: '#d4d4d8', pants: '#27272a', shoes: '#e4e4e7', isPanda: false, defaultWig: 1 },
    { id: 'panda_ancient', skin: '#ffffff', jacket: '#52657a', inner: '#334155', pants: '#1e293b', shoes: '#18181b', isPanda: true,  defaultWig: 2 },
    { id: 'panda_boss',    skin: '#ffffff', jacket: '#18181b', inner: '#f4f4f5', pants: '#09090b', shoes: '#27272a', isPanda: true,  defaultWig: 0 },
    { id: 'wuxia_white',   skin: '#fef2f2', jacket: '#312e81', inner: '#f5f5f7', pants: '#1e1b4b', shoes: '#09090b', isPanda: false, defaultWig: 3 },
    { id: 'girl_glam',     skin: '#fff1f2', jacket: '#18181b', inner: '#fbbf24', pants: '#18181b', shoes: '#111115', isPanda: false, defaultWig: 4, isDress: true }
  ];

  const FACES = ['smirk', 'anime_cute', 'laugh', 'shades', 'love', 'derp'];
  const WIG_NAMES = ['Đầu Trọc Gấu', 'Tóc Đỏ Nhọn', 'Nón Lá Cổ Đại', 'Tóc Bờm Kiếm Hiệp', 'Tóc Tím Xoã Dài', 'Tóc Xù Afro DJ', 'Vương Miện VIP'];

  /* ── DRAW EXPRESSION ON FACE (BIAOQING MEME + CUTE ANIME EYES) ── */
  function drawFace(ctx, face, t) {
    ctx.save();
    ctx.strokeStyle = INK; ctx.fillStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (face === 'anime_cute' || face === 'love') {
      // Rosy blush
      ctx.fillStyle = 'rgba(244, 114, 182, 0.55)';
      ctx.beginPath(); ctx.ellipse(-11, 4, 4.2, 2.2, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(11, 4, 4.2, 2.2, 0, 0, Math.PI * 2); ctx.fill();
      // Big sparkling eyes
      [-7.5, 7.5].forEach((ex) => {
        if (face === 'love') {
          ctx.fillStyle = '#fe2c55';
          ctx.beginPath(); ctx.arc(ex - 1.5, -2, 2, 0, Math.PI * 2); ctx.arc(ex + 1.5, -2, 2, 0, Math.PI * 2);
          ctx.moveTo(ex - 3.5, -1); ctx.lineTo(ex, 3.5); ctx.lineTo(ex + 3.5, -1); ctx.fill();
        } else {
          ctx.fillStyle = '#18181b'; ctx.beginPath(); ctx.ellipse(ex, -2, 3.2, 4.2, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(ex - 1, -3.5, 1.4, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(ex + 1, -1, 0.8, 0, Math.PI * 2); ctx.fill();
        }
      });
      ctx.strokeStyle = INK; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(0, 4.5, 3.5, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
    } else if (face === 'shades') {
      // Cool pixel/club sunglasses
      ctx.fillStyle = '#09090b'; ctx.strokeStyle = '#25f4ee'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.roundRect(-14, -6, 12, 7.5, 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#fe2c55';
      ctx.beginPath(); ctx.roundRect(2, -6, 12, 7.5, 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(-2, -3); ctx.lineTo(2, -3); ctx.stroke();
      // Smirk mouth
      ctx.strokeStyle = INK; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-4, 6); ctx.quadraticCurveTo(2, 8, 6, 4); ctx.stroke();
    } else if (face === 'laugh') {
      // Hilarious Shadiao wide laugh
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-11, -4); ctx.lineTo(-5, -1.5); ctx.lineTo(-11, 1); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(11, -4); ctx.lineTo(5, -1.5); ctx.lineTo(11, 1); ctx.stroke();
      ctx.fillStyle = '#ef4444'; ctx.strokeStyle = INK; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(0, 6.5, 6.5, 5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.fillRect(-4.5, 2.5, 9, 2.5);
    } else if (face === 'derp') {
      // Classic cross-eyed Biaoqing meme face
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-11, -7); ctx.lineTo(-4, -5); ctx.moveTo(11, -7); ctx.lineTo(4, -5); ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(-7, -2, 3.8, 3, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(7, -2, 3.8, 3, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(-5.5, -2, 1.5, 0, Math.PI * 2); ctx.arc(5.5, -2, 1.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-5, 6); ctx.quadraticCurveTo(0, 3, 5, 6.5); ctx.stroke();
    } else {
      // Classic Panda Smirk (Biaoqing kinh điển!)
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-12, -6); ctx.lineTo(-4, -5); ctx.moveTo(4, -5); ctx.lineTo(12, -6); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.ellipse(-7.5, -2, 4, 2.8, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(7.5, -2, 4, 2.8, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = INK;
      const look = Math.sin(t * 1.8) * 1.1;
      ctx.beginPath(); ctx.arc(-7.5 + look, -2, 1.5, 0, Math.PI * 2); ctx.arc(7.5 + look, -2, 1.5, 0, Math.PI * 2); ctx.fill();
      // Smug nose & mouth
      ctx.beginPath(); ctx.arc(0, 2, 1.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-5, 5.5); ctx.quadraticCurveTo(0, 8.5, 6, 4.5); ctx.stroke();
    }
    ctx.restore();
  }

  /* ── DRAW MODULAR WIGS / HATS ON TOP OF HEAD ── */
  function drawWig(ctx, wigIdx) {
    if (!wigIdx) return;
    ctx.save(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    if (wigIdx === 1) {
      // Red Spiky Anime/Chibi Hair (exact match to image #1 left circled guy!)
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.moveTo(-21, -2); ctx.lineTo(-24, -14); ctx.lineTo(-14, -13); ctx.lineTo(-16, -25);
      ctx.lineTo(-4, -19); ctx.lineTo(2, -28); ctx.lineTo(10, -19); ctx.lineTo(20, -24);
      ctx.lineTo(17, -12); ctx.lineTo(24, -10); ctx.lineTo(19, 1);
      ctx.quadraticCurveTo(8, -11, 0, -6); ctx.quadraticCurveTo(-8, -11, -21, -2);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (wigIdx === 2) {
      // Ancient Chinese Straw Hat (exact match to image #1 right circled Panda!)
      ctx.fillStyle = '#d97706';
      ctx.beginPath(); ctx.moveTo(-34, -9); ctx.quadraticCurveTo(0, -34, 34, -9);
      ctx.quadraticCurveTo(0, -14, -34, -9); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath(); ctx.ellipse(0, -17, 13, 6, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else if (wigIdx === 3) {
      // Black & Silver Flowing Wuxia Hair (exact match to middle circled warrior!)
      ctx.fillStyle = '#18181b';
      ctx.beginPath(); ctx.moveTo(-22, 4); ctx.quadraticCurveTo(-26, -24, 0, -25);
      ctx.quadraticCurveTo(26, -24, 22, 4); ctx.lineTo(14, -10); ctx.lineTo(0, -5); ctx.lineTo(-14, -10);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#e4e4e7';
      ctx.beginPath(); ctx.moveTo(-4, -24); ctx.lineTo(6, -24); ctx.lineTo(14, -8); ctx.lineTo(4, -12); ctx.closePath(); ctx.fill();
    } else if (wigIdx === 4) {
      // Flowing Purple Bangs (back long hair drawn behind head!)
      ctx.fillStyle = '#7e22ce';
      ctx.beginPath(); ctx.moveTo(-21, 6); ctx.quadraticCurveTo(-22, -22, 0, -22);
      ctx.quadraticCurveTo(22, -22, 21, 6); ctx.quadraticCurveTo(10, -14, 0, -9);
      ctx.quadraticCurveTo(-10, -14, -21, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (wigIdx === 5) {
      // Afro Hair + Neon DJ Headphones
      ctx.fillStyle = '#27272a';
      [[-12, -16, 11], [12, -16, 11], [0, -21, 12]].forEach(([hx, hy, hr]) => {
        ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
      ctx.strokeStyle = '#25f4ee'; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.arc(0, -6, 22, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
      ctx.fillStyle = '#fe2c55'; ctx.fillRect(-25, -9, 6, 12);
      ctx.fillStyle = '#25f4ee'; ctx.fillRect(19, -9, 6, 12);
    } else if (wigIdx === 6) {
      // VIP Gold Crown
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath(); ctx.moveTo(-14, -14); ctx.lineTo(-10, -28); ctx.lineTo(0, -20); ctx.lineTo(10, -28); ctx.lineTo(14, -14); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  /* ── DRAW SKELETAL RIGGED CHARACTER (60FPS JOINT ANIMATION) ── */
  function drawShadiaoRig(ctx, actor, x, y, scale, t, isVip) {
    const body = BODIES[actor.bodyIdx % BODIES.length];
    const mode = actor.mode || 'idle';
    const p = actor.phase || 0;
    const spd = mode === 'twerk' ? 11 : mode === 'dj_party' ? 10 : mode === 'spin' ? 6 : mode === 'shuffle' ? 8.5 : 4.2;
    const beat = Math.sin(t * spd + p);
    const beat2 = Math.cos(t * spd + p);

    // Skeletal Kinematics per Animation Mode
    let hipX = 0, hipY = 0, torsoTilt = 0, bodyFlipX = 1;
    let legLAng = 0, legRAng = 0, kneeLY = 0, kneeRY = 0;
    let armLAng = 0.25, armRAng = -0.25, headTilt = beat * 0.06, headBounce = 0;

    if (mode === 'idle') {
      hipY = Math.abs(beat) * 3;
      armLAng = 0.2 + beat * 0.18;
      armRAng = -0.35 - Math.abs(beat) * 0.4; // cute wave
      torsoTilt = beat * 0.04;
    } else if (mode === 'shuffle') {
      hipX = beat * 6;
      hipY = Math.abs(beat2) * 8;
      legLAng = beat * 0.48;
      legRAng = -beat * 0.48;
      kneeLY = Math.max(0, beat) * 5;
      kneeRY = Math.max(0, -beat) * 5;
      armLAng = -0.5 + beat2 * 0.7;
      armRAng = 0.5 + beat2 * 0.7;
      torsoTilt = beat * 0.1;
    } else if (mode === 'spin') {
      // 360-degree turn animation!
      const spinAng = t * 5.2 + p;
      bodyFlipX = Math.cos(spinAng);
      hipY = Math.abs(Math.sin(spinAng * 2)) * 9;
      armLAng = -1.1 + Math.sin(spinAng) * 0.4;
      armRAng = 1.1 - Math.sin(spinAng) * 0.4;
      legLAng = Math.sin(spinAng) * 0.25;
      legRAng = -Math.sin(spinAng) * 0.25;
      headTilt = Math.sin(spinAng) * 0.12;
    } else if (mode === 'twerk') {
      // Booty wiggle / hip thrust!
      hipX = beat * 11;
      hipY = 5 + Math.abs(beat2) * 5;
      torsoTilt = -0.22 + beat * 0.12;
      legLAng = 0.22; legRAng = -0.22;
      armLAng = 0.45 + beat * 0.2;
      armRAng = -0.45 + beat * 0.2;
      headTilt = -torsoTilt * 0.8 + beat * 0.1;
      headBounce = Math.abs(beat2) * 3;
    } else if (mode === 'dj_party') {
      hipY = Math.abs(beat) * 14;
      torsoTilt = beat * 0.14;
      armLAng = -2.3 + Math.sin(t * 14 + p) * 0.38;
      armRAng = 2.3 - Math.sin(t * 14 + p) * 0.38;
      legLAng = beat * 0.32; legRAng = -beat * 0.32;
      headTilt = beat * 0.16;
    } else if (mode === 'kungfu') {
      torsoTilt = 0.12 * beat;
      hipY = Math.abs(beat) * 5;
      armLAng = -1.4 + beat * 0.8;
      armRAng = 0.6 + beat2 * 0.9;
      legLAng = 0.3 + beat * 0.25;
      legRAng = -0.3;
    }

    ctx.save();
    // 1) Multi-color Disco Spotlight Circle on Bar Floor
    const hue = ((t * 90 + (actor.domId || 1) * 65) % 360);
    const ringG = ctx.createRadialGradient(x, y + 2, 4, x, y + 2, (isVip ? 54 : 38) * scale);
    ringG.addColorStop(0, isVip ? 'rgba(251,191,36,0.75)' : `hsla(${hue}, 95%, 60%, 0.55)`);
    ringG.addColorStop(0.65, `hsla(${(hue + 110) % 360}, 95%, 55%, 0.25)`);
    ringG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ringG;
    ctx.beginPath(); ctx.ellipse(x, y + 2, (isVip ? 52 : 38) * scale, 13 * scale, 0, 0, Math.PI * 2); ctx.fill();

    // 2) Ground Drop Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.58)';
    ctx.beginPath(); ctx.ellipse(x, y, 22 * scale, 6 * scale, 0, 0, Math.PI * 2); ctx.fill();

    // Root Character Anchor at feet (x, y)
    ctx.translate(x + hipX * scale, y - (24 + hipY) * scale);
    const sx = Math.abs(bodyFlipX) < 0.18 ? (bodyFlipX >= 0 ? 0.18 : -0.18) : bodyFlipX;
    ctx.scale(scale * sx, scale);

    ctx.strokeStyle = INK; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // 3) LEFT & RIGHT LEGS (jointed at hip)
    [[-8, legLAng, kneeLY], [8, legRAng, kneeRY]].forEach(([lx, lang, lift]) => {
      ctx.save(); ctx.translate(lx, 4 - lift); ctx.rotate(lang);
      ctx.fillStyle = body.isDress ? body.skin : body.pants;
      ctx.beginPath(); ctx.roundRect(-4.5, 0, 9, 17, 4); ctx.fill(); ctx.stroke();
      // Sneaker / Heel
      ctx.fillStyle = body.shoes;
      ctx.beginPath(); ctx.roundRect(-5, 14, 11.5, 6.5, 3); ctx.fill(); ctx.stroke();
      ctx.restore();
    });

    // 4) TORSO & ARMS (tilting from hip joint)
    ctx.save();
    ctx.translate(0, 4);
    ctx.rotate(torsoTilt);

    // Back Arm
    ctx.save(); ctx.translate(-13, -24); ctx.rotate(armLAng);
    ctx.fillStyle = body.jacket;
    ctx.beginPath(); ctx.roundRect(-4.5, 0, 9, 18, 4.5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = body.skin;
    ctx.beginPath(); ctx.arc(0, 19, 3.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();

    // Torso / Outfit
    if (body.isDress) {
      // Glam dress silhouette
      ctx.fillStyle = body.jacket;
      ctx.beginPath(); ctx.moveTo(-11, -28); ctx.lineTo(11, -28); ctx.lineTo(14, 4); ctx.lineTo(-14, 4); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = body.inner; ctx.fillRect(-10, -10, 20, 3);
    } else {
      // Hoodie / Suit / Robe jacket
      ctx.fillStyle = body.inner;
      ctx.beginPath(); ctx.roundRect(-12, -29, 24, 30, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = body.jacket;
      ctx.beginPath(); ctx.roundRect(-14, -30, 10, 31, 5); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.roundRect(4, -30, 10, 31, 5); ctx.fill(); ctx.stroke();
      // Tie / Necklace accent
      if (body.id === 'panda_boss') {
        ctx.fillStyle = '#fe2c55'; ctx.beginPath(); ctx.moveTo(-2, -26); ctx.lineTo(2, -26); ctx.lineTo(0, -10); ctx.closePath(); ctx.fill();
      }
    }

    // Front Arm
    ctx.save(); ctx.translate(13, -24); ctx.rotate(armRAng);
    ctx.fillStyle = body.jacket;
    ctx.beginPath(); ctx.roundRect(-4.5, 0, 9, 18, 4.5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = body.skin;
    ctx.beginPath(); ctx.arc(0, 19, 3.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();

    // 5) HEAD + PANDA EARS + EXPRESSION FACE + WIG (jointed at neck)
    ctx.save();
    ctx.translate(0, -44 - headBounce);
    ctx.rotate(headTilt);

    if ((actor.wigIdx ?? body.defaultWig) === 4) {
      ctx.fillStyle = '#6b21a8'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(-22, -16, 44, 40, 12); ctx.fill(); ctx.stroke();
    }
    if ((actor.wigIdx ?? body.defaultWig) === 3) {
      ctx.fillStyle = '#18181b'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(-22, -14, 44, 34, 10); ctx.fill(); ctx.stroke();
    }

    if (body.isPanda) {
      ctx.fillStyle = '#18181b';
      ctx.beginPath(); ctx.arc(-15, -13, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(15, -13, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // Iconic Shadiao Round White/Skin Head
    ctx.fillStyle = body.skin;
    ctx.beginPath(); ctx.ellipse(0, 0, 21, 18.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    // Face & Hair/Wig
    if (bodyFlipX > -0.25) {
      drawFace(ctx, actor.face || 'smirk', t);
    }
    drawWig(ctx, actor.wigIdx ?? body.defaultWig);

    ctx.restore(); // end head
    ctx.restore(); // end torso
    ctx.restore(); // end root

    // 6) Crisp Viewer Nameplate + REAL Avatar Pill & Chat Bubble above Head (always readable, never flipped!)
    const tagY = y - (88 + hipY) * scale;
    const tagW = Math.min(124, Math.max(66, (actor.name || 'Khách').length * 6.5 + 32));
    ctx.save();
    ctx.fillStyle = isVip ? 'rgba(30,18,6,0.92)' : 'rgba(9,9,14,0.86)';
    ctx.strokeStyle = isVip ? '#fbbf24' : 'rgba(255,255,255,0.28)';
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
    drawActor: drawShadiaoRig
  };
})();
