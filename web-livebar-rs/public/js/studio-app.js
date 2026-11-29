/* TikLive Studio — Monochrome Obsidian Console + Real Rust SQLite & WebSocket */
(() => {
  const state = {
    user: null,
    bundle: null,
    ws: null,
    wsPingMs: 0,
    authMode: 'login',
    view: 'overview',
    conn: 'OFFLINE',
    startedAt: null,
    masterVol: 0.8,
    masterMuted: false,
    perfLight: false,
    feedFilter: 'all',
    feedPaused: false,

    kpi: { viewers: 0, peak: 0, diamonds: 0, goal: 5000, chatTotal: 0, likes: 0, follows: 0, shares: 0 },
    pulse: [],
    vips: [],
    events: [],
    studio: { selectedId: null, grid: true, safe: false, bg: 'club', layers: [], dirty: false },
    tts: { route: 'browser', dict: [] },
    mixer: {
      ducking: true, depth: 30, duckActive: false,
      channels: [
        { id: 'master', label: 'MASTER', val: 85, mute: false, solo: false, lvl: 0 },
        { id: 'bgm', label: 'NHẠC NỀN', val: 45, mute: false, solo: false, lvl: 0 },
        { id: 'tts', label: 'TTS', val: 90, mute: false, solo: false, lvl: 0 },
        { id: 'alerts', label: 'ALERTS', val: 85, mute: false, solo: false, lvl: 0 },
        { id: 'sfx', label: 'GAME SFX', val: 75, mute: false, solo: false, lvl: 0 }
      ]
    }
  };

  const PADS = [
    { id: 'follow', preset: 'chime_neon', name: 'Follow', sub: 'Soft Chime', key: 'Alt+1' },
    { id: 'small', preset: 'coin_pop', name: 'Quà nhỏ', sub: 'Crystal Pluck', key: 'Alt+2' },
    { id: 'big', preset: 'bass_drop', name: 'Quà lớn', sub: 'Sub Bass Drop', key: 'Alt+3' },
    { id: 'like', preset: 'bubble_soft', name: 'Tim', sub: 'Micro Bubble', key: 'Alt+4' },
    { id: 'airhorn', preset: 'airhorn', name: 'Airhorn', sub: 'Club Synth', key: 'Alt+5' },
    { id: 'whoosh', preset: 'whoosh', name: 'Whoosh', sub: 'Scene Sweep', key: 'Alt+6' },
    { id: 'levelup', preset: 'level_up', name: 'Level Up', sub: 'Arp Chord', key: 'Alt+7' },
    { id: 'tick', preset: 'tick_soft', name: 'Tick', sub: 'Tactile Click', key: 'Alt+8' }
  ];

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => (Number(n) || 0).toLocaleString('vi-VN');

  async function api(url, opts = {}) {
    const r = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(j.error || 'Lỗi kết nối máy chủ');
    return j;
  }

  function showToast(msg) {
    const stack = document.getElementById('toastStack');
    const t = document.createElement('div');
    t.className = 'pointer-events-auto modal-in px-3.5 py-2.5 rounded-lg bg-[#16161c]/95 border border-white/[0.14] backdrop-blur-xl text-[12px] text-[#f5f5f7] shadow-2xl max-w-[320px]';
    t.textContent = msg;
    stack.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity 0.2s'; setTimeout(() => t.remove(), 220); }, 2500);
  }

  /* ── Auth ── */
  window.setAuthMode = (mode) => {
    state.authMode = mode;
    document.getElementById('authTabLogin').className = mode === 'login' ? 'py-1.5 rounded-md text-[12px] font-medium bg-white/[0.12] text-white' : 'py-1.5 rounded-md text-[12px] text-[#8e929b] hover:text-white';
    document.getElementById('authTabReg').className = mode === 'register' ? 'py-1.5 rounded-md text-[12px] font-medium bg-white/[0.12] text-white' : 'py-1.5 rounded-md text-[12px] text-[#8e929b] hover:text-white';
    document.getElementById('authDisplayWrap').classList.toggle('hidden', mode === 'login');
    document.getElementById('authHeading').textContent = mode === 'login' ? 'Mở bàn trộn Console' : 'Khởi tạo Studio riêng';
    document.getElementById('btnAuthSubmit').textContent = mode === 'login' ? 'Đăng nhập Console' : 'Tạo tài khoản & Vào Console';
    document.getElementById('authErr').classList.add('hidden');
  };

  document.getElementById('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('authErr');
    errEl.classList.add('hidden');
    const btn = document.getElementById('btnAuthSubmit');
    btn.disabled = true;
    try {
      const url = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body = {
        username: document.getElementById('authUser').value.trim(),
        displayName: document.getElementById('authDisplay').value.trim(),
        password: document.getElementById('authPass').value
      };
      const res = await api(url, { method: 'POST', body: JSON.stringify(body) });
      bootConsole(res.user, res.bundle);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  window.logoutUser = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => { });
    location.reload();
  };

  /* ── Boot Console ── */
  function bootConsole(user, bundle) {
    state.user = user;
    state.bundle = bundle;
    document.getElementById('authScreen').classList.add('hidden');
    document.getElementById('consoleApp').classList.remove('hidden');
    document.getElementById('railUserLabel').textContent = user.displayName || user.username;

    if (bundle.vault && bundle.vault.defaultTiktokUsername) {
      document.getElementById('topUsername').value = '@' + bundle.vault.defaultTiktokUsername;
      document.getElementById('vaultUser').value = bundle.vault.defaultTiktokUsername;
    }

    syncBundleToUI();
    connectWS();
    startClockLoop();
    requestAnimationFrame(animLoop);
  }

  function activeScene() {
    if (!state.bundle || !state.bundle.scenes.length) return null;
    return state.bundle.scenes.find((s) => s.isActive) || state.bundle.scenes[0];
  }

  function overlayUrl(extraParams) {
    const key = state.user ? state.user.overlayKey : '';
    const qs = [];
    if (key) qs.push('key=' + encodeURIComponent(key));
    if (extraParams) qs.push(extraParams);
    return location.origin + '/overlay' + (qs.length ? '?' + qs.join('&') : '');
  }

  window.openFullscreenShareStage = () => {
    const userVal = (document.getElementById('topUsername')?.value || '').trim().replace(/^@/, '');
    const extra = 'share=1' + (userVal ? '&user=' + encodeURIComponent(userVal) : '');
    const targetUrl = overlayUrl(extra);
    // Mobile/tablet browsers often block window.open popups -> navigate directly or expand fullscreen seamlessly!
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || window.innerWidth < 768;
    if (isMobile) {
      location.href = targetUrl;
      return;
    }
    const win = window.open(targetUrl, 'tiklive_share_stage', 'width=1280,height=760,menubar=no,toolbar=no,location=no,status=no');
    if (win) win.focus();
    else location.href = targetUrl;
  };

  window.togglePreviewFullscreen = () => {
    const box = document.getElementById('gameStageBox');
    const frm = document.getElementById('gameOverlayFrame');
    if (!box) return;
    const isExpanding = !box.classList.contains('stage-expanded');
    if (isExpanding && frm && !frm.src.includes('share=1')) {
      const userVal = (document.getElementById('topUsername')?.value || '').trim().replace(/^@/, '');
      frm.src = overlayUrl('share=1' + (userVal ? '&user=' + encodeURIComponent(userVal) : ''));
    }
    box.classList.toggle('stage-expanded', isExpanding);
    document.body.style.overflow = isExpanding ? 'hidden' : '';
    if (isExpanding) {
      if (box.requestFullscreen) box.requestFullscreen().catch(() => {});
      else if (box.webkitRequestFullscreen) try { box.webkitRequestFullscreen(); } catch {}
    } else {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
  };
  window.addEventListener('message', (ev) => {
    if (ev && ev.data === 'toggle_stage_expand') window.togglePreviewFullscreen();
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) {
      const box = document.getElementById('gameStageBox');
      if (box) box.classList.remove('stage-expanded');
      document.body.style.overflow = '';
    }
  });

  function syncBundleToUI() {
    const b = state.bundle;
    if (!b) return;
    window.TikLiveAudio.applyConfig(b.sounds, b.tts);

    // Top Scene Switcher
    const sw = document.getElementById('quickSceneBar');
    sw.innerHTML = b.scenes.slice(0, 5).map((s, i) => `
      <button type="button" class="scene-tab ${s.isActive ? 'active' : ''}" data-sid="${s.id}" onclick="activateScene(${s.id})">
        <kbd>${esc(s.hotkey || ('F' + (i + 1)))}</kbd><span>${esc(s.name)}</span>
      </button>`).join('');

    // Studio Editor active scene
    const sc = activeScene();
    if (sc) {
      state.studio.layers = JSON.parse(JSON.stringify(sc.layers || []));
      if (!state.studio.layers.some((x) => x.id === state.studio.selectedId)) {
        state.studio.selectedId = state.studio.layers[0] ? state.studio.layers[0].id : null;
      }
      state.perfLight = !!sc.performanceGuard;
      document.getElementById('perfLightToggle').checked = state.perfLight;
      setStageBg(sc.chromaKey ? 'chroma' : (sc.bgMode || 'club'), true);
      renderLayerStack();
      renderStageWidgets();
      syncInspector();
    }

    // Export URL
    document.getElementById('overlayUrlInput').value = overlayUrl();
    document.getElementById('overlayOpenLink').href = overlayUrl();

    // Vault health
    if (b.vault) updateVaultHealthUI(b.vault.sessionHealth, b.vault.hasSessionId);

    // Games
    const g = b.games || {};
    const activeG = g.activeGame || 'dance_floor';
    updateGameTabsUI(activeG);
    if (g.danceFloor) {
      document.getElementById('djSpriteChk').checked = g.danceFloor.useDjSprite !== false;
      document.getElementById('djBeamsChk').checked = g.danceFloor.beams !== false;
      if (document.getElementById('djMediaType')) document.getElementById('djMediaType').value = g.danceFloor.mediaType || 'youtube';
      if (document.getElementById('djMediaUrl')) document.getElementById('djMediaUrl').value = g.danceFloor.mediaUrl || 'https://www.youtube.com/watch?v=K4DyBUG242c';
      if (document.getElementById('djMediaMuted')) document.getElementById('djMediaMuted').checked = !!g.danceFloor.mediaMuted;
      if (document.getElementById('djCameraPreset')) document.getElementById('djCameraPreset').value = g.danceFloor.cameraPreset || 'auto_top_orbit';
      if (document.getElementById('djCrowdFilter')) document.getElementById('djCrowdFilter').value = g.danceFloor.crowdFilter || 'all';
      const allowed = Array.isArray(g.danceFloor.allowedChars) && g.danceFloor.allowedChars.length ? g.danceFloor.allowedChars : ['pin_neko', 'pin_suit', 'pin_wuxia', 'china_waifu'];
      document.querySelectorAll('.char-filter-chk').forEach(chk => {
        chk.checked = allowed.includes(chk.value);
      });
    }
    if (g.luckyWheel && Array.isArray(g.luckyWheel.slices)) {
      document.getElementById('wheelSlicesInput').value = g.luckyWheel.slices.map((x) => `${x.label}:${x.weight}`).join('\n');
    }
    if (g.pkArena) {
      document.getElementById('pkNameA').value = g.pkArena.cyanName || 'LIGHT SIDE';
      document.getElementById('pkNameB').value = g.pkArena.pinkName || 'DARK SIDE';
    }
    if (g.bossRaid) {
      document.getElementById('bossNameInp').value = g.bossRaid.bossName || 'OBSIDIAN TITAN';
    }
    const gFrame = document.getElementById('gameOverlayFrame');
    if (gFrame && !gFrame.getAttribute('src')) gFrame.src = overlayUrl();

    // Rules
    renderRules();

    // TTS
    if (b.tts) {
      state.tts.dict = JSON.parse(JSON.stringify(b.tts.dictionary || []));
      document.getElementById('ttsEnableChk').checked = b.tts.enabled !== false;
      setTtsRoute(b.tts.outputTarget || 'browser', true);
      document.getElementById('ttsRateRange').value = b.tts.rate || 1.08;
      document.getElementById('ttsRateLbl').textContent = Number(b.tts.rate || 1.08).toFixed(2) + 'x';
      document.getElementById('ttsCdRange').value = b.tts.userCooldownSec ?? 8;
      document.getElementById('ttsCdLbl').textContent = (b.tts.userCooldownSec ?? 8) + 's';
      document.getElementById('ttsIgnCmd').checked = b.tts.ignoreCommands !== false;
      document.getElementById('ttsIgnHost').checked = b.tts.ignoreStreamer !== false;
      document.getElementById('ttsCollapse').checked = b.tts.collapseRepeats !== false;
      renderTtsDict();
    }

    // Mixer
    if (b.sounds) {
      state.mixer.channels[0].val = b.sounds.masterVol ?? 85;
      state.mixer.channels[1].val = b.sounds.bgmVol ?? 45;
      state.mixer.channels[2].val = b.sounds.ttsVol ?? 90;
      state.mixer.channels[3].val = b.sounds.sfxVol ?? 85;
      state.mixer.channels[4].val = b.sounds.gameVol ?? 75;
      state.mixer.ducking = b.sounds.duckingEnabled !== false;
      state.mixer.depth = b.sounds.duckLevelPct ?? 30;
      document.getElementById('duckChk').checked = state.mixer.ducking;
      document.getElementById('duckSlider').value = state.mixer.depth;
      updateDuckDepth(state.mixer.depth);
      renderPads();
      renderFaders();
    }

    renderPresets();
  }

  /* ── WebSocket ── */
  function connectWS() {
    if (state.ws && state.ws.readyState <= 1) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    state.ws = ws;
    let pingTimer = null;

    ws.onopen = () => {
      document.getElementById('railWsDot').className = 'w-[6px] h-[6px] rounded-full bg-[#30a46c] shrink-0';
      pingTimer = setInterval(() => {
        if (ws.readyState !== 1) return;
        ws._t0 = performance.now();
        ws.send('ping');
      }, 5000);
    };

    ws.onclose = () => {
      document.getElementById('railWsDot').className = 'w-[6px] h-[6px] rounded-full bg-[#e5484d] shrink-0';
      clearInterval(pingTimer);
      setTimeout(connectWS, 2000);
    };

    ws.onmessage = (e) => {
      if (e.data === 'pong') {
        state.wsPingMs = Math.max(1, Math.round(performance.now() - (ws._t0 || performance.now())));
        document.getElementById('railWsTxt').textContent = `WS • ${state.wsPingMs}ms`;
        return;
      }
      let d; try { d = JSON.parse(e.data); } catch { return; }
      handleWS(d);
    };
  }

  function handleWS(d) {
    switch (d.type) {
      case 'snapshot':
        setConnState(d.status, d.isDemo, d.message, d.startedAt, d.username);
        if (d.metrics) updateMetrics(d.metrics);
        if (Array.isArray(d.pulse)) state.pulse = d.pulse;
        if (Array.isArray(d.topGifters)) { state.vips = d.topGifters; renderVip(); }
        if (Array.isArray(d.events)) { state.events = d.events.slice(-40); renderFeed(); }
        break;
      case 'status':
        setConnState(d.status, d.isDemo, d.message, d.startedAt, d.username);
        break;
      case 'metrics':
        if (d.metrics) updateMetrics(d.metrics);
        if (Array.isArray(d.pulse)) state.pulse = d.pulse;
        break;
      case 'top_gifters':
        state.vips = d.topGifters || [];
        renderVip();
        break;
      case 'chat':
        pushFeed(d);
        window.TikLiveAudio.enqueueChatTTS(d.user, d.comment, state.user?.username || '');
        break;
      case 'gift':
        pushFeed(d);
        if (d.gift && d.gift.final !== false) {
          const tot = (d.gift.diamondCount || 0) * (d.gift.repeatCount || 1);
          playPad(tot >= 50 ? 'big' : 'small');
        }
        break;
      case 'follow':
        pushFeed(d);
        playPad('follow');
        break;
      case 'share':
        pushFeed(d);
        break;
      case 'rule_triggered': {
        const el = document.getElementById('strip-' + d.ruleId);
        const cnt = document.getElementById('rc-' + d.ruleId);
        if (cnt && typeof d.triggerCount === 'number') cnt.textContent = d.triggerCount + '×';
        if (el) { el.classList.remove('rule-flashed'); void el.offsetWidth; el.classList.add('rule-flashed'); }
        if (d.actions && d.actions.tts) {
          const spoken = String(d.actions.tts)
            .replace(/\{user\}/g, d.actor?.nickname || 'Khách')
            .replace(/\{gift\}/g, d.giftName || 'quà')
            .replace(/\{count\}/g, String(d.repeatCount || 1))
            .replace(/\{coins\}/g, String(d.diamonds || 0));
          window.TikLiveAudio.enqueueDirectTTS(spoken, d.actor?.nickname || 'Rule');
        }
        break;
      }
    }
  }

  function setConnState(status, isDemo, message, startedAt, username) {
    state.startedAt = startedAt || null;
    if (username && !document.getElementById('topUsername').value) {
      document.getElementById('topUsername').value = '@' + username;
    }
    state.conn = status === 'live' ? (isDemo ? 'DEMO' : 'LIVE') : (status === 'connecting' ? 'SYNC' : 'OFFLINE');

    const dot = document.getElementById('statusDot');
    const lbl = document.getElementById('statusLabel');
    const sub = document.getElementById('overviewSubStatus');
    const cBtn = document.getElementById('btnConnect');
    const dTxt = document.getElementById('demoText');
    const dInd = document.getElementById('demoIndicator');

    if (state.conn === 'LIVE') {
      dot.className = 'w-[6px] h-[6px] rounded-full bg-[#e5484d] dot-blink';
      lbl.textContent = 'ON AIR'; lbl.className = 'mono text-[10.5px] font-semibold tracking-wider text-[#f5f5f7]';
      cBtn.textContent = 'Ngắt'; dTxt.textContent = 'Demo'; dInd.className = 'w-1.5 h-1.5 rounded-full bg-[#8e929b]';
    } else if (state.conn === 'DEMO') {
      dot.className = 'w-[6px] h-[6px] rounded-full bg-[#f5f5f7] dot-blink';
      lbl.textContent = 'DEMO'; lbl.className = 'mono text-[10.5px] font-semibold tracking-wider text-[#f5f5f7]';
      cBtn.textContent = 'Kết nối'; dTxt.textContent = 'Dừng Demo'; dInd.className = 'w-1.5 h-1.5 rounded-full bg-[#f5f5f7]';
    } else {
      dot.className = 'w-[6px] h-[6px] rounded-full bg-[#52555e]';
      lbl.textContent = state.conn; lbl.className = 'mono text-[10.5px] font-semibold tracking-wider text-[#8e929b]';
      cBtn.textContent = 'Kết nối'; dTxt.textContent = 'Demo'; dInd.className = 'w-1.5 h-1.5 rounded-full bg-[#8e929b]';
    }
    sub.textContent = message || 'Chế độ chờ • Bấm Demo để mô phỏng';
  }

  function updateMetrics(m) {
    state.kpi = {
      viewers: m.viewers || 0,
      peak: m.peakViewers || m.viewers || 0,
      diamonds: m.diamonds || 0,
      goal: 5000,
      chatTotal: m.chats || 0,
      likes: m.likes || 0,
      follows: m.follows || 0,
      shares: m.shares || 0
    };
    document.getElementById('kpiViewers').textContent = fmt(state.kpi.viewers);
    document.getElementById('kpiPeak').textContent = 'Peak ' + fmt(state.kpi.peak);
    document.getElementById('kpiDiamonds').textContent = fmt(state.kpi.diamonds);
    document.getElementById('kpiDiamondBar').style.width = Math.min(100, Math.round((state.kpi.diamonds / state.kpi.goal) * 100)) + '%';
    document.getElementById('kpiChatTotal').textContent = fmt(state.kpi.chatTotal);
    document.getElementById('kpiLikes').textContent = fmt(state.kpi.likes) + ' tim';
    document.getElementById('kpiFollows').textContent = '+' + fmt(state.kpi.follows);
    document.getElementById('kpiShares').textContent = fmt(state.kpi.shares) + ' share';
  }

  /* ── Top Command Actions ── */
  window.toggleLiveConnect = async () => {
    if (state.conn === 'LIVE') {
      const res = await api('/api/disconnect', { method: 'POST' });
      if (res.summary && res.summary.startedAt) openSnapshot(res.summary);
      showToast('Đã ngắt kết nối');
    } else {
      const raw = document.getElementById('topUsername').value.trim().replace(/^@/, '');
      if (!raw) return showToast('Nhập @username TikTok đang LIVE');
      try {
        await api('/api/connect', { method: 'POST', body: JSON.stringify({ username: raw }) });
        showToast('Đang kết nối @' + raw);
      } catch (e) { showToast(e.message); }
    }
  };

  window.toggleDemoMode = async () => {
    if (state.conn === 'DEMO') {
      await api('/api/disconnect', { method: 'POST' });
      showToast('Đã dừng Demo Simulator');
    } else {
      await api('/api/demo', { method: 'POST' });
      showToast('Đã bật Giả lập TikTok LIVE');
    }
  };

  window.fireSimEvent = async (kind) => {
    const body = kind === 'rose' ? { kind: 'gift', giftName: 'Hoa Hồng', diamonds: 10, repeat: 5 }
      : kind === 'gift_big' ? { kind: 'gift', giftName: 'Galaxy', diamonds: 300, repeat: 1 }
        : kind === 'chat' ? { kind: 'chat', comment: 'Quẩy lên anh em ơi!' }
          : { kind: 'follow' };
    await api('/api/demo/trigger', { method: 'POST', body: JSON.stringify(body) }).catch((e) => showToast(e.message));
  };

  window.activateScene = async (id) => {
    const res = await api('/api/scenes/' + id + '/activate', { method: 'POST' });
    state.bundle.scenes = res.scenes;
    syncBundleToUI();
    playPad('whoosh');
    showToast('Đã chuyển Cảnh OBS');
  };

  window.triggerPanic = async () => {
    window.TikLiveAudio.panicStop();
    await fetch('/api/panic', { method: 'POST' }).catch(() => { });
    showToast('PANIC: Đã dừng TTS, nhạc & hiệu ứng Overlay');
  };

  /* ── Shell UI Helpers ── */
  window.switchView = (v) => {
    state.view = v;
    document.querySelectorAll('.view-section').forEach((s) => s.classList.add('hidden'));
    document.getElementById('view-' + v).classList.remove('hidden');
    document.querySelectorAll('.rail-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    if (v === 'overview') resizePulseCanvas();
  };

  window.togglePinRail = () => {
    const rail = document.getElementById('leftRail');
    const main = document.getElementById('mainCanvas');
    const pinned = rail.classList.toggle('pinned');
    main.style.paddingLeft = pinned ? '228px' : '78px';
  };

  window.setMasterVol = (v) => {
    state.masterVol = Number(v) / 100;
    document.getElementById('masterVolSlider').style.setProperty('--val', v + '%');
    window.TikLiveAudio.setChannelVol('master', v);
  };

  window.toggleMasterMute = () => {
    state.masterMuted = !state.masterMuted;
    window.TikLiveAudio.setBrowserAudio(!state.masterMuted);
    document.getElementById('volOnSvg').classList.toggle('hidden', state.masterMuted);
    document.getElementById('volOffSvg').classList.toggle('hidden', !state.masterMuted);
  };

  window.openModal = (id) => document.getElementById(id).classList.remove('hidden');
  window.closeModal = (id) => document.getElementById(id).classList.add('hidden');
  window.copyString = (str, msg) => {
    navigator.clipboard.writeText(str).then(() => showToast(msg || 'Đã sao chép')).catch(() => { });
  };
  window.setExportApp = (app) => {
    document.getElementById('expObsBtn').className = app === 'obs' ? 'py-1.5 rounded-md text-[12px] font-medium bg-white/[0.12] text-white' : 'py-1.5 rounded-md text-[12px] text-[#8e929b] hover:text-white';
    document.getElementById('expTtBtn').className = app === 'tiktok' ? 'py-1.5 rounded-md text-[12px] font-medium bg-white/[0.12] text-white' : 'py-1.5 rounded-md text-[12px] text-[#8e929b] hover:text-white';
    document.getElementById('expGuideTxt').innerHTML = app === 'obs'
      ? 'Mở OBS Studio ➔ Sources ➔ <strong>+ Browser</strong> ➔ Dán đường dẫn trên (1080×1920, 60 FPS).'
      : 'Mở TikTok LIVE Studio ➔ <strong>Add Source → Link</strong> ➔ Dán đường dẫn trên (1080×1920).';
  };

  /* ── Overview: Feed, VIP Podium, Pulse Oscilloscope ── */
  window.setFeedFilter = (f) => {
    state.feedFilter = f;
    document.querySelectorAll('.feed-pill').forEach((p) => {
      p.className = p.dataset.filter === f ? 'feed-pill px-2.5 py-1 rounded-md text-[11.5px] font-medium bg-white/[0.12] text-white' : 'feed-pill px-2.5 py-1 rounded-md text-[11.5px] text-[#8e929b] hover:text-white';
    });
    renderFeed();
  };
  window.setFeedPaused = (p) => {
    state.feedPaused = p;
    document.getElementById('feedPauseHint').innerHTML = p
      ? '<span class="w-1.5 h-1.5 rounded-full bg-[#f5f5f7]"></span><span class="text-[#d4d4d8]">Đang đóng băng danh sách</span>'
      : '<span class="w-1.5 h-1.5 rounded-full bg-[#30a46c]"></span>Đang cập nhật • Hover để đóng băng';
    if (!p) renderFeed();
  };

  function pushFeed(ev) {
    state.events.push(ev);
    if (state.events.length > 50) state.events.shift();
    if (!state.feedPaused) renderFeed();
  }

  function renderFeed() {
    const items = state.events.filter((e) => state.feedFilter === 'all' || e.type === state.feedFilter).slice(-25).reverse();
    document.getElementById('eventFeedMount').innerHTML = items.map((e) => {
      const nick = esc(e.user?.nickname || e.user?.uniqueId || 'Khách');
      const badge = e.type === 'gift' ? 'QUÀ' : e.type === 'follow' ? 'FOLLOW' : 'CHAT';
      const edge = e.type === 'gift' ? 'border-l-[#f5f5f7]' : e.type === 'follow' ? 'border-l-[#a1a1aa]' : 'border-l-[#3f3f46]';
      let txt = '';
      if (e.type === 'chat') txt = esc(e.comment);
      if (e.type === 'gift') txt = `tặng ${e.gift?.repeatCount || 1}× ${esc(e.gift?.name)} (+${(e.gift?.diamondCount || 0) * (e.gift?.repeatCount || 1)} xu)`;
      if (e.type === 'follow') txt = 'đã follow kênh';
      if (e.type === 'share') txt = 'đã chia sẻ live';
      const tm = e.ts ? new Date(e.ts).toTimeString().slice(0, 5) : '--:--';
      return `
        <div class="group flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#111115] border border-white/[0.045] border-l-2 ${edge} hover:bg-[#17171e] transition">
          <div class="min-w-0 flex items-center gap-2">
            <span class="mono text-[10px] text-[#52555e] shrink-0">${tm}</span>
            <span class="mono text-[9px] px-1.5 py-0.5 rounded bg-white/[0.05] text-[#8e929b] shrink-0">${badge}</span>
            <span class="font-medium text-[12px] text-[#f5f5f7] shrink-0">${nick}</span>
            <span class="text-[12px] text-[#8e929b] truncate">${txt}</span>
          </div>
          <div class="opacity-0 group-hover:opacity-100 flex items-center gap-1 shrink-0 transition">
            ${e.type === 'chat' ? `<button onclick="pinLive('${nick}','${txt}')" class="px-2 py-0.5 rounded bg-white/[0.1] text-[#f5f5f7] text-[10.5px]">Ghim</button>` : ''}
            ${e.type === 'chat' ? `<button onclick="window.TikLiveAudio.enqueueChatTTS({nickname:'${nick}'},'${txt}','',true)" class="px-2 py-0.5 rounded bg-white/[0.05] text-[#8e929b] text-[10.5px] hover:text-white">TTS</button>` : ''}
          </div>
        </div>`;
    }).join('') || '<div class="text-center py-10 text-[#52555e] text-[12px]">Chưa có sự kiện nào…</div>';
  }

  window.pinLive = async (nickname, comment) => {
    await api('/api/pin', { method: 'POST', body: JSON.stringify({ nickname, comment }) });
    document.getElementById('pinnedLabel').textContent = `${nickname}: ${comment}`;
    showToast(`Đã ghim tin nhắn của ${nickname}`);
  };

  function renderVip() {
    const empty = { user: { nickname: '-' }, diamonds: 0 };
    const order = [state.vips[1] || empty, state.vips[0] || empty, state.vips[2] || empty];
    const heights = ['h-16', 'h-24', 'h-12'];
    const ranks = ['#2', '#1', '#3'];
    const tones = ['from-white/[0.12] to-white/[0.03] border-white/[0.16] text-[#d4d4d8]', 'from-white/[0.24] to-white/[0.06] border-white/[0.35] text-white', 'from-white/[0.08] to-white/[0.02] border-white/[0.11] text-[#8e929b]'];
    document.getElementById('vipPodiumMount').innerHTML = order.map((v, i) => {
      const nm = v.user?.nickname || '-';
      return `
        <div class="flex flex-col items-center">
          <div class="w-9 h-9 rounded-full bg-gradient-to-b ${tones[i]} border flex items-center justify-center mono font-semibold text-[11px] mb-1.5">${esc(nm.slice(0, 2).toUpperCase())}</div>
          <div class="text-[11.5px] font-medium text-[#f5f5f7] truncate max-w-[84px]">${esc(nm)}</div>
          <div class="mono text-[10px] text-[#8e929b] mb-2">${fmt(v.diamonds)}</div>
          <div class="w-full ${heights[i]} rounded-t-lg bg-gradient-to-b ${tones[i]} border-t border-x flex items-start justify-center pt-1.5 mono font-semibold text-[11px]">${ranks[i]}</div>
        </div>`;
    }).join('');

    document.getElementById('vipListMount').innerHTML = state.vips.slice(0, 5).map((v, i) => `
      <div class="flex items-center justify-between px-3 py-2 rounded-lg bg-[#0b0b0e] border border-white/[0.05]">
        <div class="flex items-center gap-2.5"><span class="mono text-[11px] w-5 ${i === 0 ? 'text-white font-semibold' : 'text-[#52555e]'}">#${i + 1}</span><span class="text-[12px] text-[#f5f5f7]">${esc(v.user?.nickname || 'VIP')}</span></div>
        <span class="mono text-[11.5px] text-[#d4d4d8]">${fmt(v.diamonds)} <span class="text-[#52555e]">xu</span></span>
      </div>`).join('') || '<div class="text-center py-4 text-[#52555e] text-[12px]">Chưa có VIP</div>';
  }

  const pulseCanvas = document.getElementById('pulseCanvas');
  const pCtx = pulseCanvas.getContext('2d');
  function resizePulseCanvas() {
    const r = pulseCanvas.parentElement.getBoundingClientRect();
    if (!r.width) return;
    const dpr = window.devicePixelRatio || 1;
    pulseCanvas.width = r.width * dpr; pulseCanvas.height = r.height * dpr;
    pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function drawPulse() {
    if (state.view !== 'overview') return;
    const w = pulseCanvas.clientWidth, h = pulseCanvas.clientHeight;
    if (!w || !h) return;
    pCtx.clearRect(0, 0, w, h);
    pCtx.strokeStyle = 'rgba(255,255,255,0.04)'; pCtx.lineWidth = 1;
    for (let y = 32; y < h; y += 38) { pCtx.beginPath(); pCtx.moveTo(0, y); pCtx.lineTo(w, y); pCtx.stroke(); }

    const pts = state.pulse;
    if (pts.length < 2) {
      pCtx.fillStyle = '#52555e'; pCtx.font = '12px Be Vietnam Pro';
      pCtx.fillText('Đang chờ luồng tương tác 5s/nhịp (bấm Demo để xem sóng)...', 16, h / 2);
      return;
    }
    const maxV = Math.max(10, ...pts.map((p) => Math.max(p.chats * 4, p.likes * 0.5, p.diamonds * 0.25)));
    const plot = (get, stroke, fillTop) => {
      pCtx.beginPath();
      pts.forEach((p, i) => {
        const x = (i / (pts.length - 1)) * (w - 24) + 12;
        const y = h - 16 - Math.min(1, get(p) / maxV) * (h - 38);
        if (i === 0) pCtx.moveTo(x, y); else pCtx.lineTo(x, y);
      });
      pCtx.strokeStyle = stroke; pCtx.lineWidth = 1.7; pCtx.stroke();
      pCtx.lineTo(w - 12, h - 16); pCtx.lineTo(12, h - 16); pCtx.closePath();
      const g = pCtx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, fillTop); g.addColorStop(1, 'rgba(0,0,0,0)');
      pCtx.fillStyle = g; pCtx.fill();
    };
    plot((p) => p.chats * 4 + p.likes * 0.4, 'rgba(161,161,170,0.55)', 'rgba(161,161,170,0.06)');
    plot((p) => p.diamonds * 0.25, 'rgba(245,245,247,0.92)', 'rgba(245,245,247,0.12)');
  }

  /* ── Studio 9:16 Visual Editor ── */
  function renderLayerStack() {
    const sorted = [...state.studio.layers].sort((a, b) => (b.z || 0) - (a.z || 0));
    document.getElementById('layerCountTxt').textContent = sorted.length + ' lớp';
    document.getElementById('layerStackMount').innerHTML = sorted.map((l) => {
      const sel = l.id === state.studio.selectedId;
      return `
        <div onclick="selectLayer('${l.id}')" class="flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg border cursor-pointer transition ${sel ? 'bg-white/[0.09] border-white/30 text-white' : 'bg-[#0b0b0e] border-white/[0.05] text-[#8e929b] hover:border-white/15 hover:text-white'}">
          <span class="text-[11.5px] font-medium truncate ${!l.visible ? 'opacity-35 line-through' : ''}">${esc(l.name)}</span>
          <div class="flex items-center gap-0.5 shrink-0" onclick="event.stopPropagation()">
            <button onclick="shiftLayerZ('${l.id}',1)" class="w-5 h-5 rounded hover:bg-white/10 text-[10px]">↑</button>
            <button onclick="shiftLayerZ('${l.id}',-1)" class="w-5 h-5 rounded hover:bg-white/10 text-[10px]">↓</button>
            <button onclick="toggleLayer('${l.id}','visible')" class="w-5 h-5 rounded hover:bg-white/10 text-[10px]">${l.visible ? '◉' : '○'}</button>
            <button onclick="toggleLayer('${l.id}','locked')" class="w-5 h-5 rounded hover:bg-white/10 text-[10px]">${l.locked ? '⛨' : '⛭'}</button>
            <button onclick="removeLayer('${l.id}')" class="w-5 h-5 rounded hover:bg-white/10 text-[10px] text-[#52555e] hover:text-white">✕</button>
          </div>
        </div>`;
    }).join('');
  }

  function renderStageWidgets() {
    const mount = document.getElementById('stageWidgetsMount');
    mount.innerHTML = '';
    state.studio.layers.forEach((l) => {
      if (!l.visible) return;
      const el = document.createElement('div');
      el.className = `stage-widget ${l.id === state.studio.selectedId ? 'selected' : ''} ${l.locked ? 'locked' : ''}`;
      el.style.left = l.x + '%'; el.style.top = l.y + '%'; el.style.width = l.w + '%';
      el.style.zIndex = l.z || 10; el.style.opacity = ((l.style && l.style.opacity) ?? 92) / 100;
      const r = ((l.style && l.style.radius) || 12) + 'px';
      const surf = 'background:rgba(18,18,24,0.74);backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,0.14);';
      let html = '';
      if (l.type === 'welcome_card') html = `<div style="${surf}border-radius:${r}" class="px-3 py-1.5 text-[10.5px] text-white truncate">${esc(l.content?.template || 'Welcome {user}')}</div>`;
      else if (l.type === 'top_podium') html = `<div style="${surf}border-radius:${r}" class="px-2.5 py-1.5 flex justify-between text-[9.5px] text-[#d4d4d8]"><span>#1 VIP</span><span>#2 VIP</span><span>#3 VIP</span></div>`;
      else if (l.type === 'gift_alert') html = `<div style="${surf}border-radius:${r}" class="p-2.5 text-center"><div class="mono text-[8.5px] text-[#8e929b]">GIFT ALERT</div><div class="text-[10.5px] font-semibold text-white truncate">${esc(l.content?.template || 'Alert Quà')}</div></div>`;
      else if (l.type === 'gift_challenge') html = `<div style="${surf}border-radius:${r}" class="p-2 text-[9.5px] text-white">${esc(l.content?.label || 'Thử thách Quà')}</div>`;
      else if (l.type === 'goal_jar') html = `<div style="${surf}border-radius:${r}" class="p-2 text-center text-[9.5px] text-white">${esc(l.content?.label || 'Mục tiêu')} (${l.content?.target || 5000})</div>`;
      else if (l.type === 'chat_feed') html = `<div style="${surf}border-radius:${r}" class="p-2 text-[9.5px] text-[#d4d4d8]">MinhAnh: Quẩy lên!!</div>`;
      else html = `<div class="h-[88px] w-full bg-gradient-to-t from-white/[0.12] to-transparent border-t border-white/20 flex items-end justify-center pb-2"><span class="mono text-[9px] text-[#d4d4d8] px-2 py-0.5 rounded bg-black/60 border border-white/15">DJ STAGE 60FPS</span></div>`;

      el.innerHTML = html + `<div class="resize-handle"></div>`;
      el.addEventListener('pointerdown', (e) => {
        if (e.target.classList.contains('resize-handle')) startResize(e, l.id);
        else startDrag(e, l.id);
      });
      mount.appendChild(el);
    });
  }

  function startDrag(e, id) {
    selectLayer(id);
    const l = state.studio.layers.find((x) => x.id === id);
    if (!l || l.locked) return;
    e.preventDefault();
    const rect = document.getElementById('phoneCanvas').getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY, ox = l.x, oy = l.y;
    const mv = (ev) => {
      let nx = ox + ((ev.clientX - sx) / rect.width) * 100;
      let ny = oy + ((ev.clientY - sy) / rect.height) * 100;
      if (state.studio.grid) { nx = Math.round(nx / 2) * 2; ny = Math.round(ny / 2) * 2; }
      l.x = Math.max(0, Math.min(100 - l.w, nx));
      l.y = Math.max(0, Math.min(92, ny));
      renderStageWidgets(); syncInspector(); markUnsaved();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  }

  function startResize(e, id) {
    const l = state.studio.layers.find((x) => x.id === id);
    if (!l || l.locked) return;
    e.preventDefault(); e.stopPropagation();
    const rect = document.getElementById('phoneCanvas').getBoundingClientRect();
    const sx = e.clientX, ow = l.w;
    const mv = (ev) => {
      l.w = Math.max(22, Math.min(100 - l.x, Math.round(ow + ((ev.clientX - sx) / rect.width) * 100)));
      renderStageWidgets(); syncInspector(); markUnsaved();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  }

  window.selectLayer = (id) => { state.studio.selectedId = id; renderLayerStack(); renderStageWidgets(); syncInspector(); };
  function syncInspector() {
    const l = state.studio.layers.find((x) => x.id === state.studio.selectedId);
    if (!l) return;
    document.getElementById('inspName').value = l.name || '';
    document.getElementById('inspX').value = Math.round(l.x);
    document.getElementById('inspY').value = Math.round(l.y);
    document.getElementById('inspW').value = Math.round(l.w);
    document.getElementById('inspZ').value = l.z || 10;
    document.getElementById('inspTemplate').value = l.content?.template || l.content?.label || '';
    const rad = l.style?.radius ?? 14;
    const op = l.style?.opacity ?? 92;
    document.getElementById('inspRad').value = rad;
    document.getElementById('inspRadVal').textContent = rad + 'px';
    document.getElementById('inspOp').value = op;
    document.getElementById('inspOpVal').textContent = op + '%';
  }
  window.updateLayerField = (k, v) => { const l = state.studio.layers.find((x) => x.id === state.studio.selectedId); if (l) { l[k] = v; renderLayerStack(); renderStageWidgets(); markUnsaved(); } };
  window.updateLayerTemplate = (v) => {
    const l = state.studio.layers.find((x) => x.id === state.studio.selectedId);
    if (!l) return;
    if (!l.content) l.content = {};
    if (typeof l.content.label === 'string') l.content.label = v;
    else l.content.template = v;
    renderStageWidgets(); markUnsaved();
  };
  window.updateLayerStyle = (k, v) => {
    const l = state.studio.layers.find((x) => x.id === state.studio.selectedId);
    if (!l) return;
    if (!l.style) l.style = {};
    l.style[k] = Number(v);
    if (k === 'radius') document.getElementById('inspRadVal').textContent = v + 'px';
    if (k === 'opacity') document.getElementById('inspOpVal').textContent = v + '%';
    renderStageWidgets(); markUnsaved();
  };
  window.updateLayerEffect = (k, v) => { const l = state.studio.layers.find((x) => x.id === state.studio.selectedId); if (l) { if (!l.effect) l.effect = {}; l.effect[k] = v; markUnsaved(); } };
  window.appendToken = (tok) => { const ta = document.getElementById('inspTemplate'); ta.value = (ta.value + ' ' + tok).trim(); updateLayerTemplate(ta.value); };
  window.shiftLayerZ = (id, d) => { const l = state.studio.layers.find((x) => x.id === id); if (l) { l.z = Math.max(1, (l.z || 10) + d); renderLayerStack(); renderStageWidgets(); markUnsaved(); } };
  window.toggleLayer = (id, prop) => { const l = state.studio.layers.find((x) => x.id === id); if (l) { l[prop] = !l[prop]; renderLayerStack(); renderStageWidgets(); markUnsaved(); } };
  window.removeLayer = (id) => { state.studio.layers = state.studio.layers.filter((x) => x.id !== id); state.studio.selectedId = state.studio.layers[0]?.id || null; renderLayerStack(); renderStageWidgets(); markUnsaved(); };
  window.addStudioWidget = (type) => {
    const id = 'l_' + Date.now().toString(36);
    state.studio.layers.push({ id, type, name: type, x: 8, y: 26, w: 84, h: 14, z: 20, visible: true, locked: false, content: { template: '{user} tặng {gift}', label: 'Mục tiêu', target: 5000 }, style: { radius: 12, opacity: 92 } });
    selectLayer(id); markUnsaved();
  };
  window.setInspTab = (tab) => {
    ['content', 'style', 'fx'].forEach((t) => document.getElementById('insp-' + t).classList.toggle('hidden', t !== tab));
    document.querySelectorAll('.insp-tab').forEach((b) => { b.className = b.dataset.tab === tab ? 'insp-tab py-1.5 rounded-md text-[11.5px] font-medium bg-white/[0.12] text-white' : 'insp-tab py-1.5 rounded-md text-[11.5px] text-[#8e929b] hover:text-white'; });
  };
  window.toggleStageOption = (opt) => {
    state.studio[opt] = !state.studio[opt];
    if (opt === 'grid') document.getElementById('stageGrid').classList.toggle('hidden', !state.studio.grid);
    else document.getElementById('stageSafeZone').classList.toggle('hidden', !state.studio.safe);
  };
  window.setStageBg = (bg, silent) => {
    state.studio.bg = bg;
    const el = document.getElementById('phoneCanvas');
    el.classList.remove('stage-bg-minimal', 'stage-bg-checker', 'stage-bg-chroma');
    el.classList.add(bg === 'chroma' ? 'stage-bg-chroma' : bg === 'transparent' ? 'stage-bg-checker' : 'stage-bg-minimal');
    document.querySelectorAll('.bg-switch').forEach((b) => { b.className = b.dataset.bg === bg ? 'bg-switch px-2 py-1 rounded text-[11px] bg-white/[0.12] text-white font-medium' : 'bg-switch px-2 py-1 rounded text-[11px] text-[#8e929b] hover:text-white'; });
    if (!silent) markUnsaved();
  };
  function markUnsaved() {
    document.getElementById('unsavedDot').classList.remove('hidden');
    if (document.getElementById('autoSyncSwitch').checked) {
      clearTimeout(window._autoSaveTo);
      window._autoSaveTo = setTimeout(() => publishOverlay(), 500);
    }
  }
  window.publishOverlay = async () => {
    const sc = activeScene();
    if (!sc) return;
    const payload = Object.assign({}, sc, {
      layers: state.studio.layers,
      bgMode: state.studio.bg === 'chroma' ? 'club' : state.studio.bg,
      chromaKey: state.studio.bg === 'chroma',
      performanceGuard: state.perfLight
    });
    const res = await api('/api/scenes/' + sc.id, { method: 'PUT', body: JSON.stringify(payload) });
    state.bundle.scenes = res.scenes;
    document.getElementById('unsavedDot').classList.add('hidden');
    playPad('whoosh');
    showToast('Đã xuất bản Cảnh OBS realtime!');
  };
  window.createNewScene = async () => {
    const name = prompt('Tên Cảnh mới:', 'Cảnh Mới');
    if (!name) return;
    const res = await api('/api/scenes', { method: 'POST', body: JSON.stringify({ name }) });
    state.bundle.scenes = res.scenes;
    syncBundleToUI();
  };

  /* ── 7 Games Director ── */
  function updateGameTabsUI(g) {
    const titles = {
      dance_floor: 'Sàn Bar DJ 3D (Bản gốc)', lucky_wheel: 'Vòng Quay Quà', pk_arena: 'Đấu Trường PK',
      diamond_rain: 'Mưa Tinh Thể', live_racer: 'Đua Xe Khán Giả', boss_raid: 'Đánh Boss Kho Báu', lucky_dice: 'Tung Xúc Xắc May Mắn'
    };
    document.getElementById('directorTitle').textContent = titles[g] || g;
    document.querySelectorAll('.game-tab').forEach((b) => {
      b.className = b.dataset.game === g ? 'game-tab px-2.5 py-1.5 rounded-md text-[11.5px] font-medium bg-white/[0.12] text-white' : 'game-tab px-2.5 py-1.5 rounded-md text-[11.5px] text-[#8e929b] hover:text-white';
    });
    document.querySelectorAll('.dir-pane').forEach((p) => p.classList.add('hidden'));
    const pane = document.getElementById('dir-' + g);
    if (pane) pane.classList.remove('hidden');
  }

  window.switchGame = async (g) => {
    state.bundle.games.activeGame = g;
    updateGameTabsUI(g);
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: state.bundle.games }) });
    state.bundle = res.bundle;
    showToast('Đã bật game: ' + document.getElementById('directorTitle').textContent);
  };
  window.sendGameAction = async (action) => {
    await api('/api/games/action', { method: 'POST', body: JSON.stringify({ action }) });
    playPad('small');
  };
  window.saveGameField = async (sec, key, val) => {
    if (!state.bundle.games[sec]) state.bundle.games[sec] = {};
    state.bundle.games[sec][key] = val;
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: state.bundle.games }) });
    state.bundle = res.bundle;
  };
  window.saveMediaStage = async () => {
    if (!state.bundle.games.danceFloor) state.bundle.games.danceFloor = {};
    state.bundle.games.danceFloor.mediaType = document.getElementById('djMediaType').value;
    state.bundle.games.danceFloor.mediaUrl = document.getElementById('djMediaUrl').value.trim();
    state.bundle.games.danceFloor.mediaMuted = document.getElementById('djMediaMuted').checked;
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: state.bundle.games }) });
    state.bundle = res.bundle;
    showToast('Đã phát lên Màn Hình Lớn sân khấu!');
  };

  window.saveDanceFloorSettings = async () => {
    if (!state.bundle.games.danceFloor) state.bundle.games.danceFloor = {};
    const df = state.bundle.games.danceFloor;
    if (document.getElementById('djCameraPreset')) df.cameraPreset = document.getElementById('djCameraPreset').value;
    if (document.getElementById('djCrowdFilter')) df.crowdFilter = document.getElementById('djCrowdFilter').value;
    const checkedChars = Array.from(document.querySelectorAll('.char-filter-chk')).filter(c => c.checked).map(c => c.value);
    if (!checkedChars.length) {
      showToast('Phải chọn ít nhất 1 nhân vật cho sàn nhảy!', 'error');
      const first = document.querySelector('.char-filter-chk');
      if (first) { first.checked = true; checkedChars.push(first.value); }
    }
    df.allowedChars = checkedChars;
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: state.bundle.games }) });
    state.bundle = res.bundle;
    showToast('Đã cập nhật Sàn Nhảy 3D & Lọc Nhân Vật!');
  };
  window.saveWheelCfg = async () => {
    const cols = ['#27272a', '#3f3f46', '#18181b', '#52525b', '#111115'];
    state.bundle.games.luckyWheel.slices = document.getElementById('wheelSlicesInput').value.split('\n').map((x) => x.trim()).filter(Boolean).map((l, i) => {
      const [label, w] = l.split(':');
      return { label: (label || 'Quà').trim(), weight: Math.max(1, Number(w) || 20), shade: cols[i % cols.length] };
    });
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: state.bundle.games }) });
    state.bundle = res.bundle;
    showToast('Đã lưu cấu hình Vòng Quay');
  };
  window.savePkNames = async () => {
    state.bundle.games.pkArena.cyanName = document.getElementById('pkNameA').value.trim() || 'LIGHT SIDE';
    state.bundle.games.pkArena.pinkName = document.getElementById('pkNameB').value.trim() || 'DARK SIDE';
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: state.bundle.games }) });
    state.bundle = res.bundle;
    showToast('Đã lưu tên 2 phe PK');
  };
  window.saveBossName = async () => {
    if (!state.bundle.games.bossRaid) state.bundle.games.bossRaid = { maxHp: 5000, hp: 5000 };
    state.bundle.games.bossRaid.bossName = document.getElementById('bossNameInp').value.trim() || 'OBSIDIAN TITAN';
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: state.bundle.games }) });
    state.bundle = res.bundle;
    showToast('Đã cập nhật tên Boss');
  };

  /* ── Rules ── */
  function renderRules() {
    document.getElementById('rulesRackMount').innerHTML = (state.bundle.rules || []).map((r) => `
      <div id="strip-${r.id}" class="obs-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition">
        <div class="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div class="obs-well px-3 py-1.5 min-w-[140px]"><div class="mono text-[9px] uppercase text-[#52555e]">KHI</div><div class="text-[12px] font-medium text-white">${esc(r.name)} (${esc(r.triggerType)})</div></div>
          <span class="mono text-[#52555e]">→</span>
          <div class="obs-well px-3 py-1.5 min-w-[130px]"><div class="mono text-[9px] uppercase text-[#52555e]">ĐIỀU KIỆN</div><div class="text-[11.5px] text-[#8e929b]">CD ${r.cooldownSec}s • ${esc(r.queueMode)}</div></div>
          <span class="mono text-[#52555e]">→</span>
          <div class="obs-well px-3 py-1.5 flex-1 min-w-[160px]"><div class="mono text-[9px] uppercase text-[#52555e] mb-1">THÌ</div><div class="flex flex-wrap gap-1">
            ${r.actions?.alert ? '<span class="px-2 py-0.5 rounded bg-white/[0.06] text-[10.5px]">Alert</span>' : ''}
            ${r.actions?.sound ? `<span class="px-2 py-0.5 rounded bg-white/[0.06] text-[10.5px]">${esc(r.actions.sound)}</span>` : ''}
            ${r.actions?.tts ? '<span class="px-2 py-0.5 rounded bg-white/[0.06] text-[10.5px]">TTS</span>' : ''}
            ${r.actions?.fireworks ? '<span class="px-2 py-0.5 rounded bg-white/[0.06] text-[10.5px]">Pháo hoa</span>' : ''}
          </div></div>
        </div>
        <div class="flex items-center gap-2.5 shrink-0">
          <span id="rc-${r.id}" class="mono text-[11px] px-2 py-0.5 rounded bg-[#0b0b0e] border border-white/[0.07] text-[#d4d4d8]">${r.triggerCount}×</span>
          <button onclick="testRule(${r.id})" class="btn !h-7 !text-[11px]">Chạy thử</button>
          <label class="obs-switch"><input type="checkbox" ${r.enabled ? 'checked' : ''} onchange="toggleRule(${r.id})" /><span class="obs-switch-track"></span></label>
          <button onclick="delRule(${r.id})" class="btn btn-ghost !w-7 !h-7 !p-0">✕</button>
        </div>
      </div>`).join('');
  }
  window.createRule = async () => {
    const trig = document.getElementById('rTrig').value;
    const cond = document.getElementById('rCond').value.trim();
    const res = await api('/api/rules', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('rName').value.trim() || 'Luật mới',
        triggerType: trig,
        minDiamonds: trig === 'gift_min' ? (Number(cond) || 100) : 0,
        keyword: trig === 'keyword' ? cond : '',
        cooldownSec: 3,
        queueMode: document.getElementById('rMode').value,
        actions: {
          alert: document.getElementById('raAlert').checked,
          sound: document.getElementById('raSound').checked ? 'gift_big' : '',
          tts: document.getElementById('raTts').checked ? 'Cảm ơn {user}!' : '',
          fireworks: document.getElementById('raFx').checked
        },
        enabled: true
      })
    });
    state.bundle.rules = res.rules; renderRules(); showToast('Đã thêm luật mới!');
  };
  window.testRule = async (id) => { await api('/api/rules/' + id + '/test', { method: 'POST' }); playPad('big'); };
  window.toggleRule = async (id) => {
    const r = state.bundle.rules.find((x) => x.id === id);
    if (!r) return;
    const res = await api('/api/rules', { method: 'POST', body: JSON.stringify(Object.assign({}, r, { enabled: !r.enabled })) });
    state.bundle.rules = res.rules; renderRules();
  };
  window.delRule = async (id) => {
    const res = await api('/api/rules/' + id, { method: 'DELETE' });
    state.bundle.rules = res.rules; renderRules();
  };

  /* ── TTS & Mixer ── */
  window.setTtsRoute = (r, silent) => {
    state.tts.route = r;
    document.getElementById('ttsRouteB').className = r === 'browser' ? 'py-1.5 rounded-md text-[12px] font-medium bg-white/[0.12] text-white' : 'py-1.5 rounded-md text-[12px] text-[#8e929b] hover:text-white';
    document.getElementById('ttsRouteO').className = r === 'overlay' ? 'py-1.5 rounded-md text-[12px] font-medium bg-white/[0.12] text-white' : 'py-1.5 rounded-md text-[12px] text-[#8e929b] hover:text-white';
    if (!silent) showToast('Đầu ra TTS: ' + r);
  };
  window.speakTestInput = () => window.TikLiveAudio.enqueueDirectTTS(document.getElementById('ttsTestInput').value, 'Thử nghiệm');
  window.skipTts = () => window.TikLiveAudio.skipTts();
  window.clearTts = () => window.TikLiveAudio.clearTtsQueue();
  window.TikLiveAudio.onTtsChange = (st) => {
    const sEl = document.getElementById('ttsSpeakingText');
    const qEl = document.getElementById('ttsQueueMount');
    if (sEl) sEl.textContent = st.speaking ? `${st.speaking.user}: "${st.speaking.text}"` : 'Đang chờ tín hiệu...';
    if (qEl) qEl.innerHTML = st.queue.map((q, i) => `<div class="px-2.5 py-1.5 rounded bg-[#111115] text-[#d4d4d8] truncate">#${i + 1} ${esc(q.text)}</div>`).join('') || '<div class="text-center py-2.5 text-[#52555e]">Hàng đợi trống</div>';
  };
  function renderTtsDict() {
    document.getElementById('ttsDictMount').innerHTML = state.tts.dict.map((d, i) => `
      <div class="flex items-center gap-2">
        <input value="${esc(d.from)}" oninput="state.tts.dict[${i}].from=this.value" class="obs-input mono flex-1 !py-1" />
        <span class="mono text-[#52555e]">→</span>
        <input value="${esc(d.to)}" oninput="state.tts.dict[${i}].to=this.value" class="obs-input flex-1 !py-1" />
        <button onclick="state.tts.dict.splice(${i},1); renderTtsDict();" class="btn btn-ghost !w-7 !h-7 !p-0">✕</button>
      </div>`).join('');
  }
  window.renderTtsDict = renderTtsDict;
  window.addDictEntry = () => { state.tts.dict.push({ from: '', to: '' }); renderTtsDict(); };
  window.loadVnSlangPack = () => {
    state.tts.dict = [{ from: 'ko', to: 'không' }, { from: 'dc', to: 'được' }, { from: 'tym', to: 'tim' }, { from: 'ib', to: 'nhắn tin' }, { from: 'vl', to: 'vãi luôn' }];
    renderTtsDict(); showToast('Đã nạp bộ viết tắt tiếng Việt');
  };
  window.saveTtsConfig = async () => {
    const tts = {
      enabled: document.getElementById('ttsEnableChk').checked,
      outputTarget: state.tts.route,
      voiceLang: 'vi-VN',
      rate: Number(document.getElementById('ttsRateRange').value),
      pitch: 1.0,
      volume: state.mixer.channels[2].val,
      maxChars: 160,
      userCooldownSec: Number(document.getElementById('ttsCdRange').value),
      ignoreCommands: document.getElementById('ttsIgnCmd').checked,
      ignoreStreamer: document.getElementById('ttsIgnHost').checked,
      collapseRepeats: document.getElementById('ttsCollapse').checked,
      template: '{user} nói: {text}',
      dictionary: state.tts.dict.filter((d) => d.from.trim())
    };
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ tts }) });
    state.bundle = res.bundle; window.TikLiveAudio.applyConfig(null, tts);
    showToast('Đã lưu cấu hình Web TTS Studio');
  };

  window.playPad = (id) => {
    const p = PADS.find((x) => x.id === id);
    if (!p) return;
    const btn = document.querySelector(`[data-pad="${id}"]`);
    if (btn) { btn.classList.add('triggered'); setTimeout(() => btn.classList.remove('triggered'), 200); }
    window.TikLiveAudio.playSound(p.preset, '', 'sfx', 90);
  };
  function renderPads() {
    document.getElementById('padGridMount').innerHTML = PADS.map((p) => `
      <button class="hw-pad" data-pad="${p.id}" onclick="playPad('${p.id}')">
        <div class="flex items-center justify-between mb-2"><span class="w-1.5 h-1.5 rounded-full bg-white/50"></span><kbd class="mono text-[9.5px] px-1.5 py-0.5 rounded bg-[#0b0b0e] border border-white/[0.08] text-[#8e929b]">${p.key}</kbd></div>
        <div class="font-medium text-[12.5px] text-[#f5f5f7]">${p.name}</div><div class="mono text-[10px] text-[#52555e] mt-0.5">${p.sub}</div>
      </button>`).join('');
  }
  function renderFaders() {
    document.getElementById('fadersMount').innerHTML = state.mixer.channels.map((ch, i) => `
      <div class="obs-well py-3.5 px-2 flex flex-col items-center gap-3">
        <span id="db-${ch.id}" class="mono text-[10px] text-[#d4d4d8]">${ch.val === 0 ? '-∞' : Math.round((ch.val - 80) * 0.45)} dB</span>
        <div class="flex items-center gap-2.5">
          <div class="fader-well" onpointerdown="dragFader(event,${i})">
            <div class="fader-bar" id="fBar-${ch.id}" style="height:${ch.val}%"></div>
            <div class="fader-knob" id="fKnob-${ch.id}" style="bottom:${ch.val}%"></div>
            ${ch.id === 'bgm' ? `<div class="fader-ghost" id="bgmGhost" style="bottom:${state.mixer.depth}%"></div>` : ''}
          </div>
          <div class="vu-stack" id="vu-${ch.id}">${Array.from({ length: 14 }).map(() => '<span class="vu-cell"></span>').join('')}</div>
        </div>
        <div class="flex gap-1.5">
          <button onclick="toggleCh(${i},'mute')" class="w-6 h-6 rounded mono text-[10px] font-semibold border ${ch.mute ? 'bg-white text-[#09090b] border-white' : 'bg-[#111115] border-white/[0.1] text-[#8e929b]'}">M</button>
          <button onclick="toggleCh(${i},'solo')" class="w-6 h-6 rounded mono text-[10px] font-semibold border ${ch.solo ? 'bg-[#d4d4d8] text-[#09090b] border-white' : 'bg-[#111115] border-white/[0.1] text-[#8e929b]'}">S</button>
        </div>
        <span class="mono text-[9.5px] tracking-wider text-[#8e929b]">${ch.label}</span>
      </div>`).join('');
  }
  window.dragFader = (e, idx) => {
    e.preventDefault();
    const well = e.currentTarget;
    const upd = (cy) => {
      const r = well.getBoundingClientRect();
      const pct = Math.max(0, Math.min(100, Math.round(((r.bottom - cy) / r.height) * 100)));
      const ch = state.mixer.channels[idx]; ch.val = pct;
      document.getElementById('fBar-' + ch.id).style.height = pct + '%';
      document.getElementById('fKnob-' + ch.id).style.bottom = pct + '%';
      document.getElementById('db-' + ch.id).textContent = pct === 0 ? '-∞' : Math.round((pct - 80) * 0.45) + ' dB';
      const bus = ch.id === 'alerts' ? 'sfx' : ch.id === 'sfx' ? 'game' : ch.id;
      window.TikLiveAudio.setChannelVol(bus, pct);
    };
    upd(e.clientY);
    const mv = (ev) => upd(ev.clientY);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  window.toggleCh = (i, k) => {
    const ch = state.mixer.channels[i]; ch[k] = !ch[k];
    const bus = ch.id === 'alerts' ? 'sfx' : ch.id === 'sfx' ? 'game' : ch.id;
    if (k === 'mute') window.TikLiveAudio.toggleMute(bus); else window.TikLiveAudio.toggleSolo(bus);
    renderFaders();
  };
  window.updateDuckDepth = (val) => {
    state.mixer.depth = Number(val);
    document.getElementById('duckSlider').style.setProperty('--val', ((val - 10) / 60 * 100) + '%');
    document.getElementById('duckLbl').textContent = val + '%';
    document.getElementById('duckSliderTxt').textContent = val + '%';
  };
  window.previewDucking = () => { playPad('follow'); window.TikLiveAudio.triggerDuck(1800); showToast(`Auto-Ducking hạ Nhạc nền xuống ${state.mixer.depth}%`); };
  window.saveMixerConfig = async () => {
    const sounds = Object.assign({}, state.bundle.sounds, {
      masterVol: state.mixer.channels[0].val, bgmVol: state.mixer.channels[1].val,
      ttsVol: state.mixer.channels[2].val, sfxVol: state.mixer.channels[3].val,
      gameVol: state.mixer.channels[4].val, duckingEnabled: state.mixer.ducking, duckLevelPct: state.mixer.depth
    });
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ sounds }) });
    state.bundle = res.bundle; showToast('Đã lưu cấu hình Mixer');
  };

  /* ── Presets, Vault & Snapshot ── */
  function renderPresets() {
    const PRESETS = [
      { id: 'dj', code: 'SCENE 01', title: 'Sàn DJ Tối Giản', desc: 'Sàn DJ 60FPS, Top 3 VIP, Alert kính khói & khung Chat gọn', bg: 'club' },
      { id: 'talk', code: 'SCENE 02', title: 'Talkshow / Bán Hàng', desc: 'Welcome Card, Hũ Kim Cương, Chat góc dưới trong suốt cho OBS', bg: 'transparent' },
      { id: 'pk', code: 'SCENE 03', title: 'Đấu Trường PK / Quay', desc: 'Tập trung sân khấu Minigame giữa màn hình kèm Alert nổi bật', bg: 'club' },
      { id: 'game', code: 'SCENE 04', title: 'Gaming Gọn Góc', desc: 'Alert mỏng trên đỉnh & thanh thử thách không che nội dung chính', bg: 'transparent' }
    ];
    document.getElementById('presetsMount').innerHTML = PRESETS.map((p) => `
      <div class="obs-panel p-4 flex flex-col justify-between gap-4 hover:border-white/20 transition">
        <div>
          <div class="obs-well h-[150px] mb-3.5 flex items-center justify-center relative">
            <span class="absolute top-2.5 left-2.5 mono text-[9px] text-[#52555e] border border-white/[0.08] px-1.5 py-0.5 rounded">${p.code}</span>
            <div class="w-[74px] h-[130px] rounded-xl border border-white/[0.16] bg-[#0e0e13] p-1.5 flex flex-col justify-between">
              <div class="h-2.5 rounded-sm bg-white/[0.14] w-full"></div>
              <div class="h-8 rounded border border-white/20 bg-white/[0.07]"></div>
              <div class="h-4 rounded bg-white/[0.09]"></div>
            </div>
          </div>
          <h3 class="font-semibold text-[13.5px] text-[#f5f5f7]">${p.title}</h3>
          <p class="text-[11.5px] text-[#8e929b] mt-1">${p.desc}</p>
        </div>
        <div class="flex gap-2">
          <button onclick="applyPreset('${p.title}','${p.bg}',true)" class="btn btn-silver flex-1 !text-[11px]">Tạo Cảnh mới</button>
          <button onclick="applyPreset('${p.title}','${p.bg}',false)" class="btn !text-[11px]">Ghi đè</button>
        </div>
      </div>`).join('');
  }
  window.applyPreset = async (name, bgMode, isNew) => {
    const sc = activeScene();
    if (isNew || !sc) {
      const res = await api('/api/scenes', { method: 'POST', body: JSON.stringify({ name, bgMode }) });
      state.bundle.scenes = res.scenes;
    } else {
      const res = await api('/api/scenes/' + sc.id, { method: 'PUT', body: JSON.stringify(Object.assign({}, sc, { name, bgMode })) });
      state.bundle.scenes = res.scenes;
    }
    syncBundleToUI(); switchView('studio'); showToast('Đã áp dụng Preset: ' + name);
  };
  window.openJsonExportModal = () => {
    document.getElementById('jsonPreviewArea').value = JSON.stringify(activeScene(), null, 2);
    openModal('jsonModal');
  };

  function updateVaultHealthUI(health, hasSid) {
    const dot = document.getElementById('railSessionDot');
    const txt = document.getElementById('railSessionTxt');
    const chip = document.getElementById('vaultStatusChip');
    const map = { healthy: ['bg-[#30a46c]', 'Tín hiệu sống'], saved: ['bg-[#d4d4d8]', 'Đã lưu AES-256'], expired: ['bg-[#e5484d]', 'Hết hạn'], blocked: ['bg-[#e5484d]', 'Bị chặn'], unknown: ['bg-[#52555e]', hasSid ? 'Đã lưu' : 'Chưa gắn'] };
    const [cls, label] = map[health] || map.unknown;
    if (dot) dot.className = `w-[6px] h-[6px] rounded-full ${cls} shrink-0`;
    if (txt) txt.textContent = 'Session • ' + label;
    if (chip) chip.innerHTML = `<span class="w-[6px] h-[6px] rounded-full ${cls}"></span>${label}`;
  }
  window.saveVault = async () => {
    const body = { defaultTiktokUsername: document.getElementById('vaultUser').value.trim().replace(/^@/, ''), sessionId: document.getElementById('vaultSession').value.trim() || undefined };
    const res = await api('/api/vault', { method: 'PUT', body: JSON.stringify(body) });
    state.bundle.vault = res.vault; document.getElementById('vaultSession').value = '';
    updateVaultHealthUI(res.vault.sessionHealth, res.vault.hasSessionId);
    showToast('Đã mã hoá AES-256-GCM & lưu Vault');
  };
  window.checkSessionSignal = async () => {
    const res = await api('/api/vault/check', { method: 'POST' });
    updateVaultHealthUI(res.health, true);
    showToast('Trạng thái SessionID: ' + res.health);
  };
  window.togglePerfMode = (on) => {
    state.perfLight = on;
    document.getElementById('railFpsLabel').textContent = on ? 'iGPU • 60FPS' : 'Canvas • 60FPS';
    publishOverlay();
  };

  window.openSnapshot = (sum) => {
    const m = sum?.metrics || state.kpi;
    document.getElementById('snapUser').textContent = document.getElementById('topUsername').value || '@studio';
    document.getElementById('snapTime').textContent = document.getElementById('liveTimer').textContent;
    document.getElementById('snapPeak').textContent = fmt(m.peakViewers || m.peak || 0);
    document.getElementById('snapDia').textContent = fmt(m.diamonds || 0);
    document.getElementById('snapFol').textContent = '+' + fmt(m.follows || 0);
    document.getElementById('snapVips').textContent = state.vips.slice(0, 3).map((v) => v.user?.nickname || 'VIP').join(' • ') || '-';
    openModal('snapshotModal');
  };
  window.downloadSnapshotPng = () => {
    const c = document.createElement('canvas'); c.width = 880; c.height = 460;
    const x = c.getContext('2d');
    x.fillStyle = '#070709'; x.fillRect(0, 0, 880, 460);
    x.strokeStyle = 'rgba(255,255,255,0.16)'; x.lineWidth = 2; x.strokeRect(20, 20, 840, 420);
    x.fillStyle = '#8e929b'; x.font = '600 13px monospace'; x.fillText('TIKLIVE STUDIO • SESSION SUMMARY', 50, 68);
    x.fillStyle = '#f5f5f7'; x.font = '600 32px sans-serif'; x.fillText(document.getElementById('snapUser').textContent, 50, 118);
    [['PEAK MẮT XEM', document.getElementById('snapPeak').textContent], ['KIM CƯƠNG', document.getElementById('snapDia').textContent], ['FOLLOW MỚI', document.getElementById('snapFol').textContent]].forEach((s, i) => {
      const px = 50 + i * 265;
      x.fillStyle = '#111115'; x.fillRect(px, 195, 240, 120);
      x.fillStyle = '#8e929b'; x.font = '600 12px monospace'; x.fillText(s[0], px + 20, 232);
      x.fillStyle = '#f5f5f7'; x.font = '600 30px monospace'; x.fillText(s[1], px + 20, 284);
    });
    const a = document.createElement('a'); a.download = 'tiklive-snapshot.png'; a.href = c.toDataURL('image/png'); a.click();
  };

  /* ── Command Palette & Loops ── */
  const COMMANDS = [
    { label: 'Bật / Tắt Demo Simulator', run: () => window.toggleDemoMode() },
    { label: 'Kích hoạt PANIC (Dừng khẩn cấp)', run: () => window.triggerPanic() },
    { label: 'Bắn thử Quà lớn', run: () => window.fireSimEvent('gift_big') },
    { label: 'Mở Studio Lớp Phủ 9:16', run: () => window.switchView('studio') },
    { label: 'Mở Sân khấu & 7 Games 9:16', run: () => window.switchView('games') },
    { label: 'Mở Audio Mixer & Sound Pad', run: () => window.switchView('mixer') },
    { label: 'Xuất Link Overlay OBS', run: () => window.openModal('exportModal') }
  ];
  window.openCmdPalette = () => { openModal('cmdModal'); document.getElementById('cmdInput').value = ''; renderCmdItems(''); setTimeout(() => document.getElementById('cmdInput').focus(), 30); };
  window.renderCmdItems = (q) => {
    const hits = COMMANDS.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
    document.getElementById('cmdItemsMount').innerHTML = hits.map((c) => `<button onclick="window._runCmd(${COMMANDS.indexOf(c)})" class="w-full text-left px-3 py-2 rounded-lg text-[12.5px] text-[#d4d4d8] hover:bg-white/[0.08] hover:text-white flex justify-between"><span>${esc(c.label)}</span><span class="mono text-[10px] text-[#52555e]">↵</span></button>`).join('');
  };
  window._runCmd = (idx) => { closeModal('cmdModal'); COMMANDS[idx].run(); };

  function startClockLoop() {
    setInterval(() => {
      const el = document.getElementById('liveTimer');
      if (!el) return;
      if (state.conn !== 'OFFLINE' && state.startedAt) {
        const s = Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000));
        el.textContent = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      } else el.textContent = '00:00:00';
    }, 1000);
  }

  function animLoop(t) {
    drawPulse();
    const live = state.conn !== 'OFFLINE';
    document.querySelectorAll('#microVu span').forEach((bar, i) => {
      bar.style.height = (state.masterMuted ? 2 : Math.max(2, Math.round((live ? 5 : 2) + Math.abs(Math.sin(t * 0.011 + i)) * (live ? 8 : 3) * state.masterVol))) + 'px';
    });
    if (state.view === 'mixer') {
      state.mixer.channels.forEach((ch, idx) => {
        const lvl = ch.mute ? 0 : (live ? 0.35 + Math.abs(Math.sin(t * 0.008 + idx)) * 0.4 : 0.08 + Math.abs(Math.sin(t * 0.004 + idx)) * 0.08) * (ch.val / 100);
        const lit = Math.round(lvl * 14);
        const col = document.getElementById('vu-' + ch.id);
        if (col) Array.from(col.children).forEach((seg, s) => { seg.className = 'vu-cell' + (s < lit ? (s >= 12 ? ' lit-peak' : s >= 7 ? ' lit-mid' : ' lit-low') : ''); });
      });
    }
    requestAnimationFrame(animLoop);
  }

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); window.openCmdPalette(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); window.publishOverlay(); }
    else if (e.key === 'Escape') ['exportModal', 'jsonModal', 'snapshotModal', 'cmdModal'].forEach(closeModal);
    else if (e.altKey && e.key >= '1' && e.key <= '8') { e.preventDefault(); window.playPad(PADS[Number(e.key) - 1].id); }
    else if (/^F[1-6]$/.test(e.key) && state.bundle?.scenes) {
      const sc = state.bundle.scenes.find((x) => x.hotkey === e.key);
      if (sc) { e.preventDefault(); window.activateScene(sc.id); }
    }
  });
  window.addEventListener('resize', resizePulseCanvas);

  /* ── Boot Auth Check ── */
  fetch('/api/auth/me')
    .then((r) => r.json())
    .then((d) => { if (d && d.authenticated && d.user && d.bundle) bootConsole(d.user, d.bundle); })
    .catch(() => { });
})();
