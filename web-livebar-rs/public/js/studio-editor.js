/* TikLive Studio Pro — 3-Column 9:16 Visual Overlay Editor */
(() => {
  class StudioOverlayEditor {
    constructor(opts) {
      this.onDirty = opts.onDirty || (() => {});
      this.onSave = opts.onSave || (() => {});
      this.scene = null;
      this.selectedId = null;
      this.snapEnabled = true;
      this.safeZone = false;
      this.zoom = 100;
      this.autoSync = false;
      this.inspectorTab = 'content';
      this.dirty = false;
      this.dragState = null;

      this.bindGlobalEvents();
    }

    setScene(scene) {
      this.scene = JSON.parse(JSON.stringify(scene));
      if (!Array.isArray(this.scene.layers)) this.scene.layers = [];
      if (!this.scene.layers.some((l) => l.id === this.selectedId)) {
        this.selectedId = this.scene.layers[0] ? this.scene.layers[0].id : null;
      }
      this.dirty = false;
      this.onDirty(false);
      this.renderAll();
    }

    markDirty() {
      this.dirty = true;
      this.onDirty(true);
      if (this.autoSync) {
        clearTimeout(this._autoTimer);
        this._autoTimer = setTimeout(() => this.saveCurrent(), 450);
      }
    }

    saveCurrent() {
      if (!this.scene) return;
      this.onSave(this.scene).then(() => {
        this.dirty = false;
        this.onDirty(false);
      });
    }

    selectedLayer() {
      if (!this.scene) return null;
      return this.scene.layers.find((l) => l.id === this.selectedId) || null;
    }

    addWidget(type) {
      if (!this.scene) return;
      const presets = {
        dance_floor: { name: 'Sàn nhảy DJ 60FPS', x: 0, y: 0, w: 100, h: 100, z: 1, content: { title: 'TikLive Dance Floor', maxDancers: 24 }, style: { opacity: 100, radius: 0, glass: 70, fontSize: 13 }, effect: { inAnim: 'fade', durationMs: 300 } },
        gift_alert: { name: 'Hộp cảnh báo Quà 3D', x: 6, y: 24, w: 88, h: 14, z: 20, content: { template: '{user} vừa tặng {count}× {gift} (+{coins} xu)' }, style: { opacity: 100, radius: 18, glass: 82, fontSize: 14 }, effect: { inAnim: 'bounce', durationMs: 3600 } },
        chat_feed: { name: 'Khung Chat trực tiếp', x: 4, y: 68, w: 86, h: 28, z: 14, content: { maxLines: 6 }, style: { opacity: 96, radius: 14, glass: 68, fontSize: 13 }, effect: { inAnim: 'slide', durationMs: 14000 } },
        welcome_card: { name: 'Welcome Card', x: 4, y: 3, w: 92, h: 9, z: 10, content: { template: 'Chào mừng {user} đến phòng LIVE!' }, style: { opacity: 95, radius: 16, glass: 75, fontSize: 13 }, effect: { inAnim: 'slide', durationMs: 3200 } },
        gift_challenge: { name: 'Thanh Thử Thách Quà', x: 4, y: 56, w: 62, h: 10, z: 16, content: { label: '10 Hoa Hồng = Hát 1 bài', target: 10, current: 0 }, style: { opacity: 95, radius: 14, glass: 74, fontSize: 12 }, effect: { inAnim: 'slide', durationMs: 300 } },
        goal_jar: { name: 'Hũ Mục Tiêu Kim Cương', x: 66, y: 40, w: 30, h: 16, z: 15, content: { label: 'Mục tiêu', target: 5000 }, style: { opacity: 92, radius: 16, glass: 75, fontSize: 12 }, effect: { inAnim: 'fade', durationMs: 300 } },
        top_podium: { name: 'Top 3 VIP Podium', x: 4, y: 13, w: 92, h: 9, z: 12, content: { limit: 3 }, style: { opacity: 95, radius: 16, glass: 70, fontSize: 12 }, effect: { inAnim: 'zoom', durationMs: 300 } }
      };
      const base = presets[type] || presets.welcome_card;
      const item = Object.assign({ id: 'lyr_' + Date.now().toString(36), type, visible: true, locked: false }, JSON.parse(JSON.stringify(base)));
      this.scene.layers.push(item);
      this.selectedId = item.id;
      this.markDirty();
      this.renderAll();
    }

    renderAll() {
      this.renderLayerList();
      this.renderStage();
      this.renderInspector();
    }

    renderLayerList() {
      const box = document.getElementById('edLayerList');
      if (!box || !this.scene) return;
      const sorted = [...this.scene.layers].sort((a, b) => (b.z || 0) - (a.z || 0));
      box.innerHTML = sorted.map((l) => `
        <div class="layer-row ${l.id === this.selectedId ? 'active' : ''}" data-lid="${l.id}">
          <div class="layer-main" onclick="window.TikLiveEditor.selectLayer('${l.id}')">
            <span class="layer-dot ${l.visible ? 'on' : ''}"></span>
            <span class="layer-name">${this.esc(l.name)}</span>
          </div>
          <div class="layer-acts">
            <button type="button" title="Lên trên" onclick="window.TikLiveEditor.moveZ('${l.id}', 1)">↑</button>
            <button type="button" title="Ẩn/Hiện" onclick="window.TikLiveEditor.toggleVis('${l.id}')">${l.visible ? '👁' : '🚫'}</button>
            <button type="button" title="Khoá" onclick="window.TikLiveEditor.toggleLock('${l.id}')">${l.locked ? '🔒' : '🔓'}</button>
            <button type="button" title="Xoá" onclick="window.TikLiveEditor.removeLayer('${l.id}')">×</button>
          </div>
        </div>
      `).join('') || '<div class="empty-note">Chưa có layer nào</div>';
    }

    selectLayer(id) {
      this.selectedId = id;
      this.renderAll();
    }

    moveZ(id, delta) {
      const l = this.scene.layers.find((x) => x.id === id);
      if (!l) return;
      l.z = Math.max(0, Math.min(99, (l.z || 10) + delta));
      this.markDirty();
      this.renderAll();
    }

    toggleVis(id) {
      const l = this.scene.layers.find((x) => x.id === id);
      if (!l) return;
      l.visible = !l.visible;
      this.markDirty();
      this.renderAll();
    }

    toggleLock(id) {
      const l = this.scene.layers.find((x) => x.id === id);
      if (!l) return;
      l.locked = !l.locked;
      this.markDirty();
      this.renderAll();
    }

    removeLayer(id) {
      this.scene.layers = this.scene.layers.filter((x) => x.id !== id);
      if (this.selectedId === id) {
        this.selectedId = this.scene.layers[0] ? this.scene.layers[0].id : null;
      }
      this.markDirty();
      this.renderAll();
    }

    renderStage() {
      const stage = document.getElementById('edCanvasStage');
      if (!stage || !this.scene) return;
      stage.style.transform = `scale(${this.zoom / 100})`;
      stage.className = 'ed-phone-stage bg-' + (this.scene.chromaKey ? 'chroma' : (this.scene.bgMode || 'club'));

      const safeEl = document.getElementById('edSafeZoneMask');
      if (safeEl) safeEl.classList.toggle('hidden', !this.safeZone);

      const box = document.getElementById('edWidgetsBox');
      if (!box) return;
      box.innerHTML = '';

      this.scene.layers.forEach((l) => {
        if (!l.visible) return;
        const el = document.createElement('div');
        el.className = 'ed-widget' + (l.id === this.selectedId ? ' selected' : '') + (l.locked ? ' locked' : '');
        el.style.left = l.x + '%';
        el.style.top = l.y + '%';
        el.style.width = l.w + '%';
        el.style.height = l.h + '%';
        el.style.zIndex = l.z || 10;
        el.style.borderRadius = ((l.style && l.style.radius) || 12) + 'px';
        el.style.opacity = ((l.style && l.style.opacity) ?? 100) / 100;

        el.innerHTML = `
          <div class="ed-w-tag">${this.esc(l.name)}</div>
          <div class="ed-w-body">${this.previewSummary(l)}</div>
          ${!l.locked ? '<div class="ed-resize-handle"></div>' : ''}
        `;

        el.addEventListener('mousedown', (e) => {
          e.stopPropagation();
          this.selectedId = l.id;
          this.renderLayerList();
          this.renderInspector();
          document.querySelectorAll('.ed-widget').forEach((w) => w.classList.remove('selected'));
          el.classList.add('selected');
          if (l.locked) return;
          const isResize = e.target.classList.contains('ed-resize-handle');
          const rect = stage.getBoundingClientRect();
          this.dragState = {
            layer: l,
            el,
            mode: isResize ? 'resize' : 'move',
            startX: e.clientX,
            startY: e.clientY,
            origX: l.x,
            origY: l.y,
            origW: l.w,
            origH: l.h,
            stageW: rect.width,
            stageH: rect.height
          };
        });
        box.appendChild(el);
      });
    }

    previewSummary(l) {
      switch (l.type) {
        case 'dance_floor': return 'Sàn nhảy 60FPS + Đèn Laser + DJ Booth';
        case 'welcome_card': return this.esc((l.content && l.content.template) || 'Welcome {user}');
        case 'gift_alert': return this.esc((l.content && l.content.template) || 'Alert Quà 3D');
        case 'chat_feed': return 'Minh: Quẩy lên!! • Linh: Hay quá';
        case 'top_podium': return '#1 Tuấn VIP • #2 Linh • #3 Minh';
        case 'goal_jar': return `Hũ: 0 / ${(l.content && l.content.target) || 5000} 💎`;
        case 'gift_challenge': return this.esc((l.content && l.content.label) || 'Thử thách Quà');
        default: return this.esc(l.name);
      }
    }

    bindGlobalEvents() {
      window.addEventListener('mousemove', (e) => {
        if (!this.dragState) return;
        const d = this.dragState;
        const dxPct = ((e.clientX - d.startX) / d.stageW) * 100;
        const dyPct = ((e.clientY - d.startY) / d.stageH) * 100;
        const snapX = document.getElementById('edSnapX');
        const snapY = document.getElementById('edSnapY');
        if (snapX) snapX.classList.add('hidden');
        if (snapY) snapY.classList.add('hidden');

        if (d.mode === 'move') {
          let nx = Math.max(0, Math.min(100 - d.origW, d.origX + dxPct));
          let ny = Math.max(0, Math.min(100 - d.origH, d.origY + dyPct));
          if (this.snapEnabled) {
            const cx = nx + d.origW / 2;
            const cy = ny + d.origH / 2;
            if (Math.abs(cx - 50) < 2.2) {
              nx = 50 - d.origW / 2;
              if (snapX) snapX.classList.remove('hidden');
            }
            if (Math.abs(cy - 50) < 2.2) {
              ny = 50 - d.origH / 2;
              if (snapY) snapY.classList.remove('hidden');
            }
          }
          d.layer.x = Math.round(nx * 10) / 10;
          d.layer.y = Math.round(ny * 10) / 10;
          d.el.style.left = d.layer.x + '%';
          d.el.style.top = d.layer.y + '%';
        } else {
          d.layer.w = Math.round(Math.max(15, Math.min(100 - d.origX, d.origW + dxPct)) * 10) / 10;
          d.layer.h = Math.round(Math.max(6, Math.min(100 - d.origY, d.origH + dyPct)) * 10) / 10;
          d.el.style.width = d.layer.w + '%';
          d.el.style.height = d.layer.h + '%';
        }
        this.renderInspectorNumbersOnly();
      });

      window.addEventListener('mouseup', () => {
        if (!this.dragState) return;
        this.dragState = null;
        const snapX = document.getElementById('edSnapX');
        const snapY = document.getElementById('edSnapY');
        if (snapX) snapX.classList.add('hidden');
        if (snapY) snapY.classList.add('hidden');
        this.markDirty();
      });

      window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          const pane = document.getElementById('view-overlay');
          if (pane && !pane.classList.contains('hidden')) {
            e.preventDefault();
            this.saveCurrent();
          }
        }
      });
    }

    renderInspectorNumbersOnly() {
      const l = this.selectedLayer();
      if (!l) return;
      const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      setVal('insX', l.x);
      setVal('insY', l.y);
      setVal('insW', l.w);
      setVal('insH', l.h);
    }

    renderInspector() {
      const box = document.getElementById('edInspectorBody');
      if (!box) return;
      const l = this.selectedLayer();
      if (!l) {
        box.innerHTML = '<div class="empty-note">Chọn một Layer để chỉnh thuộc tính</div>';
        return;
      }

      if (this.inspectorTab === 'content') {
        const hasTpl = l.content && typeof l.content.template === 'string';
        const hasLabel = l.content && typeof l.content.label === 'string';
        const hasTarget = l.content && typeof l.content.target === 'number';
        box.innerHTML = `
          <div class="ins-field"><label class="ins-lbl">Tên Layer</label>
            <input class="hw-input" id="insName" value="${this.esc(l.name)}" />
          </div>
          ${hasTpl ? `
            <div class="ins-field"><label class="ins-lbl">Mẫu nội dung</label>
              <input class="hw-input" id="insTpl" value="${this.esc(l.content.template)}" />
              <div class="token-row">
                ${['{user}', '{gift}', '{count}', '{coins}'].map((t) => `<button type="button" class="token-pill" data-tok="${t}">${t}</button>`).join('')}
              </div>
            </div>
          ` : ''}
          ${hasLabel ? `<div class="ins-field"><label class="ins-lbl">Nhãn hiển thị</label><input class="hw-input" id="insLabel" value="${this.esc(l.content.label)}" /></div>` : ''}
          ${hasTarget ? `<div class="ins-field"><label class="ins-lbl">Mục tiêu (Số)</label><input type="number" class="hw-input mono" id="insTarget" value="${l.content.target}" /></div>` : ''}
          <div class="ins-grid-2">
            <div class="ins-field"><label class="ins-lbl scrub" data-scrub="x">X (%)</label><input type="number" step="0.5" class="hw-input mono" id="insX" value="${l.x}" /></div>
            <div class="ins-field"><label class="ins-lbl scrub" data-scrub="y">Y (%)</label><input type="number" step="0.5" class="hw-input mono" id="insY" value="${l.y}" /></div>
            <div class="ins-field"><label class="ins-lbl scrub" data-scrub="w">W (%)</label><input type="number" step="0.5" class="hw-input mono" id="insW" value="${l.w}" /></div>
            <div class="ins-field"><label class="ins-lbl scrub" data-scrub="h">H (%)</label><input type="number" step="0.5" class="hw-input mono" id="insH" value="${l.h}" /></div>
          </div>
        `;
        box.querySelectorAll('.token-pill').forEach((p) => {
          p.addEventListener('click', () => {
            const inp = document.getElementById('insTpl');
            if (!inp) return;
            inp.value += (inp.value.endsWith(' ') || !inp.value ? '' : ' ') + p.dataset.tok;
            l.content.template = inp.value;
            this.markDirty();
            this.renderStage();
          });
        });
      } else if (this.inspectorTab === 'style') {
        const st = l.style || {};
        box.innerHTML = `
          <div class="ins-field"><label class="ins-lbl">Theme màu Cảnh</label>
            <div class="seg-3">
              ${['cyber', 'gold', 'violet'].map((th) => `<button type="button" class="seg-btn ${this.scene.theme === th ? 'active' : ''}" data-th="${th}">${th.toUpperCase()}</button>`).join('')}
            </div>
          </div>
          <div class="ins-field"><label class="ins-lbl scrub" data-scrub="radius">Bo góc (${st.radius ?? 14}px)</label>
            <input type="range" min="0" max="32" value="${st.radius ?? 14}" id="insRadius" class="hw-range" />
          </div>
          <div class="ins-field"><label class="ins-lbl scrub" data-scrub="glass">Độ mờ kính (${st.glass ?? 74}%)</label>
            <input type="range" min="10" max="100" value="${st.glass ?? 74}" id="insGlass" class="hw-range" />
          </div>
          <div class="ins-field"><label class="ins-lbl scrub" data-scrub="opacity">Opacity (${st.opacity ?? 100}%)</label>
            <input type="range" min="10" max="100" value="${st.opacity ?? 100}" id="insOpacity" class="hw-range" />
          </div>
          <label class="hw-toggle"><span>Performance Guard (tắt blur)</span><input type="checkbox" id="insPerfGuard" ${this.scene.performanceGuard ? 'checked' : ''} /></label>
        `;
        box.querySelectorAll('[data-th]').forEach((b) => {
          b.addEventListener('click', () => {
            this.scene.theme = b.dataset.th;
            this.markDirty();
            this.renderInspector();
            this.renderStage();
          });
        });
      } else {
        const ef = l.effect || {};
        box.innerHTML = `
          <div class="ins-field"><label class="ins-lbl">Hiệu ứng bay vào</label>
            <select class="hw-input" id="insInAnim">
              ${['fade', 'slide', 'zoom', 'bounce', 'glitch'].map((a) => `<option value="${a}" ${ef.inAnim === a ? 'selected' : ''}>${a.toUpperCase()}</option>`).join('')}
            </select>
          </div>
          <div class="ins-field"><label class="ins-lbl">Thời gian hiển thị (ms)</label>
            <input type="number" step="100" class="hw-input mono" id="insDur" value="${ef.durationMs ?? 3200}" />
          </div>
          <div class="ins-field"><label class="ins-lbl">Chuyển Cảnh (Scene Transition)</label>
            <select class="hw-input" id="insSceneTrans">
              <option value="fade" ${this.scene.transition === 'fade' ? 'selected' : ''}>Fade 300ms</option>
              <option value="cut" ${this.scene.transition === 'cut' ? 'selected' : ''}>Cut tức thì</option>
            </select>
          </div>
        `;
      }

      // Wire inputs
      const bind = (id, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => { fn(el); this.markDirty(); this.renderStage(); });
      };
      bind('insName', (el) => { l.name = el.value; this.renderLayerList(); });
      bind('insTpl', (el) => { l.content.template = el.value; });
      bind('insLabel', (el) => { l.content.label = el.value; });
      bind('insTarget', (el) => { l.content.target = Number(el.value) || 1; });
      bind('insX', (el) => { l.x = Number(el.value) || 0; });
      bind('insY', (el) => { l.y = Number(el.value) || 0; });
      bind('insW', (el) => { l.w = Math.max(10, Number(el.value) || 10); });
      bind('insH', (el) => { l.h = Math.max(5, Number(el.value) || 5); });
      bind('insRadius', (el) => { l.style.radius = Number(el.value); this.renderInspector(); });
      bind('insGlass', (el) => { l.style.glass = Number(el.value); this.renderInspector(); });
      bind('insOpacity', (el) => { l.style.opacity = Number(el.value); this.renderInspector(); });
      bind('insInAnim', (el) => { l.effect.inAnim = el.value; });
      bind('insDur', (el) => { l.effect.durationMs = Number(el.value) || 3000; });
      bind('insSceneTrans', (el) => { this.scene.transition = el.value; });

      const pg = document.getElementById('insPerfGuard');
      if (pg) pg.addEventListener('change', () => { this.scene.performanceGuard = pg.checked; this.markDirty(); });

      // Scrubbable labels
      box.querySelectorAll('.scrub').forEach((lbl) => {
        lbl.addEventListener('mousedown', (e) => {
          const prop = lbl.dataset.scrub;
          const startX = e.clientX;
          const startVal = Number(l[prop]) || 0;
          const onMove = (ev) => {
            const next = Math.max(0, Math.min(100, Math.round((startVal + (ev.clientX - startX) * 0.25) * 10) / 10));
            l[prop] = next;
            this.renderInspectorNumbersOnly();
            this.renderStage();
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            this.markDirty();
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        });
      });
    }

    esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
  }

  window.StudioOverlayEditor = StudioOverlayEditor;
})();
