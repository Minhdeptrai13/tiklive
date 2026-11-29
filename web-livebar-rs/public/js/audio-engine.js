/* TikLive Studio Pro — Web Audio 5-Channel Mixer, Auto-Ducking, Synth SFX & TTS Queue */
(() => {
  class BroadcastAudioEngine {
    constructor() {
      this.ctx = null;
      this.buses = {};
      this.analysers = {};
      this.mute = { master: false, bgm: false, tts: false, sfx: false, game: false };
      this.solo = null;
      this.vols = { master: 85, bgm: 45, tts: 90, sfx: 85, game: 75 };
      this.browserAudioEnabled = true;

      this.duck = { enabled: true, levelPct: 30, attackMs: 120, releaseMs: 800, active: false };
      this.duckTimer = null;
      this.bgmEl = null;
      this.bgmSource = null;

      // TTS Queue state
      this.ttsConfig = {
        enabled: true, outputTarget: 'browser', voiceLang: 'vi-VN', rate: 1.08, pitch: 1.0,
        volume: 90, maxChars: 160, userCooldownSec: 8, ignoreCommands: true,
        ignoreStreamer: true, collapseRepeats: true, template: '{user} nói: {text}', dictionary: []
      };
      this.ttsQueue = [];
      this.ttsSpeaking = null;
      this.ttsPaused = false;
      this.userCooldowns = new Map();
      this.blockedUsers = new Set();
      this.onTtsChange = null;
      this.onMeterFrame = null;
    }

    ensureCtx() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return this.ctx;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      this.ctx = ctx;

      const makeBus = (name, dest) => {
        const gain = ctx.createGain();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        gain.connect(analyser);
        analyser.connect(dest);
        this.buses[name] = gain;
        this.analysers[name] = analyser;
        return gain;
      };

      const master = makeBus('master', ctx.destination);
      makeBus('bgm', master);
      makeBus('tts', master);
      makeBus('sfx', master);
      makeBus('game', master);
      this.duckBus = ctx.createGain();
      this.duckBus.gain.value = 1;
      this.duckBus.connect(this.buses.bgm);

      this.applyGains();
      this.startMeters();
      return ctx;
    }

    applyConfig(sounds, tts) {
      if (sounds) {
        this.vols.master = sounds.masterVol ?? 85;
        this.vols.bgm = sounds.bgmVol ?? 45;
        this.vols.tts = sounds.ttsVol ?? 90;
        this.vols.sfx = sounds.sfxVol ?? 85;
        this.vols.game = sounds.gameVol ?? 75;
        this.duck.enabled = sounds.duckingEnabled !== false;
        this.duck.levelPct = sounds.duckLevelPct ?? 30;
        this.duck.attackMs = sounds.duckAttackMs ?? 120;
        this.duck.releaseMs = sounds.duckReleaseMs ?? 800;
        if (typeof sounds.bgmUrl === 'string' && this.bgmEl && this.bgmEl.src !== sounds.bgmUrl) {
          this.setBgmSource(sounds.bgmUrl);
        }
        this.applyGains();
      }
      if (tts) {
        this.ttsConfig = Object.assign({}, this.ttsConfig, tts);
      }
    }

    setChannelVol(ch, val) {
      this.vols[ch] = Math.max(0, Math.min(100, Number(val) || 0));
      this.applyGains();
    }

    toggleMute(ch) {
      this.mute[ch] = !this.mute[ch];
      this.applyGains();
      return this.mute[ch];
    }

    toggleSolo(ch) {
      this.solo = this.solo === ch ? null : ch;
      this.applyGains();
      return this.solo;
    }

    setBrowserAudio(enabled) {
      this.browserAudioEnabled = !!enabled;
      if (!enabled && window.speechSynthesis) window.speechSynthesis.cancel();
      this.applyGains();
    }

    applyGains() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const mGain = (this.browserAudioEnabled && !this.mute.master) ? this.vols.master / 100 : 0;
      this.buses.master.gain.setTargetAtTime(mGain, now, 0.02);

      ['bgm', 'tts', 'sfx', 'game'].forEach((ch) => {
        const isMuted = this.mute[ch] || (this.solo && this.solo !== ch);
        const target = isMuted ? 0 : (this.vols[ch] / 100);
        this.buses[ch].gain.setTargetAtTime(target, now, 0.02);
      });
    }

    triggerDuck(holdMs = 1400) {
      if (!this.duck.enabled || !this.ctx || !this.duckBus) return;
      const now = this.ctx.currentTime;
      const low = Math.max(0.05, Math.min(1, this.duck.levelPct / 100));
      const atk = Math.max(0.03, this.duck.attackMs / 1000);
      const rel = Math.max(0.1, this.duck.releaseMs / 1000);

      this.duckBus.gain.cancelScheduledValues(now);
      this.duckBus.gain.setTargetAtTime(low, now, atk);
      this.duck.active = true;

      clearTimeout(this.duckTimer);
      this.duckTimer = setTimeout(() => {
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        this.duckBus.gain.setTargetAtTime(1, t, rel);
        this.duck.active = false;
      }, holdMs);
    }

    setBgmSource(url) {
      if (!url) {
        if (this.bgmEl) this.bgmEl.pause();
        return;
      }
      const ctx = this.ensureCtx();
      if (!this.bgmEl) {
        this.bgmEl = new Audio();
        this.bgmEl.crossOrigin = 'anonymous';
        this.bgmEl.loop = true;
        if (ctx) {
          this.bgmSource = ctx.createMediaElementSource(this.bgmEl);
          this.bgmSource.connect(this.duckBus);
        }
      }
      this.bgmEl.src = url;
      this.bgmEl.play().catch(() => {});
    }

    playBgmToggle() {
      this.ensureCtx();
      if (!this.bgmEl || !this.bgmEl.src) return false;
      if (this.bgmEl.paused) {
        this.bgmEl.play().catch(() => {});
        return true;
      } else {
        this.bgmEl.pause();
        return false;
      }
    }

    playSound(preset = 'chime_neon', customUrl = '', busName = 'sfx', volPct = 85) {
      if (!this.browserAudioEnabled) return;
      const ctx = this.ensureCtx();
      if (!ctx) return;

      if (busName === 'sfx' && (preset === 'bass_drop' || preset === 'airhorn')) {
        this.triggerDuck(1500);
      }

      if (customUrl && /^https?:\/\/|^data:audio\//.test(customUrl)) {
        const audio = new Audio(customUrl);
        audio.crossOrigin = 'anonymous';
        audio.volume = Math.max(0, Math.min(1, volPct / 100)) * (this.vols[busName] / 100) * (this.vols.master / 100);
        audio.play().catch(() => this.playSynth(preset, busName, volPct));
        return;
      }
      this.playSynth(preset, busName, volPct);
    }

    playSynth(preset, busName = 'sfx', volPct = 85) {
      const ctx = this.ensureCtx();
      if (!ctx) return;
      const bus = this.buses[busName] || this.buses.sfx;
      const gain = ctx.createGain();
      const amp = Math.max(0.05, Math.min(0.6, (volPct / 100) * 0.35));
      const now = ctx.currentTime;
      gain.connect(bus);

      const osc = (type, f1, f2, dur, delay = 0) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f1, now + delay);
        if (f2 !== f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), now + delay + dur);
        g.gain.setValueAtTime(0.001, now + delay);
        g.gain.linearRampToValueAtTime(amp, now + delay + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
        o.connect(g);
        g.connect(gain);
        o.start(now + delay);
        o.stop(now + delay + dur + 0.02);
      };

      switch (preset) {
        case 'chime_neon':
          osc('sine', 587.3, 587.3, 0.16, 0);
          osc('triangle', 880, 1174.6, 0.28, 0.09);
          break;
        case 'coin_pop':
          osc('sine', 987.7, 1318.5, 0.18, 0);
          osc('sine', 1318.5, 1568, 0.22, 0.07);
          break;
        case 'bass_drop':
          osc('sawtooth', 160, 42, 0.65, 0);
          osc('triangle', 523.25, 1046.5, 0.35, 0.05);
          break;
        case 'airhorn':
          osc('sawtooth', 440, 435, 0.45, 0);
          osc('sawtooth', 554.37, 548, 0.45, 0);
          break;
        case 'whoosh':
          osc('triangle', 220, 780, 0.22, 0);
          break;
        case 'level_up':
          osc('square', 440, 440, 0.1, 0);
          osc('square', 554.37, 554.37, 0.1, 0.09);
          osc('square', 659.25, 880, 0.25, 0.18);
          break;
        case 'bubble_soft':
          osc('sine', 420, 760, 0.09, 0);
          break;
        default:
          osc('sine', 660, 660, 0.07, 0);
      }
    }

    /* ── TTS Processing & Queue ── */
    normalizeText(raw, userNick) {
      let txt = String(raw || '').trim();
      if (!txt) return '';
      if (this.ttsConfig.collapseRepeats) {
        txt = txt.replace(/(.)\1{2,}/gi, '$1$1');
      }
      const dict = Array.isArray(this.ttsConfig.dictionary) ? this.ttsConfig.dictionary : [];
      dict.forEach((item) => {
        if (!item.from) return;
        const esc = item.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`\\b${esc}\\b`, 'gi');
        txt = txt.replace(re, item.to || '');
      });
      txt = txt.slice(0, this.ttsConfig.maxChars || 160);
      const tpl = this.ttsConfig.template || '{user} nói: {text}';
      return tpl.replace(/\{user\}/g, userNick || 'Khách').replace(/\{text\}/g, txt);
    }

    enqueueChatTTS(user, comment, hostUsername = '', force = false) {
      if (!force && !this.ttsConfig.enabled) return;
      if (!this.browserAudioEnabled && this.ttsConfig.outputTarget === 'browser') return;

      const uid = (user && (user.uniqueId || user.id || user.nickname)) || 'guest';
      const nick = (user && (user.nickname || user.uniqueId)) || 'Khách';
      if (!force) {
        if (this.blockedUsers.has(uid)) return;
        if (this.ttsConfig.ignoreStreamer && hostUsername && uid.toLowerCase() === hostUsername.toLowerCase()) return;
        if (this.ttsConfig.ignoreCommands && /^[!/]/.test(String(comment || '').trim())) return;

        const now = Date.now();
        const cdMs = (this.ttsConfig.userCooldownSec || 0) * 1000;
        const prev = this.userCooldowns.get(uid) || 0;
        if (now - prev < cdMs) return;
        this.userCooldowns.set(uid, now);
      }

      const spoken = force ? String(comment || '') : this.normalizeText(comment, nick);
      if (!spoken.trim()) return;
      if (this.ttsQueue.length >= 16) this.ttsQueue.shift();
      this.ttsQueue.push({ id: Date.now() + Math.random(), user: nick, uid, text: spoken });
      this.notifyTts();
      if (!this.ttsSpeaking && !this.ttsPaused) this.pumpTts();
    }

    enqueueDirectTTS(text, userNick = 'Hệ thống') {
      if (!text || !this.browserAudioEnabled) return;
      this.ttsQueue.push({ id: Date.now() + Math.random(), user: userNick, uid: 'sys', text });
      this.notifyTts();
      if (!this.ttsSpeaking && !this.ttsPaused) this.pumpTts();
    }

    pumpTts() {
      if (this.ttsPaused || this.ttsSpeaking || !this.ttsQueue.length) return;

      const item = this.ttsQueue.shift();
      this.ttsSpeaking = item;
      this.notifyTts();
      this.triggerDuck(3400);

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        this.ttsAudio = null;
        this.ttsSpeaking = null;
        this.notifyTts();
        if (!this.ttsPaused) setTimeout(() => this.pumpTts(), 150);
      };

      // Primary: Fluent Neural Vietnamese Voice streamed cleanly through /api/tts
      const lang = (this.ttsConfig.voiceLang || 'vi-VN').split('-')[0] || 'vi';
      const audio = new Audio(`/api/tts?tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(item.text)}`);
      this.ttsAudio = audio;
      audio.volume = Math.max(0, Math.min(1, (this.vols.tts / 100) * (this.vols.master / 100)));
      audio.playbackRate = Math.max(0.85, Math.min(1.45, Number(this.ttsConfig.rate) || 1.08));
      audio.onended = finish;
      audio.onerror = () => {
        // Fallback: Best available Natural/Online browser speechSynthesis voice
        this.ttsAudio = null;
        if (!('speechSynthesis' in window)) return finish();
        const u = new SpeechSynthesisUtterance(item.text);
        u.lang = this.ttsConfig.voiceLang || 'vi-VN';
        u.rate = Number(this.ttsConfig.rate) || 1.05;
        u.pitch = Number(this.ttsConfig.pitch) || 1.0;
        u.volume = Math.max(0, Math.min(1, (this.vols.tts / 100) * (this.vols.master / 100)));
        const voices = window.speechSynthesis.getVoices();
        const match =
          voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('vi') && /natural|online|hoaimy|namminh|google/i.test(v.name)) ||
          voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('vi'));
        if (match) u.voice = match;
        u.onend = finish;
        u.onerror = finish;
        window.speechSynthesis.speak(u);
      };
      audio.play().catch(audio.onerror);
    }

    stopCurrentTtsAudio() {
      if (this.ttsAudio) {
        try { this.ttsAudio.pause(); this.ttsAudio.src = ''; } catch {}
        this.ttsAudio = null;
      }
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    }

    skipTts() {
      this.stopCurrentTtsAudio();
      this.ttsSpeaking = null;
      this.notifyTts();
      if (!this.ttsPaused) this.pumpTts();
    }

    togglePauseTts() {
      this.ttsPaused = !this.ttsPaused;
      if (this.ttsPaused) this.stopCurrentTtsAudio();
      if (!this.ttsPaused) this.pumpTts();
      this.notifyTts();
      return this.ttsPaused;
    }

    clearTtsQueue() {
      this.ttsQueue = [];
      this.stopCurrentTtsAudio();
      this.ttsSpeaking = null;
      this.notifyTts();
    }

    panicStop() {
      this.clearTtsQueue();
      if (this.bgmEl) this.bgmEl.pause();
    }

    blockTtsUser(uid) {
      if (uid) this.blockedUsers.add(uid);
    }

    notifyTts() {
      if (typeof this.onTtsChange === 'function') {
        this.onTtsChange({ speaking: this.ttsSpeaking, queue: this.ttsQueue.slice(), paused: this.ttsPaused });
      }
    }

    startMeters() {
      const levels = {};
      const buf = new Uint8Array(32);
      const tick = () => {
        if (this.ctx && typeof this.onMeterFrame === 'function') {
          Object.keys(this.analysers).forEach((k) => {
            this.analysers[k].getByteFrequencyData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += buf[i];
            levels[k] = Math.min(100, Math.round((sum / buf.length / 255) * 145));
          });
          this.onMeterFrame(levels, this.duck.active);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  window.TikLiveAudio = new BroadcastAudioEngine();
})();
