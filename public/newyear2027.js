/* Pi Rank — New Year 2027 Modular Event Engine (Countdown, 12 AM Fireworks & Candle Banner, Whole-App Decor, NY Gifts & NYE Badges) */
(function (global) {
  "use strict";

  const NY_STORE_ID = "pirank_ny2027_v1";
  const TARGET_TS = new Date(2027, 0, 1, 0, 0, 0, 0).getTime();

  const NY_GIFTS = [
    {
      id: "ny-sparkler",
      name: "2027 Sparkler",
      desc: "Clean syntax and steady focus for the new year.",
      svg: '<svg viewBox="0 0 36 36" fill="none"><line x1="10" y1="28" x2="21" y2="17" stroke="#94a3b8" stroke-width="2.1" stroke-linecap="round"/><path d="M22 6v7M22 19v5M13 15h5M26 15h5M16 9l3.5 3.5M24.5 17.5L28 21M28 9l-3.5 3.5" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"/><circle cx="22" cy="15" r="2.8" fill="#fef08a"/></svg>',
    },
    {
      id: "ny-cake",
      name: "2027 Cake",
      desc: "Two-tier New Year cake with lit candles.",
      svg: '<svg viewBox="0 0 36 36" fill="none"><rect x="7" y="19" width="22" height="10" rx="3" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.5"/><rect x="10" y="13" width="16" height="7" rx="2.5" fill="#fde68a" stroke="#d97706" stroke-width="1.4"/><path d="M7 22q3.5 2.4 7 0t7 0 8 0" stroke="#f59e0b" stroke-width="1.5" fill="none"/><line x1="14" y1="8.5" x2="14" y2="13" stroke="#ef4444" stroke-width="1.7" stroke-linecap="round"/><line x1="18" y1="7.5" x2="18" y2="13" stroke="#0071e3" stroke-width="1.7" stroke-linecap="round"/><line x1="22" y1="8.5" x2="22" y2="13" stroke="#a855f7" stroke-width="1.7" stroke-linecap="round"/><circle cx="14" cy="6.6" r="1.4" fill="#fbbf24"/><circle cx="18" cy="5.6" r="1.5" fill="#fef08a"/><circle cx="22" cy="6.6" r="1.4" fill="#fbbf24"/></svg>',
    },
    {
      id: "ny-lantern",
      name: "Light Candle Lantern",
      desc: "Warm sky lantern released at 12:00 AM.",
      svg: '<svg viewBox="0 0 36 36" fill="none"><path d="M11 10c0-3 3.2-5 7-5s7 2 7 5l-2 14H13l-2-14Z" fill="#fde68a" stroke="#d97706" stroke-width="1.5" stroke-linejoin="round"/><ellipse cx="18" cy="24" rx="5" ry="1.7" fill="#92400e"/><circle cx="18" cy="18" r="2.8" fill="#fef08a"/><path d="M18 13.5c1.2 1.8 1.4 3.4 0 4.8-1.4-1.4-1.2-3 0-4.8Z" fill="#f97316"/></svg>',
    },
    {
      id: "ny-firework",
      name: "Midnight Shell",
      desc: "12:00 AM firework burst collectible.",
      svg: '<svg viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="2.5" fill="#fef08a"/><path d="M18 5v6M18 25v6M5 18h6M25 18h6M8.8 8.8l4.2 4.2M23 23l4.2 4.2M27.2 8.8L23 13M13 23l-4.2 4.2" stroke="#f59e0b" stroke-width="1.9" stroke-linecap="round"/><circle cx="18" cy="4.5" r="1.3" fill="#38bdf8"/><circle cx="31.5" cy="18" r="1.3" fill="#f43f5e"/><circle cx="18" cy="31.5" r="1.3" fill="#a855f7"/><circle cx="4.5" cy="18" r="1.3" fill="#38bdf8"/></svg>',
    },
    {
      id: "ny-toast",
      name: "Midnight Flute",
      desc: "Celebrating another year of consistent coding.",
      svg: '<svg viewBox="0 0 36 36" fill="none"><path d="M12 7h12l-1.8 10.5A4.2 4.2 0 0 1 18 21a4.2 4.2 0 0 1-4.2-3.5L12 7Z" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.5" stroke-linejoin="round"/><line x1="18" y1="21" x2="18" y2="29" stroke="#d97706" stroke-width="1.7" stroke-linecap="round"/><line x1="13" y1="29" x2="23" y2="29" stroke="#d97706" stroke-width="1.7" stroke-linecap="round"/></svg>',
    },
    {
      id: "ny-key",
      name: "2027 Code Key",
      desc: "Seasonal collectible unlocked during New Year 2027.",
      svg: '<svg viewBox="0 0 36 36" fill="none"><circle cx="13" cy="18" r="5.5" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.9"/><circle cx="13" cy="18" r="1.9" fill="#d97706"/><path d="M18.5 18H30M26 18v4M29.5 18v3" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"/></svg>',
    },
  ];

  const TREE_SVG = '<svg class="ny27-tree-svg" viewBox="0 0 44 52" fill="none" aria-hidden="true"><polygon points="22,3 23.6,7.2 28,7.5 24.6,10.2 25.8,14.5 22,12 18.2,14.5 19.4,10.2 16,7.5 20.4,7.2" fill="#fbbf24"/><polygon points="22,11 11,26 33,26" fill="#0f766e" fill-opacity="0.88"/><polygon points="22,19 8,37 36,37" fill="#115e59" fill-opacity="0.92"/><polygon points="22,27 5,45 39,45" fill="#134e4a"/><rect x="19.5" y="45" width="5" height="6" rx="1.2" fill="#78350f"/><circle class="ny27-twinkle" cx="18" cy="22" r="1.7" fill="#fef08a"/><circle class="ny27-twinkle d2" cx="26" cy="25" r="1.6" fill="#93c5fd"/><circle class="ny27-twinkle d3" cx="15" cy="34" r="1.8" fill="#fbbf24"/><circle class="ny27-twinkle" cx="27" cy="35" r="1.6" fill="#f9a8d4"/><circle class="ny27-twinkle d2" cx="21" cy="41" r="1.7" fill="#fef08a"/></svg>';
  const CAKE_SVG = '<svg class="ny27-cake-svg" viewBox="0 0 56 52" fill="none" aria-hidden="true"><rect x="8" y="29" width="40" height="16" rx="4.5" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.5"/><rect x="14" y="19" width="28" height="11" rx="3.5" fill="#fde68a" stroke="#d97706" stroke-width="1.4"/><path d="M8 34q5 3.2 10 0t10 0 10 0 10 0" stroke="#f59e0b" stroke-width="1.5" fill="none"/><text x="28" y="41.5" text-anchor="middle" font-size="8.5" font-weight="800" fill="#92400e" font-family="-apple-system,BlinkMacSystemFont,\'SF Pro Display\',sans-serif">2027</text><line x1="20" y1="12" x2="20" y2="19" stroke="#ef4444" stroke-width="1.9" stroke-linecap="round"/><line x1="28" y1="10.5" x2="28" y2="19" stroke="#0071e3" stroke-width="1.9" stroke-linecap="round"/><line x1="36" y1="12" x2="36" y2="19" stroke="#a855f7" stroke-width="1.9" stroke-linecap="round"/><ellipse class="ny27-flame" cx="20" cy="9.2" rx="1.7" ry="2.7" fill="#fbbf24"/><ellipse class="ny27-flame d2" cx="28" cy="7.6" rx="1.9" ry="3" fill="#fef08a"/><ellipse class="ny27-flame d3" cx="36" cy="9.2" rx="1.7" ry="2.7" fill="#fbbf24"/></svg>';

  function _readState() {
    try {
      const raw = localStorage.getItem(NY_STORE_ID);
      const o = raw ? JSON.parse(raw) : {};
      return {
        afterMidnight: Boolean(o.afterMidnight),
        blastSeen: Boolean(o.blastSeen),
        solves: Number(o.solves || 0),
        gifts: (o.gifts && typeof o.gifts === "object") ? o.gifts : {},
        bannerDismissed: Boolean(o.bannerDismissed),
      };
    } catch (_) {
      return { afterMidnight: false, blastSeen: false, solves: 0, gifts: {}, bannerDismissed: false };
    }
  }
  function _writeState(st) {
    try { localStorage.setItem(NY_STORE_ID, JSON.stringify(st)); } catch (_) {}
  }
  const _pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, "0");
  const _uniqGifts = (g) => NY_GIFTS.filter((x) => Number((g || {})[x.id] || 0) > 0).length;
  const _isNaturally2027 = () => Date.now() >= TARGET_TS;
  const _isAfterMidnight = () => _isNaturally2027();

  function _formatRem(ms) {
    if (ms <= 0) return { d: 0, h: 0, m: 0, s: 0, short: "2027" };
    const sec = Math.floor(ms / 1000);
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const short = d > 0 ? `${d}d ${_pad2(h)}h ${_pad2(m)}m ${_pad2(s)}s` : `${_pad2(h)}h ${_pad2(m)}m ${_pad2(s)}s`;
    return { d, h, m, s, short };
  }

  function _ensureAppDecor() {
    // 1. All 4 Sides Festive Light Frame (Top, Bottom, Left, Right)
    if (!document.getElementById("ny27-four-sides")) {
      const frame = document.createElement("div");
      frame.id = "ny27-four-sides";
      frame.className = "ny27-four-sides";
      frame.setAttribute("aria-hidden", "true");
      const bulbColors = ["cyan", "blue", "violet", "purple"];
      const miniCakeSvg = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none"><rect x="2.5" y="8" width="11" height="5.5" rx="1.6" fill="#c4b5fd" stroke="#6d28d9" stroke-width="1.3"/><path d="M2.5 10.2q2.7 1.4 5.5 0t5.5 0" stroke="#0284c7" stroke-width="1.3" fill="none"/><line x1="8" y1="4.2" x2="8" y2="8" stroke="#1d4ed8" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="2.8" r="1.4" fill="#f59e0b"/></svg>';
      const mkBulbs = (n, offset) => Array.from({ length: n }, (_, i) => {
        const bd = (((i + offset) % 10) * 0.18).toFixed(2);
        if (i % 4 === 2) {
          return `<span class="ny27-mini-cake" style="--bd:${bd}s">${miniCakeSvg}</span>`;
        }
        const cls = bulbColors[(i + offset) % 4];
        return `<span class="ny27-bulb ${cls}" style="--bd:${bd}s"></span>`;
      }).join("");
      frame.innerHTML = `<div class="ny27-edge ny27-edge-top">${mkBulbs(16, 0)}</div>`;
      document.body.appendChild(frame);
    }



  }

  function _updateEdgeTopOffset() {
    const frame = document.getElementById("ny27-four-sides");
    if (!frame) return;
    const tb = document.querySelector(".topbar");
    const isAuthVisible = !!document.querySelector(".auth-wrap:not(.hidden)");
    let topPx = 0;
    if (!isAuthVisible && tb) {
      const rect = tb.getBoundingClientRect();
      if (rect.height > 0) topPx = Math.round(rect.bottom);
    }
    frame.style.setProperty("--ny27-top", `${topPx}px`);
  }

  function _syncEnvironment() {
    document.body.classList.toggle("ny2027-after-midnight", _isAfterMidnight());
    _ensureAppDecor();
    _updateEdgeTopOffset();
  }

  function _getAudioBus() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      const ctx = window._tgAudioCtx || new Ctx();
      window._tgAudioCtx = ctx;
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      if (!ctx._nyComp) {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-10, ctx.currentTime);
        comp.knee.setValueAtTime(12, ctx.currentTime);
        comp.ratio.setValueAtTime(6, ctx.currentTime);
        comp.attack.setValueAtTime(0.003, ctx.currentTime);
        comp.release.setValueAtTime(0.18, ctx.currentTime);
        comp.connect(ctx.destination);
        ctx._nyComp = comp;
      }
      return { ctx, out: ctx._nyComp };
    } catch (_) { return null; }
  }

  function _playFireworkBoom(intensity = 1.0) {
    try {
      const bus = _getAudioBus();
      if (!bus || bus.ctx.state !== "running") return;
      const { ctx, out } = bus;
      const now = ctx.currentTime;

      // 1. Deep punchy sub-bass cracker boom
      const boom = ctx.createOscillator();
      const bg = ctx.createGain();
      boom.type = "sine";
      boom.frequency.setValueAtTime(145 + Math.random() * 35, now);
      boom.frequency.exponentialRampToValueAtTime(34, now + 0.34);
      bg.gain.setValueAtTime(0.001, now);
      bg.gain.linearRampToValueAtTime(Math.min(0.95, 0.82 * intensity), now + 0.008);
      bg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      boom.connect(bg); bg.connect(out);
      boom.start(now); boom.stop(now + 0.4);

      // 2. Loud explosive white-noise shell crack
      const nLen = Math.floor(ctx.sampleRate * 0.28);
      const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
      const nd = nBuf.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (nLen * 0.22));
      const nSrc = ctx.createBufferSource(); nSrc.buffer = nBuf;
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(2400 + Math.random() * 1400, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(Math.min(0.95, 0.85 * intensity), now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      nSrc.connect(lp); lp.connect(ng); ng.connect(out);
      nSrc.start(now);

      // 3. Rapid crackling spark pops (4-6 sharp snaps after burst)
      const snaps = 4 + Math.floor(Math.random() * 3);
      for (let k = 0; k < snaps; k++) {
        const off = 0.06 + k * 0.055 + Math.random() * 0.04;
        const cLen = Math.floor(ctx.sampleRate * 0.045);
        const cBuf = ctx.createBuffer(1, cLen, ctx.sampleRate);
        const cd = cBuf.getChannelData(0);
        for (let i = 0; i < cLen; i++) cd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (cLen * 0.16));
        const cSrc = ctx.createBufferSource(); cSrc.buffer = cBuf;
        const hp = ctx.createBiquadFilter(); hp.type = "bandpass"; hp.frequency.setValueAtTime(1800 + Math.random() * 2600, now + off);
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.58 * intensity, now + off);
        cg.gain.exponentialRampToValueAtTime(0.001, now + off + 0.045);
        cSrc.connect(hp); hp.connect(cg); cg.connect(out);
        cSrc.start(now + off);
      }
    } catch (_) {}
  }

  let _realCrackerAudio = null;
  function _getRealCrackerAudio() {
    if (!_realCrackerAudio) {
      _realCrackerAudio = new Audio("/fireworks-2027.mp3?v=20261226ny13");
      _realCrackerAudio.preload = "auto";
      _realCrackerAudio.volume = 1.0;
    }
    return _realCrackerAudio;
  }

  function _playMidnightAudio() {
    try {
      const a = _getRealCrackerAudio();
      a.currentTime = 0;
      a.volume = 1.0;
      const p = a.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => { _playFireworkBoom(1.0); });
      }
    } catch (_) {
      _playFireworkBoom(1.0);
    }
  }

  let _fwRaf = 0, _fwTimer = 0;
  function _stopFireworks() {
    if (_fwRaf) { cancelAnimationFrame(_fwRaf); _fwRaf = 0; }
    if (_fwTimer) { clearTimeout(_fwTimer); _fwTimer = 0; }
    document.getElementById("ny27-fireworks-canvas")?.remove();
  }

  function _launchFireworks(durationMs = 10500, onComplete = null) {
    _stopFireworks();
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cv = document.createElement("canvas");
    cv.id = "ny27-fireworks-canvas";
    cv.className = "ny27-fireworks-canvas";
    cv.setAttribute("aria-hidden", "true");
    document.body.appendChild(cv);
    const ctx = cv.getContext("2d", { alpha: true });
    if (!ctx) { cv.remove(); return; }
    const W = window.innerWidth, H = window.innerHeight;
    const isMob = W <= 768;
    const dpr = Math.min(window.devicePixelRatio || 1, isMob ? 1.25 : 1.75);
    cv.width = Math.floor(W * dpr); cv.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pals = [
      ["#fef08a", "#fbbf24", "#f59e0b", "#ffffff"],
      ["#38bdf8", "#00d2ff", "#bae6fd", "#ffffff"],
      ["#f472b6", "#fb7185", "#fde047", "#ffffff"],
      ["#a78bfa", "#38bdf8", "#fbbf24", "#ffffff"],
    ];
    const rockets = [], sparks = [], rings = [];
    const explode = (x, y, pal) => {
      rings.push({ x, y, r: 8, maxR: isMob ? 90 : 150, a: 0.72, col: pal[0] });
      const count = isMob ? 42 : 76;
      for (let i = 0; i < count; i++) {
        const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.14;
        const spd = 2.1 + Math.random() * (isMob ? 5.5 : 7.6);
        sparks.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, drag: 0.968 + Math.random() * 0.015, grav: 0.055, a: 1, dec: 0.011 + Math.random() * 0.012, sz: 1.5 + Math.random() * 2.2, col: pal[i % pal.length], crk: i % 6 === 0 });
      }
    };
    const spawn = (x) => {
      const pal = pals[Math.floor(Math.random() * pals.length)];
      rockets.push({ x: typeof x === "number" ? x : W * (0.14 + Math.random() * 0.72), y: H + 12, vx: (Math.random() - 0.5) * 2.2, vy: -(9.5 + Math.random() * 4.5), ty: H * (0.16 + Math.random() * 0.34), pal });
    };
    spawn(W * 0.24); spawn(W * 0.5); spawn(W * 0.76);
    const t0 = performance.now(); let last = t0;
    const frame = (ts) => {
      const el = ts - t0;
      if (el > durationMs && !sparks.length && !rockets.length) {
        _stopFireworks();
        if (typeof onComplete === "function") { const cb = onComplete; onComplete = null; cb(); }
        return;
      }
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "lighter";
      if (el < durationMs - 2200 && ts - last > (isMob ? 660 : 460)) {
        last = ts; spawn(); if (!isMob && Math.random() < 0.45) spawn();
      }
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i]; r.x += r.vx; r.y += r.vy; r.vy += 0.09;
        ctx.beginPath(); ctx.arc(r.x, r.y, 2.4, 0, Math.PI * 2); ctx.fillStyle = r.pal[0]; ctx.fill();
        if (r.y <= r.ty || r.vy >= -1.2) { explode(r.x, r.y, r.pal); rockets.splice(i, 1); }
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        const rg = rings[i]; rg.r += (rg.maxR - rg.r) * 0.14; rg.a *= 0.88;
        ctx.beginPath(); ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2); ctx.strokeStyle = rg.col; ctx.globalAlpha = Math.max(0, rg.a); ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1;
        if (rg.a < 0.04) rings.splice(i, 1);
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i]; p.vx *= p.drag; p.vy = p.vy * p.drag + p.grav; p.x += p.vx; p.y += p.vy; p.a -= p.dec;
        if (p.a <= 0.02) { sparks.splice(i, 1); continue; }
        ctx.globalAlpha = Math.max(0, p.a * (p.crk ? (Math.random() > 0.35 ? 1 : 0.2) : 1));
        ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(p.x, p.y, p.sz, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      _fwRaf = requestAnimationFrame(frame);
    };
    _fwRaf = requestAnimationFrame(frame);
    _fwTimer = setTimeout(() => {
      _stopFireworks();
      if (typeof onComplete === "function") { const cb = onComplete; onComplete = null; cb(); }
    }, durationMs + 2200);
  }

  function _launchCandleBanner() {
    document.getElementById("ny27-lantern-stage")?.remove();
    const stage = document.createElement("div");
    stage.id = "ny27-lantern-stage";
    stage.className = "ny27-lantern-stage";
    stage.setAttribute("aria-hidden", "true");
    stage.innerHTML = `<div class="ny27-lantern-group">
      <svg viewBox="0 0 640 132" width="580" height="120" fill="none" style="overflow:visible;">
        <defs>
          <linearGradient id="ny27-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1d1d1f" stop-opacity="0.94"/><stop offset="100%" stop-color="#111827" stop-opacity="0.94"/></linearGradient>
          <linearGradient id="ny27-gd" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#fde047"/><stop offset="50%" stop-color="#fbbf24"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient>
          <radialGradient id="ny27-gl" cx="50%" cy="55%" r="50%"><stop offset="0%" stop-color="#fef08a" stop-opacity="0.92"/><stop offset="55%" stop-color="#f59e0b" stop-opacity="0.48"/><stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/></radialGradient>
        </defs>
        <g class="ny27-lantern-bob"><circle cx="132" cy="30" r="24" fill="url(#ny27-gl)"/><path d="M119 18c0-5 5.8-8 13-8s13 3 13 8l-3.2 22h-19.6L119 18Z" fill="#fde68a" stroke="#f59e0b" stroke-width="1.5"/><ellipse cx="132" cy="40" rx="9.8" ry="2.6" fill="#92400e"/><path class="ny27-flame" d="M132 23c2.4 3.5 2.6 6.6 0 9.2-2.6-2.6-2.4-5.7 0-9.2Z" fill="#f97316"/><line x1="126" y1="42" x2="132" y2="66" stroke="#fbbf24" stroke-width="1.2" stroke-dasharray="3 2"/><line x1="138" y1="42" x2="148" y2="66" stroke="#fbbf24" stroke-width="1.2" stroke-dasharray="3 2"/></g>
        <g class="ny27-lantern-bob d2"><circle cx="320" cy="22" r="26" fill="url(#ny27-gl)"/><path d="M306 11c0-5.2 6.2-8.2 14-8.2s14 3 14 8.2l-3.5 23h-21L306 11Z" fill="#fef3c7" stroke="#fbbf24" stroke-width="1.6"/><ellipse cx="320" cy="34" rx="10.5" ry="2.8" fill="#92400e"/><path class="ny27-flame d2" d="M320 16c2.6 3.8 2.8 7 0 9.8-2.8-2.8-2.6-6 0-9.8Z" fill="#f97316"/><line x1="320" y1="36" x2="320" y2="66" stroke="#fde047" stroke-width="1.3" stroke-dasharray="3 2"/></g>
        <g class="ny27-lantern-bob d3"><circle cx="508" cy="30" r="24" fill="url(#ny27-gl)"/><path d="M495 18c0-5 5.8-8 13-8s13 3 13 8l-3.2 22h-19.6L495 18Z" fill="#fde68a" stroke="#f59e0b" stroke-width="1.5"/><ellipse cx="508" cy="40" rx="9.8" ry="2.6" fill="#92400e"/><path class="ny27-flame d3" d="M508 23c2.4 3.5 2.6 6.6 0 9.2-2.6-2.6-2.4-5.7 0-9.2Z" fill="#f97316"/><line x1="502" y1="42" x2="492" y2="66" stroke="#fbbf24" stroke-width="1.2" stroke-dasharray="3 2"/><line x1="514" y1="42" x2="508" y2="66" stroke="#fbbf24" stroke-width="1.2" stroke-dasharray="3 2"/></g>
        <rect x="96" y="64" width="448" height="48" rx="15" fill="url(#ny27-bg)" stroke="url(#ny27-gd)" stroke-width="1.8"/>
        <text x="320" y="93" text-anchor="middle" fill="#f5f5f7" font-size="17.5" font-weight="700" letter-spacing="-0.01em" style="font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text',Inter,sans-serif;">Happy New Year Coders!!  ·  2027</text>
      </svg>
    </div>`;
    document.body.appendChild(stage);
    setTimeout(() => stage.remove(), 11600);
  }

  function _awardNextGift(reason, silent = false) {
    const st = _readState();
    const unowned = NY_GIFTS.filter((g) => !(Number(st.gifts[g.id] || 0) > 0));
    const pool = unowned.length ? unowned : NY_GIFTS;
    const gift = pool[Math.floor(Math.random() * pool.length)];
    st.gifts[gift.id] = (Number(st.gifts[gift.id]) || 0) + 1;
    _writeState(st);
    const uniq = _uniqGifts(st.gifts);
    if (typeof global.pushNotification === "function") {
      global.pushNotification({
        title: `New Year Gift: ${gift.name}`,
        body: reason ? `${gift.desc} (${uniq}/${NY_GIFTS.length} · ${reason})` : `${gift.desc} (${uniq}/${NY_GIFTS.length})`,
        kind: "rank",
        silent: Boolean(silent),
      });
    }
    return { gift, uniq, total: NY_GIFTS.length };
  }

  function _showMidnightSurprise(giftInfo) {
    let modal = document.getElementById("ny27-surprise-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "ny27-surprise-modal";
      modal.className = "modal-backdrop hidden";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.addEventListener("click", (ev) => { if (ev.target === modal) modal.classList.add("hidden"); });
      document.body.appendChild(modal);
    }
    const g = (giftInfo && giftInfo.gift) || NY_GIFTS[1];
    modal.innerHTML = `
      <div class="modal-card ny27-surprise-card">
        <div class="ny27-hub-kicker">12:00 AM · 2027</div>
        <div class="ny27-surprise-art" aria-hidden="true">${g.svg}</div>
        <h3 class="ny27-surprise-title">Happy New Year Coders!!</h3>
        <p class="ny27-surprise-desc">Welcome to 2027 on Pi Rank. You unlocked the <strong>Midnight 2027 Pioneer</strong> badge and received <strong>${g.name}</strong>.</p>
        <div class="ny27-surprise-actions">
          <button type="button" class="btn btn-secondary" id="ny27-s-badge">View Badge</button>
          <button type="button" class="btn btn-primary" id="ny27-s-ok">Continue</button>
        </div>
      </div>`;
    modal.classList.remove("hidden");
    modal.querySelector("#ny27-s-ok")?.addEventListener("click", () => modal.classList.add("hidden"));
    modal.querySelector("#ny27-s-badge")?.addEventListener("click", () => {
      modal.classList.add("hidden");
      if (typeof global.replayBadgeUnlock === "function") global.replayBadgeUnlock("midnight-2027-pioneer");
    });
  }

  function triggerMidnightBlast(isPreview = false) {
    const st = _readState();
    const first = !st.blastSeen;
    st.afterMidnight = true;
    st.blastSeen = true;
    st.bannerDismissed = false;
    _writeState(st);
    _syncEnvironment();
    _playMidnightAudio();
    // Silent gift grant during fireworks so ZERO cards/toasts appear over the show; reveal card ONLY after fireworks complete
    const giftInfo = (first || isPreview) ? _awardNextGift("12:00 AM 2027", true) : null;
    _launchCandleBanner();
    _launchFireworks(10000, () => {
      _showMidnightSurprise(giftInfo);
    });
  }

  function startFiveSecondPreview() {
    let ov = document.getElementById("ny27-final-cd");
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "ny27-final-cd";
      ov.className = "ny27-final-cd hidden";
      ov.innerHTML = '<div class="ny27-final-num" id="ny27-final-num">5</div><div class="ny27-final-lbl">SECONDS TO 2027</div>';
      document.body.appendChild(ov);
    }
    const numEl = document.getElementById("ny27-final-num");
    let n = 5;
    ov.classList.remove("hidden");
    const step = () => {
      if (numEl) {
        numEl.textContent = String(n);
        numEl.style.animation = "none";
        void numEl.offsetWidth;
        numEl.style.animation = "";
      }
      if (n <= 0) {
        ov.classList.add("hidden");
        triggerMidnightBlast(true);
        return;
      }
      n--;
      setTimeout(step, 920);
    };
    step();
  }

  function _renderHub(modal) {
    const st = _readState();
    const rem = _formatRem(TARGET_TS - Date.now());
    const afterMid = _isAfterMidnight();
    const uniq = _uniqGifts(st.gifts);
    const nyeIds = ["nye-countdown-coder", "midnight-2027-pioneer", "ny-2027-spark"];
    const badgesHtml = nyeIds.map((bid) => {
      const b = global.PiRankBadges && global.PiRankBadges.resolveBadge ? global.PiRankBadges.resolveBadge(bid) : null;
      const svg = global.PiRankBadges && global.PiRankBadges.renderBadgeSVG ? global.PiRankBadges.renderBadgeSVG(bid, "nyhub") : "";
      const earned = (bid === "nye-countdown-coder" && st.solves >= 1) || (bid === "midnight-2027-pioneer" && st.blastSeen) || (bid === "ny-2027-spark" && uniq >= 3);
      return `<button type="button" class="ny27-badge-tile" data-ny-bid="${bid}"><div class="ny27-badge-ico">${svg}</div><div class="ny27-badge-name">${b ? b.name : bid}</div><div class="ny27-badge-st">${earned ? "Unlocked" : "Preview"}</div></button>`;
    }).join("");
    const giftsHtml = NY_GIFTS.map((g) => {
      const q = Number(st.gifts[g.id] || 0);
      return `<div class="ny27-gift-tile ${q > 0 ? "owned" : "locked"}" title="${g.name} — ${g.desc}"><div class="ny27-gift-svg">${g.svg}</div>${q > 1 ? `<span class="ny27-gift-qty">${q}</span>` : ""}</div>`;
    }).join("");

    modal.innerHTML = `
      <div class="modal-card ny27-hub-card">
        <div class="ny27-hub-head">
          <div>
            <div class="ny27-hub-kicker">${afterMid ? "2027 Live" : "Countdown to 2027"}</div>
            <h3 class="ny27-hub-title">New Year 2027</h3>
          </div>
          <button type="button" class="link-btn" id="ny27-hub-close">Close</button>
        </div>
        <div class="ny27-cd-grid">
          <div class="ny27-cd-box"><span id="ny27-cd-d">${_pad2(rem.d)}</span><small>Days</small></div>
          <div class="ny27-cd-box"><span id="ny27-cd-h">${_pad2(rem.h)}</span><small>Hours</small></div>
          <div class="ny27-cd-box"><span id="ny27-cd-m">${_pad2(rem.m)}</span><small>Min</small></div>
          <div class="ny27-cd-box"><span id="ny27-cd-s">${_pad2(rem.s)}</span><small>Sec</small></div>
        </div>
        <div class="ny27-hub-actions">
          <button type="button" class="btn btn-primary btn-sm-top" id="ny27-hub-5s">Preview 12:00 AM (5s)</button>
          <button type="button" class="btn btn-secondary btn-sm-top" id="ny27-hub-env">${afterMid ? "Hide 2027 Decor" : "Preview 2027 Decor"}</button>
        </div>
        <div class="ny27-hub-sec">
          <div class="ny27-hub-sec-head"><span>New Year's Eve Badges</span><span>Click to animate</span></div>
          <div class="ny27-badges-row">${badgesHtml}</div>
        </div>
        <div class="ny27-hub-sec">
          <div class="ny27-hub-sec-head"><span>New Year Gifts</span><span>${uniq} / ${NY_GIFTS.length}</span></div>
          <div class="ny27-gifts-grid">${giftsHtml}</div>
        </div>
      </div>`;

    modal.querySelector("#ny27-hub-close")?.addEventListener("click", () => modal.classList.add("hidden"));
    modal.querySelector("#ny27-hub-5s")?.addEventListener("click", () => { modal.classList.add("hidden"); startFiveSecondPreview(); });
    modal.querySelector("#ny27-hub-env")?.addEventListener("click", () => {
      const cur = _readState();
      cur.afterMidnight = !cur.afterMidnight;
      if (cur.afterMidnight) cur.bannerDismissed = false;
      _writeState(cur);
      _syncEnvironment();
      _renderHub(modal);
    });
    modal.querySelectorAll("[data-ny-bid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const bid = btn.getAttribute("data-ny-bid");
        modal.classList.add("hidden");
        if (bid && typeof global.replayBadgeUnlock === "function") global.replayBadgeUnlock(bid);
      });
    });
  }

  function openNewYearHub() {
    let modal = document.getElementById("ny27-hub-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "ny27-hub-modal";
      modal.className = "modal-backdrop hidden";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.addEventListener("click", (ev) => { if (ev.target === modal) modal.classList.add("hidden"); });
      document.body.appendChild(modal);
    }
    _renderHub(modal);
    modal.classList.remove("hidden");
  }

  let _wasBefore = Date.now() < TARGET_TS;
  let _lastPillStr = "";
  function _tick() {
    if (document.visibilityState !== "visible") return;
    const diff = TARGET_TS - Date.now();
    const rem = _formatRem(diff);
    const pill = document.getElementById("ny27-pill-val");
    const nextStr = _isNaturally2027() ? "2027" : rem.short;
    if (pill && nextStr !== _lastPillStr) {
      _lastPillStr = nextStr;
      pill.textContent = nextStr;
    }
    const dEl = document.getElementById("ny27-cd-d");
    if (dEl) {
      dEl.textContent = _pad2(rem.d);
      const hEl = document.getElementById("ny27-cd-h");
      const mEl = document.getElementById("ny27-cd-m");
      const sEl = document.getElementById("ny27-cd-s");
      if (hEl) hEl.textContent = _pad2(rem.h);
      if (mEl) mEl.textContent = _pad2(rem.m);
      if (sEl) sEl.textContent = _pad2(rem.s);
    }
    if (_wasBefore && diff <= 0) {
      _wasBefore = false;
      triggerMidnightBlast(false);
    }
  }

  function onProblemSolved(problemTitle) {
    const st = _readState();
    st.solves = (st.solves || 0) + 1;
    _writeState(st);
    _awardNextGift(problemTitle || "Solved");
  }

  function getEventStats() {
    const st = _readState();
    return { solves: st.solves || 0, blastSeen: Boolean(st.blastSeen) || _isNaturally2027(), giftCount: _uniqGifts(st.gifts) };
  }

  function _bindButtonSparkles() {
    if (window._ny27SparkBound) return;
    window._ny27SparkBound = true;
    const darkCols = ["#22d3ee", "#38bdf8", "#8b5cf6", "#a855f7", "#e0f2fe"]; const lightCols = ["#0891b2", "#1d4ed8", "#6d28d9", "#7e22ce", "#0284c7"];
    document.addEventListener("pointerdown", (ev) => {
      if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const tgt = ev.target && ev.target.closest ? ev.target.closest("button, a.btn, .nav-btn, [role='button']") : null;
      if (!tgt) return;
      const cx = ev.clientX;
      const cy = ev.clientY;
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      const cols = isDark ? darkCols : lightCols;
      const count = window.innerWidth <= 768 ? 4 : 6;
      const frag = document.createDocumentFragment();
      const created = [];
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const dist = 16 + Math.random() * 22;
        const sp = document.createElement("span");
        sp.className = "ny27-click-spark";
        sp.style.left = cx + "px";
        sp.style.top = cy + "px";
        sp.style.background = cols[i % cols.length];
        sp.style.setProperty("--sx", (Math.cos(ang) * dist).toFixed(1) + "px");
        sp.style.setProperty("--sy", (Math.sin(ang) * dist).toFixed(1) + "px");
        sp.style.setProperty("--sr", Math.round((Math.random() - 0.5) * 120) + "deg");
        frag.appendChild(sp);
        created.push(sp);
      }
      document.body.appendChild(frag);
      setTimeout(() => { for (let i = 0; i < created.length; i++) created[i].remove(); }, 460);
    }, { passive: true });
  }

  function _init() {
    _syncEnvironment();
    if (typeof MutationObserver === "function" && !window._ny27TopObs) {
      window._ny27TopObs = new MutationObserver(() => _updateEdgeTopOffset());
      window._ny27TopObs.observe(document.body, { attributes: true, attributeFilter: ["class"], subtree: true });
      window.addEventListener("resize", _updateEdgeTopOffset, { passive: true });
    }
    _bindButtonSparkles();
    _tick();
    setInterval(_tick, 1000);
    if (_isNaturally2027() && !_readState().blastSeen) {
      setTimeout(() => triggerMidnightBlast(false), 900);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", _init);
  else _init();

  global.PiRankNY2027 = { openHub: openNewYearHub, triggerMidnightBlast, startFiveSecondPreview, onProblemSolved, getEventStats };
  global.openNewYearHub = openNewYearHub;
})(window);
