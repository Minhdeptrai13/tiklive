/* TikLive Studio Pro — Master Broadcast Console Controller */
(() => {
  const $ = (id) => document.getElementById(id);

  const app = {
    user: null,
    bundle: null,
    ws: null,
    wsPingMs: 0,
    liveStatus: 'idle',
    isDemo: false,
    startedAt: null,
    metrics: { viewers: 0, peakViewers: 0, chats: 0, gifts: 0, diamonds: 0, likes: 0, follows: 0, shares: 0 },
    pulse: [],
    feedEvents: [],
    feedFilter: 'all',
    feedPaused: false,
    topGifters: [],
    activeView: 'overview',
    editor: null,
    authMode: 'login',
    fps: 60
  };

  /* ── Formatting & Utilities ── */
  const fmt = (n) => {
    n = Number(n) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '') + 'K';
    return String(n);
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const av = (u) => (u && /^https?:\/\//.test(u) ? u : '/logo.svg');

  let toastTimer;
  function toast(msg, tone = 'info') {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show tone-' + tone;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  async function api(url, opts = {}) {
    const r = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(j.error || 'Lỗi kết nối máy chủ');
    return j;
  }

  /* ── Auth Flow ── */
  function setAuthMode(mode) {
    app.authMode = mode;
    $('tabLogin').classList.toggle('active', mode === 'login');
    $('tabRegister').classList.toggle('active', mode === 'register');
    $('fieldDisplay').classList.toggle('hidden', mode === 'login');
    $('authHeading').textContent = mode === 'login' ? 'Mở bàn trộn Broadcast' : 'Khởi tạo Studio riêng';
    $('btnAuthGo').textContent = mode === 'login' ? 'Đăng nhập Console' : 'Tạo tài khoản & Vào Console';
    $('authErr').classList.add('hidden');
  }

  $('tabLogin').addEventListener('click', () => setAuthMode('login'));
  $('tabRegister').addEventListener('click', () => setAuthMode('register'));
  $('btnEyePass').addEventListener('click', () => {
    const p = $('authPass');
    p.type = p.type === 'password' ? 'text' : 'password';
  });

  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('authErr').classList.add('hidden');
    $('btnAuthGo').disabled = true;
    try {
      const endpoint = app.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body = {
        username: $('authUser').value.trim(),
        displayName: $('authDisplay').value.trim(),
        password: $('authPass').value
      };
      const res = await api(endpoint, { method: 'POST', body: JSON.stringify(body) });
      bootConsole(res.user, res.bundle);
    } catch (err) {
      $('authErr').textContent = err.message;
      $('authErr').classList.remove('hidden');
    } finally {
      $('btnAuthGo').disabled = false;
    }
  });

  $('btnLogout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    location.reload();
  });

  /* ── Boot Master Console ── */
  function bootConsole(user, bundle) {
    app.user = user;
    app.bundle = bundle;
    $('authScreen').classList.add('hidden');
    $('consoleShell').classList.remove('hidden');

    $('dockUserNick').textContent = user.displayName || user.username;
    $('dockUserHandle').textContent = '@' + user.username;

    if (bundle.vault && bundle.vault.defaultTiktokUsername) {
      $('cmdUsername').value = '@' + bundle.vault.defaultTiktokUsername;
    }

    initEditor();
    syncBundleToUI();
    connectWS();
    startClockAndFps();

    if (new URLSearchParams(location.search).get('popout') === '1') {
      document.body.classList.add('popout-mode');
    }
  }

  function activeScene() {
    if (!app.bundle || !app.bundle.scenes.length) return null;
    return app.bundle.scenes.find((s) => s.isActive) || app.bundle.scenes[0];
  }

  function overlayUrl() {
    const key = app.user ? app.user.overlayKey : '';
    return location.origin + '/overlay' + (key ? '?key=' + encodeURIComponent(key) : '');
  }

  function syncBundleToUI() {
    const b = app.bundle;
    if (!b) return;
    window.TikLiveAudio.applyConfig(b.sounds, b.tts);

    // Quick Scene Switcher in Top Command Deck
    const sw = $('quickSceneBar');
    sw.innerHTML = b.scenes.slice(0, 6).map((s, idx) => `
      <button type="button" class="scene-key ${s.isActive ? 'active' : ''}" data-sid="${s.id}" title="${esc(s.name)}">
        <span class="hk">${esc(s.hotkey || ('F' + (idx + 1)))}</span>
        <span class="sn">${esc(s.name)}</span>
      </button>
    `).join('');
    sw.querySelectorAll('.scene-key').forEach((btn) => {
      btn.addEventListener('click', () => activateScene(Number(btn.dataset.sid)));
    });

    const act = activeScene();
    if (act && app.editor) app.editor.setScene(act);

    // Update Vault UI
    if (b.vault) {
      $('vaultDefaultUser').value = b.vault.defaultTiktokUsername || '';
      updateHealthUI(b.vault.sessionHealth, b.vault.hasSessionId);
    }

    // Export URL
    $('exportUrlBox').textContent = overlayUrl();
    $('exportOpenBtn').href = overlayUrl();

    renderRulesList();
    renderTtsUI();
    renderAudioMixerUI();
    renderGamesUI();
    renderPresetsUI();
  }

  function updateHealthUI(health, hasSid) {
    const dot = $('podSidDot');
    const txt = $('vaultHealthLabel');
    const map = {
      healthy: ['led-green', 'SessionID Khỏe (LIVE OK)'],
      saved: ['led-cyan', 'Đã lưu mã hoá (Chưa test)'],
      expired: ['led-red', 'SessionID Hết hạn'],
      blocked: ['led-red', 'IP/Session bị chặn'],
      unknown: ['led-dim', hasSid ? 'Đã lưu' : 'Chưa gắn SessionID']
    };
    const [cls, label] = map[health] || map.unknown;
    if (dot) dot.className = 'led ' + cls;
    if (txt) txt.textContent = label;
  }

  /* ── Navigation & Slim Dock ── */
  function switchView(viewId) {
    app.activeView = viewId;
    document.querySelectorAll('.dock-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === viewId));
    document.querySelectorAll('.console-view').forEach((v) => v.classList.toggle('hidden', v.id !== 'view-' + viewId));
    if (viewId === 'overview') drawOscilloscope();
  }

  document.querySelectorAll('.dock-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $('btnPinDock').addEventListener('click', () => {
    $('leftDock').classList.toggle('pinned');
  });

  /* ── Top Command Deck Actions ── */
  async function connectLive() {
    const raw = $('cmdUsername').value.trim().replace(/^@/, '');
    if (!raw) return toast('Nhập @username TikTok đang LIVE', 'warn');
    $('btnConnect').disabled = true;
    try {
      await api('/api/connect', { method: 'POST', body: JSON.stringify({ username: raw }) });
      toast('Đang kết nối @' + raw + '...', 'info');
    } catch (err) {
      toast(err.message, 'err');
      $('btnConnect').disabled = false;
    }
  }

  $('btnConnect').addEventListener('click', connectLive);
  $('cmdUsername').addEventListener('keydown', (e) => { if (e.key === 'Enter') connectLive(); });

  $('btnDisconnect').addEventListener('click', async () => {
    try {
      const res = await api('/api/disconnect', { method: 'POST' });
      if (res.summary && res.summary.startedAt) showSessionSummary(res.summary);
      toast('Đã ngắt kết nối', 'info');
    } catch (err) { toast(err.message, 'err'); }
  });

  $('btnDemo').addEventListener('click', async () => {
    try {
      await api('/api/demo', { method: 'POST' });
      toast('Đã bật Demo Simulator!', 'warn');
    } catch (err) { toast(err.message, 'err'); }
  });

  $('btnBrowserAudio').addEventListener('click', () => {
    const next = !window.TikLiveAudio.browserAudioEnabled;
    window.TikLiveAudio.setBrowserAudio(next);
    $('btnBrowserAudio').classList.toggle('muted', !next);
    $('btnBrowserAudio').title = next ? 'Loa trình duyệt: BẬT' : 'Loa trình duyệt: TẮT';
    toast(next ? 'Đã bật loa trình duyệt' : 'Đã tắt loa trình duyệt');
  });

  $('cmdMasterVol').addEventListener('input', (e) => {
    window.TikLiveAudio.setChannelVol('master', e.target.value);
    const f = document.getElementById('fader-master');
    if (f) f.value = e.target.value;
  });

  async function triggerPanic() {
    window.TikLiveAudio.panicStop();
    await fetch('/api/panic', { method: 'POST' }).catch(() => {});
    toast('PANIC! Đã dừng toàn bộ TTS, nhạc và hiệu ứng Overlay', 'err');
  }
  $('btnPanic').addEventListener('click', triggerPanic);

  $('btnExportOverlay').addEventListener('click', () => {
    $('exportModal').classList.toggle('hidden');
  });
  $('btnCloseExport').addEventListener('click', () => $('exportModal').classList.add('hidden'));
  $('btnCopyExportUrl').addEventListener('click', () => {
    navigator.clipboard.writeText(overlayUrl()).then(() => toast('Đã copy link Overlay!', 'ok')).catch(() => {});
  });
  document.querySelectorAll('.soft-tab').forEach((t) => {
    t.addEventListener('click', () => {
      document.querySelectorAll('.soft-tab').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      const isObs = t.dataset.soft === 'obs';
      $('guideObs').classList.toggle('hidden', !isObs);
      $('guideTiktok').classList.toggle('hidden', isObs);
    });
  });

  $('btnPopout').addEventListener('click', () => {
    window.open(location.origin + '/?popout=1', 'tiklive_popout', 'width=440,height=760');
  });

  /* ── WebSocket Client & Realtime Event Pipeline ── */
  function connectWS() {
    if (app.ws && app.ws.readyState <= 1) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    app.ws = ws;

    let pingTimer = null;
    ws.onopen = () => {
      $('podWsDot').className = 'led led-green';
      pingTimer = setInterval(() => {
        if (ws.readyState !== 1) return;
        const t0 = performance.now();
        ws._t0 = t0;
        ws.send('ping');
      }, 5000);
    };

    ws.onclose = () => {
      $('podWsDot').className = 'led led-red';
      clearInterval(pingTimer);
      setTimeout(connectWS, 2000);
    };

    ws.onmessage = (e) => {
      if (e.data === 'pong') {
        app.wsPingMs = Math.max(1, Math.round(performance.now() - (ws._t0 || performance.now())));
        $('wsPingBadge').textContent = app.wsPingMs + ' ms';
        return;
      }
      let d; try { d = JSON.parse(e.data); } catch { return; }
      handleWS(d);
    };
  }

  function handleWS(d) {
    switch (d.type) {
      case 'snapshot':
        setLiveStatus(d.status, d.isDemo, d.message, d.startedAt, d.username);
        if (d.metrics) updateMetrics(d.metrics);
        if (Array.isArray(d.pulse)) { app.pulse = d.pulse; drawOscilloscope(); }
        if (Array.isArray(d.topGifters)) { app.topGifters = d.topGifters; renderTopGifters(); }
        if (Array.isArray(d.events)) { app.feedEvents = d.events.slice(-40); renderFeed(); }
        break;
      case 'status':
        setLiveStatus(d.status, d.isDemo, d.message, d.startedAt, d.username);
        break;
      case 'metrics':
        if (d.metrics) updateMetrics(d.metrics);
        if (Array.isArray(d.pulse)) { app.pulse = d.pulse; drawOscilloscope(); }
        break;
      case 'top_gifters':
        app.topGifters = d.topGifters || [];
        renderTopGifters();
        break;
      case 'chat':
        pushFeedItem(d);
        window.TikLiveAudio.enqueueChatTTS(d.user, d.comment, app.user?.username || '');
        playEventSound('chat');
        break;
      case 'gift':
        pushFeedItem(d);
        if (d.gift && d.gift.final !== false) {
          const total = (d.gift.diamondCount || 0) * (d.gift.repeatCount || 1);
          playEventSound(total >= 50 ? 'gift_big' : 'gift_small');
        }
        break;
      case 'follow':
        pushFeedItem(d);
        playEventSound('follow');
        break;
      case 'share':
        pushFeedItem(d);
        break;
      case 'like':
        playEventSound('like');
        break;
      case 'rule_triggered':
        flashRuleRow(d.ruleId, d.triggerCount);
        if (d.actions && d.actions.tts) {
          const spoken = String(d.actions.tts)
            .replace(/\{user\}/g, d.actor?.nickname || 'Khách')
            .replace(/\{gift\}/g, d.giftName || 'quà')
            .replace(/\{count\}/g, String(d.repeatCount || 1))
            .replace(/\{coins\}/g, String(d.diamonds || 0));
          window.TikLiveAudio.enqueueDirectTTS(spoken, d.actor?.nickname || 'Rule');
        }
        if (d.actions && d.actions.sound) {
          playEventSound(d.actions.sound);
        }
        break;
    }
  }

  function playEventSound(evKey) {
    if (!app.bundle || !app.bundle.sounds || !app.bundle.sounds.events) return;
    const cfg = app.bundle.sounds.events[evKey];
    if (!cfg) return;
    window.TikLiveAudio.playSound(cfg.preset || 'tick_soft', cfg.url || '', 'sfx', cfg.vol ?? 80);
  }

  function setLiveStatus(status, isDemo, message, startedAt, username) {
    app.liveStatus = status;
    app.isDemo = !!isDemo;
    app.startedAt = startedAt || null;
    $('btnConnect').disabled = status === 'connecting';
    if (username && !$('cmdUsername').value) $('cmdUsername').value = '@' + username;

    const tally = $('tallyBadge');
    if (status === 'live' && isDemo) {
      tally.className = 'tally demo';
      tally.textContent = 'DEMO';
    } else if (status === 'live') {
      tally.className = 'tally on-air';
      tally.textContent = 'ON AIR';
    } else if (status === 'connecting') {
      tally.className = 'tally connecting';
      tally.textContent = 'SYNCING';
    } else {
      tally.className = 'tally offline';
      tally.textContent = 'OFFLINE';
    }
    $('statusDetailText').textContent = message || 'Sẵn sàng';
  }

  function updateMetrics(m) {
    app.metrics = m;
    $('kpiViewers').textContent = fmt(m.viewers);
    $('kpiPeak').textContent = 'Peak ' + fmt(m.peakViewers || m.viewers);
    $('kpiDiamonds').textContent = fmt(m.diamonds);
    $('kpiChats').textContent = fmt(m.chats);
    $('kpiLikes').textContent = fmt(m.likes) + ' tim';
    $('kpiFollows').textContent = '+' + fmt(m.follows);
  }

  /* ── Overview: Oscilloscope Chart + Pause-on-Hover Feed ── */
  function drawOscilloscope() {
    const c = $('pulseChart');
    if (!c) return;
    const ctx = c.getContext('2d');
    const w = c.clientWidth || 600;
    const h = 150;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = w * dpr;
    c.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let y = 30; y < h; y += 30) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    const pts = app.pulse;
    if (!pts || pts.length < 2) {
      ctx.fillStyle = '#6e768f';
      ctx.font = '12px "Be Vietnam Pro", sans-serif';
      ctx.fillText('Đang chờ luồng tương tác 5s/nhịp (bấm Chạy Demo để xem sóng)...', 16, h / 2);
      return;
    }

    const maxVal = Math.max(10, ...pts.map((p) => Math.max(p.chats * 4, p.likes * 0.5, p.diamonds * 0.25)));
    const drawWave = (getter, color, fillAlpha) => {
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = (idx / (pts.length - 1)) * (w - 24) + 12;
        const val = Math.min(1, getter(p) / maxVal);
        const y = h - 18 - val * (h - 38);
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.lineTo(w - 12, h - 18);
      ctx.lineTo(12, h - 18);
      ctx.closePath();
      ctx.fillStyle = fillAlpha;
      ctx.fill();
    };

    drawWave((p) => p.chats * 4, '#cfd6e6', 'rgba(207,214,230,0.08)');
    drawWave((p) => p.likes * 0.5, '#25F4EE', 'rgba(37,244,238,0.10)');
    drawWave((p) => p.diamonds * 0.25, '#FFB800', 'rgba(255,184,0,0.12)');

    // Spike markers
    pts.forEach((p, idx) => {
      if (!p.spike) return;
      const x = (idx / (pts.length - 1)) * (w - 24) + 12;
      ctx.fillStyle = '#FE2C55';
      ctx.beginPath();
      ctx.arc(x, 18, 4.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  window.addEventListener('resize', drawOscilloscope);

  function pushFeedItem(ev) {
    app.feedEvents.push(ev);
    if (app.feedEvents.length > 50) app.feedEvents.shift();
    if (!app.feedPaused) renderFeed();
  }

  $('feedContainer').addEventListener('mouseenter', () => {
    app.feedPaused = true;
    $('feedPausedPill').classList.remove('hidden');
  });
  $('feedContainer').addEventListener('mouseleave', () => {
    app.feedPaused = false;
    $('feedPausedPill').classList.add('hidden');
    renderFeed();
  });

  document.querySelectorAll('.feed-tab').forEach((t) => {
    t.addEventListener('click', () => {
      document.querySelectorAll('.feed-tab').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      app.feedFilter = t.dataset.filter;
      renderFeed();
    });
  });

  function renderFeed() {
    const box = $('feedContainer');
    const items = app.feedEvents.filter((ev) => app.feedFilter === 'all' || ev.type === app.feedFilter).slice(-25).reverse();
    if (!items.length) {
      box.innerHTML = '<div class="empty-note">Chưa có sự kiện nào…</div>';
      return;
    }
    box.innerHTML = items.map((ev, i) => {
      const nick = esc(ev.user?.nickname || ev.user?.uniqueId || 'Khách');
      const uid = esc(ev.user?.uniqueId || '');
      let text = '';
      if (ev.type === 'chat') text = `<b>${nick}</b>: ${esc(ev.comment)}`;
      if (ev.type === 'gift') text = `<b>${nick}</b> tặng <span class="c-gold">${esc(ev.gift?.name)} ×${ev.gift?.repeatCount || 1}</span> (${fmt((ev.gift?.diamondCount || 0) * (ev.gift?.repeatCount || 1))} xu)`;
      if (ev.type === 'follow') text = `<b>${nick}</b> đã bấm theo dõi`;
      if (ev.type === 'share') text = `<b>${nick}</b> đã chia sẻ live`;

      return `
        <div class="feed-row type-${ev.type}">
          <img src="${esc(av(ev.user?.avatar))}" alt="" />
          <div class="feed-txt">${text}</div>
          <div class="feed-actions">
            ${ev.type === 'chat' ? `<button type="button" onclick="window.TikLiveApp.pinChat('${nick}','${esc(ev.comment || '')}')">Ghim</button>` : ''}
            ${ev.type === 'chat' ? `<button type="button" onclick="window.TikLiveApp.readNow('${nick}','${esc(ev.comment || '')}')">TTS</button>` : ''}
            <button type="button" onclick="window.TikLiveApp.muteUser('${uid}')">Chặn</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderTopGifters() {
    const box = $('vipPodium');
    if (!app.topGifters.length) {
      box.innerHTML = '<div class="empty-note">Chưa có VIP Gifter</div>';
      return;
    }
    const medals = ['gold', 'silver', 'bronze'];
    box.innerHTML = app.topGifters.slice(0, 5).map((g, i) => `
      <div class="vip-row ${medals[i] || ''}">
        <span class="vip-pos">#${i + 1}</span>
        <img src="${esc(av(g.user?.avatar))}" alt="" />
        <div class="vip-info">
          <b>${esc(g.user?.nickname || g.user?.uniqueId || 'VIP')}</b>
          ${g.streak > 1 ? `<span class="streak-tag">Combo ×${g.streak}</span>` : ''}
        </div>
        <span class="mono c-gold">${fmt(g.diamonds)} 💎</span>
      </div>
    `).join('');
  }

  /* ── Module 3: 9:16 Overlay Editor & Scenes ── */
  function initEditor() {
    app.editor = new window.StudioOverlayEditor({
      onDirty: (dirty) => {
        $('edDirtyDot').classList.toggle('hidden', !dirty);
      },
      onSave: async (scene) => {
        const res = await api('/api/scenes/' + scene.id, {
          method: 'PUT',
          body: JSON.stringify(scene)
        });
        app.bundle.scenes = res.scenes;
        syncBundleToUI();
        toast('Đã lưu & đẩy xuống Overlay realtime!', 'ok');
      }
    });

    document.querySelectorAll('[data-add-w]').forEach((btn) => {
      btn.addEventListener('click', () => app.editor.addWidget(btn.dataset.addW));
    });
    document.querySelectorAll('[data-ins-tab]').forEach((t) => {
      t.addEventListener('click', () => {
        document.querySelectorAll('[data-ins-tab]').forEach((x) => x.classList.remove('active'));
        t.classList.add('active');
        app.editor.inspectorTab = t.dataset.insTab;
        app.editor.renderInspector();
      });
    });
    document.querySelectorAll('[data-ed-bg]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!app.editor.scene) return;
        const m = b.dataset.edBg;
        app.editor.scene.chromaKey = (m === 'chroma');
        if (m !== 'chroma') app.editor.scene.bgMode = m;
        app.editor.markDirty();
        app.editor.renderStage();
      });
    });
    $('edZoom').addEventListener('change', (e) => {
      app.editor.zoom = Number(e.target.value);
      app.editor.renderStage();
    });
    $('edSnapToggle').addEventListener('click', () => {
      app.editor.snapEnabled = !app.editor.snapEnabled;
      $('edSnapToggle').classList.toggle('active', app.editor.snapEnabled);
    });
    $('edSafeToggle').addEventListener('click', () => {
      app.editor.safeZone = !app.editor.safeZone;
      $('edSafeToggle').classList.toggle('active', app.editor.safeZone);
      app.editor.renderStage();
    });
    $('edAutoSync').addEventListener('change', (e) => {
      app.editor.autoSync = e.target.checked;
    });
    $('btnSaveScene').addEventListener('click', () => app.editor.saveCurrent());

    $('btnNewScene').addEventListener('click', async () => {
      const name = prompt('Tên Cảnh mới:', 'Cảnh Mới');
      if (!name) return;
      const res = await api('/api/scenes', { method: 'POST', body: JSON.stringify({ name }) });
      app.bundle.scenes = res.scenes;
      syncBundleToUI();
      toast('Đã tạo Cảnh mới: ' + name, 'ok');
    });

    document.querySelectorAll('[data-sim]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = btn.dataset.sim;
        const body = s === 'rose' ? { kind: 'gift', giftName: 'Hoa Hồng', diamonds: 1, repeat: 1 }
          : s === 'galaxy' ? { kind: 'gift', giftName: 'Galaxy', diamonds: 1000, repeat: 1 }
          : s === 'combo' ? { kind: 'gift', giftName: 'Hoa Hồng', diamonds: 1, repeat: 10 }
          : s === 'chat' ? { kind: 'chat', comment: 'Test Simulator từ Studio!' }
          : { kind: 'follow' };
        api('/api/demo/trigger', { method: 'POST', body: JSON.stringify(body) }).catch((e) => toast(e.message, 'err'));
      });
    });
  }

  async function activateScene(id) {
    try {
      const res = await api('/api/scenes/' + id + '/activate', { method: 'POST' });
      app.bundle.scenes = res.scenes;
      syncBundleToUI();
    } catch (err) { toast(err.message, 'err'); }
  }

  /* ── Module 5: Automation Rules Signal Rack ── */
  function renderRulesList() {
    const box = $('rulesRack');
    if (!box || !app.bundle) return;
    box.innerHTML = app.bundle.rules.map((r) => `
      <div class="signal-row ${r.enabled ? '' : 'disabled'}" id="rule-row-${r.id}">
        <div class="sig-node sig-when">
          <small>KHI</small>
          <b>${esc(r.triggerType)}</b>
          ${r.minDiamonds > 0 ? `<span class="mono">&ge; ${r.minDiamonds} xu</span>` : ''}
          ${r.keyword ? `<span>"${esc(r.keyword)}"</span>` : ''}
        </div>
        <div class="sig-arrow">──▶</div>
        <div class="sig-node sig-if">
          <small>ĐIỀU KIỆN</small>
          <span>Cooldown <b class="mono">${r.cooldownSec}s</b></span>
          <span>${esc(r.queueMode)}</span>
        </div>
        <div class="sig-arrow">──▶</div>
        <div class="sig-node sig-then">
          <small>THÌ HÀNH ĐỘNG</small>
          <div class="tag-list">
            ${r.actions.alert ? '<span class="sig-tag">Alert</span>' : ''}
            ${r.actions.sound ? `<span class="sig-tag">Sound: ${esc(r.actions.sound)}</span>` : ''}
            ${r.actions.tts ? '<span class="sig-tag">TTS</span>' : ''}
            ${r.actions.fireworks ? '<span class="sig-tag">Pháo hoa</span>' : ''}
            ${r.actions.challengeAdd ? '<span class="sig-tag">+Thử thách</span>' : ''}
          </div>
        </div>
        <div class="sig-controls">
          <span class="mono count-pill" id="rule-cnt-${r.id}">${r.triggerCount}×</span>
          <button type="button" class="hw-btn sm" onclick="window.TikLiveApp.testRule(${r.id})">▶ Thử</button>
          <button type="button" class="hw-btn sm ghost" onclick="window.TikLiveApp.toggleRule(${r.id})">${r.enabled ? 'BẬT' : 'TẮT'}</button>
          <button type="button" class="hw-btn sm ghost" onclick="window.TikLiveApp.delRule(${r.id})">×</button>
        </div>
      </div>
    `).join('') || '<div class="empty-note">Chưa có luật nào</div>';
  }

  function flashRuleRow(ruleId, newCount) {
    const row = document.getElementById('rule-row-' + ruleId);
    const cnt = document.getElementById('rule-cnt-' + ruleId);
    if (cnt && typeof newCount === 'number') cnt.textContent = newCount + '×';
    if (row) {
      row.classList.add('flash');
      setTimeout(() => row.classList.remove('flash'), 650);
    }
  }

  $('btnAddRule').addEventListener('click', async () => {
    const body = {
      name: $('newRuleName').value.trim() || 'Luật mới',
      triggerType: $('newRuleTrig').value,
      minDiamonds: Number($('newRuleMin').value) || 0,
      keyword: $('newRuleKw').value.trim(),
      cooldownSec: Number($('newRuleCd').value) || 2,
      queueMode: $('newRuleQueue').value,
      actions: {
        alert: $('newRuleActAlert').checked,
        sound: $('newRuleActSound').value,
        tts: $('newRuleActTts').value.trim(),
        fireworks: $('newRuleActFw').checked,
        challengeAdd: $('newRuleActChal').checked
      },
      enabled: true
    };
    try {
      const res = await api('/api/rules', { method: 'POST', body: JSON.stringify(body) });
      app.bundle.rules = res.rules;
      renderRulesList();
      toast('Đã thêm luật mới!', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });

  /* ── Module 6: TTS Studio & Live Queue ── */
  function renderTtsUI() {
    const t = app.bundle.tts;
    $('ttsEnabled').checked = t.enabled !== false;
    $('ttsTarget').value = t.outputTarget || 'browser';
    $('ttsRate').value = t.rate || 1.08;
    $('ttsRateVal').textContent = (t.rate || 1.08) + 'x';
    $('ttsCooldown').value = t.userCooldownSec ?? 8;
    $('ttsMaxChars').value = t.maxChars ?? 160;
    $('ttsTemplate').value = t.template || '{user} nói: {text}';
    $('ttsIgnoreCmd').checked = t.ignoreCommands !== false;
    $('ttsIgnoreHost').checked = t.ignoreStreamer !== false;
    $('ttsCollapse').checked = t.collapseRepeats !== false;

    const dictBox = $('ttsDictList');
    dictBox.innerHTML = (t.dictionary || []).map((d, idx) => `
      <div class="dict-row">
        <input class="hw-input mono dict-from" data-idx="${idx}" value="${esc(d.from)}" />
        <span>→</span>
        <input class="hw-input dict-to" data-idx="${idx}" value="${esc(d.to)}" />
        <button type="button" class="hw-btn sm ghost" onclick="window.TikLiveApp.delDict(${idx})">×</button>
      </div>
    `).join('');
  }

  window.TikLiveAudio.onTtsChange = (st) => {
    const cur = $('ttsSpeakingBox');
    const q = $('ttsQueueList');
    if (cur) {
      cur.innerHTML = st.speaking
        ? `<div class="tts-now"><b>${esc(st.speaking.user)}</b>: "${esc(st.speaking.text)}"</div>`
        : '<div class="empty-note">Hàng đợi rảnh</div>';
    }
    if (q) {
      q.innerHTML = st.queue.map((item) => `
        <div class="tts-q-item"><b>${esc(item.user)}</b>: ${esc(item.text)}</div>
      `).join('') || '<div class="empty-note">Không có câu đang chờ</div>';
    }
  };

  $('btnTtsTest').addEventListener('click', () => {
    window.TikLiveAudio.enqueueDirectTTS($('ttsTestInput').value || 'Xin chào các bạn đang xem live!', 'Thử nghiệm');
  });
  $('btnTtsSkip').addEventListener('click', () => window.TikLiveAudio.skipTts());
  $('btnTtsPause').addEventListener('click', () => {
    const p = window.TikLiveAudio.togglePauseTts();
    $('btnTtsPause').textContent = p ? '▶ Tiếp tục' : '⏸ Tạm dừng';
  });
  $('btnTtsClear').addEventListener('click', () => window.TikLiveAudio.clearTtsQueue());
  $('ttsRate').addEventListener('input', (e) => { $('ttsRateVal').textContent = e.target.value + 'x'; });
  $('btnAddDict').addEventListener('click', () => {
    app.bundle.tts.dictionary.push({ from: '', to: '' });
    renderTtsUI();
  });
  $('btnLoadVnDict').addEventListener('click', () => {
    app.bundle.tts.dictionary = [
      { from: 'ko', to: 'không' }, { from: 'k', to: 'không' }, { from: 'dc', to: 'được' },
      { from: 'đc', to: 'được' }, { from: 'tym', to: 'tim' }, { from: 'ib', to: 'nhắn tin' },
      { from: 'vl', to: 'vãi luôn' }, { from: '200k', to: 'hai trăm nghìn' }
    ];
    renderTtsUI();
    toast('Đã nạp gói từ điển TikTok VN!', 'ok');
  });
  $('btnSaveTts').addEventListener('click', async () => {
    const froms = [...document.querySelectorAll('.dict-from')];
    const tos = [...document.querySelectorAll('.dict-to')];
    const dict = froms.map((f, i) => ({ from: f.value.trim(), to: tos[i].value.trim() })).filter((x) => x.from);
    const tts = {
      enabled: $('ttsEnabled').checked,
      outputTarget: $('ttsTarget').value,
      voiceLang: 'vi-VN',
      rate: Number($('ttsRate').value),
      pitch: 1.0,
      volume: window.TikLiveAudio.vols.tts,
      maxChars: Number($('ttsMaxChars').value) || 160,
      userCooldownSec: Number($('ttsCooldown').value) || 0,
      ignoreCommands: $('ttsIgnoreCmd').checked,
      ignoreStreamer: $('ttsIgnoreHost').checked,
      collapseRepeats: $('ttsCollapse').checked,
      template: $('ttsTemplate').value,
      dictionary: dict
    };
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ tts }) });
    app.bundle = res.bundle;
    window.TikLiveAudio.applyConfig(null, tts);
    toast('Đã lưu cấu hình TTS!', 'ok');
  });

  /* ── Module 7: Sound Pad Grid + 5-Channel Vertical Mixer + Auto-Ducking ── */
  function renderAudioMixerUI() {
    const s = app.bundle.sounds;
    const pads = [
      { key: 'follow', label: 'Follow Mới', preset: s.events?.follow?.preset || 'chime_neon', hotkey: 'Alt+1' },
      { key: 'gift_small', label: 'Quà Nhỏ', preset: s.events?.gift_small?.preset || 'coin_pop', hotkey: 'Alt+2' },
      { key: 'gift_big', label: 'Quà Khủng', preset: s.events?.gift_big?.preset || 'bass_drop', hotkey: 'Alt+3' },
      { key: 'like', label: 'Thả Tim', preset: s.events?.like?.preset || 'bubble_soft', hotkey: 'Alt+4' },
      { key: 'airhorn', label: 'Airhorn Club', preset: 'airhorn', hotkey: 'Alt+5' },
      { key: 'whoosh', label: 'Whoosh Chuyển', preset: 'whoosh', hotkey: 'Alt+6' },
      { key: 'level_up', label: 'Level Up', preset: 'level_up', hotkey: 'Alt+7' },
      { key: 'chat', label: 'Chat Tick', preset: s.events?.chat?.preset || 'tick_soft', hotkey: 'Alt+8' }
    ];
    $('soundPadGrid').innerHTML = pads.map((p) => `
      <button type="button" class="sound-pad" data-pad-preset="${p.preset}" data-pad-key="${p.key}">
        <span class="pad-hk">${p.hotkey}</span>
        <b>${p.label}</b>
        <small>${p.preset}</small>
      </button>
    `).join('');
    $('soundPadGrid').querySelectorAll('.sound-pad').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.TikLiveAudio.playSound(btn.dataset.padPreset, '', 'sfx', 90);
        btn.classList.add('hit');
        setTimeout(() => btn.classList.remove('hit'), 180);
      });
    });

    const channels = [
      { id: 'master', name: 'MASTER' },
      { id: 'bgm', name: 'NHẠC NỀN' },
      { id: 'tts', name: 'GIỌNG TTS' },
      { id: 'sfx', name: 'ALERTS' },
      { id: 'game', name: 'GAME SFX' }
    ];
    $('mixerFaders').innerHTML = channels.map((ch) => `
      <div class="fader-strip">
        <div class="vu-track"><div class="vu-fill" id="vu-${ch.id}"></div></div>
        <div class="fader-wrap">
          ${ch.id === 'bgm' ? '<div class="duck-ghost" id="duckGhost"></div>' : ''}
          <input type="range" orient="vertical" min="0" max="100" value="${window.TikLiveAudio.vols[ch.id]}" id="fader-${ch.id}" class="v-fader" data-ch="${ch.id}" />
        </div>
        <div class="fader-btns">
          <button type="button" class="ms-btn" data-mute="${ch.id}">M</button>
          <button type="button" class="ms-btn" data-solo="${ch.id}">S</button>
        </div>
        <span class="fader-lbl">${ch.name}</span>
      </div>
    `).join('');

    $('mixerFaders').querySelectorAll('.v-fader').forEach((inp) => {
      inp.addEventListener('input', () => window.TikLiveAudio.setChannelVol(inp.dataset.ch, inp.value));
    });
    $('mixerFaders').querySelectorAll('[data-mute]').forEach((b) => {
      b.addEventListener('click', () => b.classList.toggle('active-m', window.TikLiveAudio.toggleMute(b.dataset.mute)));
    });
    $('mixerFaders').querySelectorAll('[data-solo]').forEach((b) => {
      b.addEventListener('click', () => {
        const sCh = window.TikLiveAudio.toggleSolo(b.dataset.solo);
        $('mixerFaders').querySelectorAll('[data-solo]').forEach((x) => x.classList.toggle('active-s', x.dataset.solo === sCh));
      });
    });

    $('duckEnabled').checked = s.duckingEnabled !== false;
    $('duckLevel').value = s.duckLevelPct ?? 30;
    $('duckLevelVal').textContent = (s.duckLevelPct ?? 30) + '%';
    $('bgmUrlInput').value = s.bgmUrl || '';
  }

  window.TikLiveAudio.onMeterFrame = (levels, duckActive) => {
    ['master', 'bgm', 'tts', 'sfx', 'game'].forEach((ch) => {
      const el = document.getElementById('vu-' + ch);
      if (el) el.style.height = (levels[ch] || 0) + '%';
    });
    const mini = document.getElementById('topMiniVu');
    if (mini) mini.style.width = (levels.master || 0) + '%';
    const dg = document.getElementById('duckGhost');
    if (dg) dg.classList.toggle('active', !!duckActive);
  };

  $('btnPlayBgm').addEventListener('click', () => {
    const url = $('bgmUrlInput').value.trim();
    if (url) window.TikLiveAudio.setBgmSource(url);
    const playing = window.TikLiveAudio.playBgmToggle();
    $('btnPlayBgm').textContent = playing ? '⏸ Dừng nhạc' : '▶ Phát nhạc';
  });
  $('duckLevel').addEventListener('input', (e) => { $('duckLevelVal').textContent = e.target.value + '%'; });
  $('btnSaveAudio').addEventListener('click', async () => {
    const sounds = Object.assign({}, app.bundle.sounds, {
      masterVol: window.TikLiveAudio.vols.master,
      bgmVol: window.TikLiveAudio.vols.bgm,
      ttsVol: window.TikLiveAudio.vols.tts,
      sfxVol: window.TikLiveAudio.vols.sfx,
      gameVol: window.TikLiveAudio.vols.game,
      duckingEnabled: $('duckEnabled').checked,
      duckLevelPct: Number($('duckLevel').value),
      bgmUrl: $('bgmUrlInput').value.trim()
    });
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ sounds }) });
    app.bundle = res.bundle;
    window.TikLiveAudio.applyConfig(sounds, null);
    toast('Đã lưu Mixer & Auto-Ducking!', 'ok');
  });

  /* ── Module 4: Interactive Games Director ── */
  function renderGamesUI() {
    const g = app.bundle.games;
    document.querySelectorAll('.game-select-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.game === g.activeGame);
    });
    const frame = $('gamePreviewFrame');
    if (frame && !frame.getAttribute('src')) {
      frame.src = overlayUrl();
    }
    $('pkCyanName').value = g.pkArena?.cyanName || 'Phe Xanh';
    $('pkPinkName').value = g.pkArena?.pinkName || 'Phe Hồng';
    $('wheelSlicesInput').value = (g.luckyWheel?.slices || []).map((s) => `${s.label}:${s.weight}`).join('\n');
  }

  document.querySelectorAll('.game-select-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      app.bundle.games.activeGame = b.dataset.game;
      const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: app.bundle.games }) });
      app.bundle = res.bundle;
      renderGamesUI();
      toast('Đã chuyển sang game: ' + b.textContent.trim(), 'ok');
    });
  });

  document.querySelectorAll('[data-game-act]').forEach((b) => {
    b.addEventListener('click', async () => {
      await api('/api/games/action', { method: 'POST', body: JSON.stringify({ action: b.dataset.gameAct }) });
      toast('Đã gửi lệnh game: ' + b.dataset.gameAct, 'info');
    });
  });

  $('btnSaveGameCfg').addEventListener('click', async () => {
    const lines = $('wheelSlicesInput').value.split('\n').map((x) => x.trim()).filter(Boolean);
    const cols = ['#25F4EE', '#FE2C55', '#FFB800', '#8B5CF6', '#10B981'];
    const slices = lines.map((line, i) => {
      const [lbl, w] = line.split(':');
      return { label: (lbl || 'Quà').trim(), weight: Math.max(1, Number(w) || 20), color: cols[i % cols.length] };
    });
    app.bundle.games.luckyWheel.slices = slices;
    app.bundle.games.pkArena.cyanName = $('pkCyanName').value.trim() || 'Phe Xanh';
    app.bundle.games.pkArena.pinkName = $('pkPinkName').value.trim() || 'Phe Hồng';
    const res = await api('/api/studio/configs', { method: 'PUT', body: JSON.stringify({ games: app.bundle.games }) });
    app.bundle = res.bundle;
    toast('Đã lưu cấu hình Trò chơi!', 'ok');
  });

  /* ── Module 8: Presets & Vault ── */
  function renderPresetsUI() {
    const presets = [
      { id: 'dj', title: 'Sàn DJ Quẩy Đêm', desc: 'Sàn nhảy 60FPS + Top 3 VIP + Gift Alert 3D + Chat bong bóng', bg: 'club', theme: 'cyber' },
      { id: 'talk', title: 'Tối giản Bán Hàng / Tâm Sự', desc: 'Trong suốt OBS + Welcome Card + Hũ Kim Cương + Chat gọn', bg: 'transparent', theme: 'cyber' },
      { id: 'pk', title: 'Đấu Trường PK / Vòng Quay', desc: 'Theme Gold VIP + Khung Game lớn + Alert PK', bg: 'club', theme: 'gold' }
    ];
    $('presetsGrid').innerHTML = presets.map((p) => `
      <div class="machined-card preset-card">
        <div class="preset-badge">${p.theme.toUpperCase()}</div>
        <h4>${p.title}</h4>
        <p>${p.desc}</p>
        <div class="preset-btns">
          <button type="button" class="hw-btn sm" onclick="window.TikLiveApp.applyPreset('${p.id}', true)">+ Tạo Cảnh mới</button>
          <button type="button" class="hw-btn sm ghost" onclick="window.TikLiveApp.applyPreset('${p.id}', false)">Ghi đè hiện tại</button>
        </div>
      </div>
    `).join('');
  }

  $('btnSaveVault').addEventListener('click', async () => {
    try {
      const body = {
        defaultTiktokUsername: $('vaultDefaultUser').value.trim().replace(/^@/, ''),
        sessionId: $('vaultSessionInput').value.trim() || undefined
      };
      const res = await api('/api/vault', { method: 'PUT', body: JSON.stringify(body) });
      app.bundle.vault = res.vault;
      $('vaultSessionInput').value = '';
      updateHealthUI(res.vault.sessionHealth, res.vault.hasSessionId);
      toast('Đã mã hoá & lưu vào Vault!', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });

  $('btnCheckVault').addEventListener('click', async () => {
    $('vaultHealthLabel').textContent = 'Đang kiểm tra tín hiệu...';
    try {
      const res = await api('/api/vault/check', { method: 'POST' });
      updateHealthUI(res.health, true);
      toast('Trạng thái SessionID: ' + res.health, res.health === 'healthy' ? 'ok' : 'warn');
    } catch (e) { toast(e.message, 'err'); }
  });

  /* ── Command Palette (Ctrl+K) & Hotkeys ── */
  const commands = [
    { label: 'Chạy Demo Simulator', fn: () => $('btnDemo').click() },
    { label: 'Kích hoạt PANIC (Dừng khẩn cấp)', fn: triggerPanic },
    { label: 'Mở Studio Lớp phủ 9:16', fn: () => switchView('overlay') },
    { label: 'Mở Trò chơi tương tác 9:16', fn: () => switchView('games') },
    { label: 'Mở Luật Sự kiện (Signal Rack)', fn: () => switchView('rules') },
    { label: 'Mở Đọc bình luận (TTS)', fn: () => switchView('tts') },
    { label: 'Mở Âm thanh & Auto-Ducking Mixer', fn: () => switchView('audio') },
    { label: 'Copy Link OBS / TikTok Studio', fn: () => $('btnCopyExportUrl').click() }
  ];

  function openCmdPalette() {
    $('cmdPalette').classList.remove('hidden');
    $('cmdSearch').value = '';
    renderCmdList('');
    $('cmdSearch').focus();
  }
  function renderCmdList(q) {
    const list = commands.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
    $('cmdList').innerHTML = list.map((c, idx) => `<button type="button" class="cmd-item" data-cidx="${idx}">${esc(c.label)}</button>`).join('');
    $('cmdList').querySelectorAll('.cmd-item').forEach((el, i) => {
      el.addEventListener('click', () => {
        $('cmdPalette').classList.add('hidden');
        list[i].fn();
      });
    });
  }
  $('cmdSearch').addEventListener('input', (e) => renderCmdList(e.target.value));
  $('cmdPalette').addEventListener('click', (e) => { if (e.target.id === 'cmdPalette') $('cmdPalette').classList.add('hidden'); });

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCmdPalette();
    } else if (e.key === 'Escape') {
      $('cmdPalette').classList.add('hidden');
      $('exportModal').classList.add('hidden');
    } else if (e.altKey && e.key >= '1' && e.key <= '8') {
      const pads = document.querySelectorAll('.sound-pad');
      const idx = Number(e.key) - 1;
      if (pads[idx]) pads[idx].click();
    } else if (/^F[1-6]$/.test(e.key) && app.bundle && app.bundle.scenes) {
      const target = app.bundle.scenes.find((s) => s.hotkey === e.key);
      if (target) {
        e.preventDefault();
        activateScene(target.id);
      }
    }
  });

  /* ── Session Snapshot PNG Exporter ── */
  function showSessionSummary(sum) {
    const durSec = sum.startedAt ? Math.max(0, Math.round((sum.endedAt - sum.startedAt) / 1000)) : 0;
    const m = sum.metrics || {};
    $('sumStats').innerHTML = `
      <div><span>Thời lượng</span><b class="mono">${Math.floor(durSec / 60)}p ${durSec % 60}s</b></div>
      <div><span>Peak mắt xem</span><b class="mono c-cyan">${fmt(m.peakViewers || m.viewers || 0)}</b></div>
      <div><span>Tổng kim cương</span><b class="mono c-gold">${fmt(m.diamonds || 0)} 💎</b></div>
      <div><span>Tổng bình luận</span><b class="mono">${fmt(m.chats || 0)}</b></div>
    `;
    $('summaryModal').classList.remove('hidden');
    app._lastSummary = { durSec, m, username: sum.username || 'stream' };
  }

  $('btnCloseSummary').addEventListener('click', () => $('summaryModal').classList.add('hidden'));
  $('btnDownloadPng').addEventListener('click', () => {
    const s = app._lastSummary;
    if (!s) return;
    const c = document.createElement('canvas');
    c.width = 900; c.height = 500;
    const x = c.getContext('2d');
    x.fillStyle = '#06070d'; x.fillRect(0, 0, 900, 500);
    x.strokeStyle = '#25F4EE'; x.lineWidth = 3; x.strokeRect(20, 20, 860, 460);
    x.fillStyle = '#E6ECF5'; x.font = 'bold 34px sans-serif'; x.fillText('TIKLIVE STUDIO — SESSION SUMMARY', 50, 82);
    x.fillStyle = '#25F4EE'; x.font = 'bold 24px monospace'; x.fillText('@' + s.username, 50, 130);
    x.fillStyle = '#FFFFFF'; x.font = '24px sans-serif';
    x.fillText(`Peak Mắt Xem: ${s.m.peakViewers || 0}`, 50, 220);
    x.fillStyle = '#FFB800';
    x.fillText(`Tổng Kim Cương: ${s.m.diamonds || 0} 💎`, 50, 275);
    x.fillStyle = '#E6ECF5';
    x.fillText(`Bình luận: ${s.m.chats || 0}   |   Follow: +${s.m.follows || 0}`, 50, 330);
    const a = document.createElement('a');
    a.download = `tiklive-summary-${Date.now()}.png`;
    a.href = c.toDataURL('image/png');
    a.click();
  });

  /* ── Clock & Canvas FPS Telemetry ── */
  function startClockAndFps() {
    setInterval(() => {
      const el = $('liveTimer');
      if (!el) return;
      if (app.liveStatus === 'live' && app.startedAt) {
        const s = Math.max(0, Math.floor((Date.now() - app.startedAt) / 1000));
        const hh = String(Math.floor(s / 3600)).padStart(2, '0');
        const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
        const ss = String(s % 60).padStart(2, '0');
        el.textContent = `${hh}:${mm}:${ss}`;
      } else {
        el.textContent = '00:00:00';
      }
    }, 1000);

    let frames = 0, last = performance.now();
    const tick = (now) => {
      frames++;
      if (now - last >= 1000) {
        app.fps = frames;
        frames = 0; last = now;
        const f = $('podFpsLabel');
        if (f) f.textContent = app.fps + ' FPS';
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* ── Global Helpers Exposed for Inline Events ── */
  window.TikLiveApp = {
    pinChat: (nickname, comment) => api('/api/pin', { method: 'POST', body: JSON.stringify({ nickname, comment }) }).then(() => toast('Đã ghim lên Overlay!', 'ok')),
    readNow: (nickname, comment) => window.TikLiveAudio.enqueueChatTTS({ nickname }, comment, '', true),
    muteUser: (uid) => { window.TikLiveAudio.blockTtsUser(uid); toast('Đã chặn TTS của @' + uid, 'warn'); },
    testRule: (id) => api('/api/rules/' + id + '/test', { method: 'POST' }).then((r) => flashRuleRow(id, r.triggerCount)),
    toggleRule: async (id) => {
      const r = app.bundle.rules.find((x) => x.id === id);
      if (!r) return;
      const res = await api('/api/rules', { method: 'POST', body: JSON.stringify(Object.assign({}, r, { enabled: !r.enabled })) });
      app.bundle.rules = res.rules;
      renderRulesList();
    },
    delRule: async (id) => {
      const res = await api('/api/rules/' + id, { method: 'DELETE' });
      app.bundle.rules = res.rules;
      renderRulesList();
    },
    delDict: (idx) => {
      app.bundle.tts.dictionary.splice(idx, 1);
      renderTtsUI();
    },
    applyPreset: async (pid, createNew) => {
      const act = activeScene();
      const map = {
        dj: { name: 'Sàn DJ Quẩy Đêm', bgMode: 'club', theme: 'cyber' },
        talk: { name: 'Live Tâm Sự', bgMode: 'transparent', theme: 'cyber' },
        pk: { name: 'Đấu Trường PK', bgMode: 'club', theme: 'gold' }
      }[pid];
      if (!map) return;
      if (createNew || !act) {
        const res = await api('/api/scenes', { method: 'POST', body: JSON.stringify(map) });
        app.bundle.scenes = res.scenes;
      } else {
        const res = await api('/api/scenes/' + act.id, { method: 'PUT', body: JSON.stringify(Object.assign({}, act, map)) });
        app.bundle.scenes = res.scenes;
      }
      syncBundleToUI();
      toast('Đã áp dụng Preset: ' + map.name, 'ok');
    }
  };

  /* ── Initial Auth Check ── */
  fetch('/api/auth/me')
    .then((r) => r.json())
    .then((d) => {
      if (d && d.authenticated && d.user && d.bundle) {
        bootConsole(d.user, d.bundle);
      }
    })
    .catch(() => {});
})();
