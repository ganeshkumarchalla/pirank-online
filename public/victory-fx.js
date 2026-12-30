/* Pi Rank — "OUTCODED!" Apple-Grade Blender 3D + Subway-Surfers Victory Ceremony */
(function () {
  "use strict";

  const _SEEN_VICTORIES = new Set();
  let _activeOverlay = null;
  let _rafId = 0;
  let _timers = [];

  function _clearTimers() {
    _timers.forEach((t) => clearTimeout(t));
    _timers = [];
  }

  function _createAudioCtx() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      return AC ? new AC() : null;
    } catch (_) {
      return null;
    }
  }

  function _playSubwayVictoryAudio(ctx, ratingDelta, earnedStars) {
    if (!ctx) return;
    try {
      const now = ctx.currentTime;

      // 1. Silky back-right 3D whoosh
      const whoosh = ctx.createOscillator();
      const wg = ctx.createGain();
      whoosh.type = "sine";
      whoosh.frequency.setValueAtTime(150, now);
      whoosh.frequency.exponentialRampToValueAtTime(520, now + 0.52);
      wg.gain.setValueAtTime(0.001, now);
      wg.gain.linearRampToValueAtTime(0.08, now + 0.34);
      wg.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
      whoosh.connect(wg).connect(ctx.destination);
      whoosh.start(now);
      whoosh.stop(now + 0.6);

      // 2. Clean sub-bass settle thud at 0.58s
      const slam = ctx.createOscillator();
      const sg = ctx.createGain();
      slam.type = "sine";
      slam.frequency.setValueAtTime(110, now + 0.58);
      slam.frequency.exponentialRampToValueAtTime(36, now + 0.96);
      sg.gain.setValueAtTime(0.28, now + 0.58);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 1.02);
      slam.connect(sg).connect(ctx.destination);
      slam.start(now + 0.58);
      slam.stop(now + 1.05);

      // 3. Escalating star chimes matching exact solvedCount
      const starFreqs = [587.33, 659.25, 739.99, 880.0, 987.77].slice(0, Math.max(0, Math.min(5, Number(earnedStars) || 0)));
      starFreqs.forEach((freq, idx) => {
        const t = now + 0.72 + idx * 0.15;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.13, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
        o.connect(g).connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.4);
      });

      // 4. Addictive Subway-Surfers rapid odometer ticks + final luminous chord
      const ticks = Math.min(14, Math.max(6, Math.round(Math.abs(ratingDelta || 12) / 2)));
      for (let i = 0; i < ticks; i++) {
        const t = now + 1.12 + i * 0.046;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(680 + i * 46, t);
        g.gain.setValueAtTime(0.045, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
        o.connect(g).connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.044);
      }
      const tEnd = now + 1.12 + ticks * 0.046 + 0.04;
      [1046.5, 1318.5, 1567.98].forEach((f) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(f, tEnd);
        g.gain.setValueAtTime(0.09, tEnd);
        g.gain.exponentialRampToValueAtTime(0.0008, tEnd + 1.0);
        o.connect(g).connect(ctx.destination);
        o.start(tEnd);
        o.stop(tEnd + 1.05);
      });

      _timers.push(setTimeout(() => { try { ctx.close(); } catch (_) {} }, 3400));
    } catch (_) {}
  }

  function _animateNumber(elNode, target, prefix, suffix, durationMs) {
    if (!elNode) return;
    const start = performance.now();
    const endVal = Math.max(0, Number(target) || 0);
    function step(now) {
      if (!_activeOverlay) return;
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      elNode.textContent = `${prefix}${Math.round(endVal * eased)}${suffix}`;
      if (p < 1) requestAnimationFrame(step);
      else elNode.classList.add("pr-vic-pop-done");
    }
    requestAnimationFrame(step);
  }

  // Silky luminous bokeh stardust & delicate velocity trails (zero flat rectangles or pizza rays!)
  function _startSilkStardust(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const isMob = window.innerWidth <= 768;
    const dpr = isMob ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth;
    const H = window.innerHeight;
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = W / 2;
    const cy = H * 0.36;
    const colors = [
      [41, 151, 255],
      [56, 189, 248],
      [139, 92, 246],
      [196, 181, 253],
      [255, 255, 255],
    ];
    const motes = [];
    const moteCount = isMob ? 26 : 68;
    for (let i = 0; i < moteCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.6 + Math.random() * 7.8;
      const col = colors[i % colors.length];
      motes.push({
        x: cx + (Math.random() - 0.5) * 30,
        y: cy + (Math.random() - 0.5) * 30,
        px: cx,
        py: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (0.8 + Math.random() * 2.2),
        r: 1.4 + Math.random() * 2.8,
        col,
        alpha: 0.95,
        decay: 0.004 + Math.random() * 0.007,
        phase: Math.random() * Math.PI * 2,
      });
    }

    const startTs = performance.now();
    function frame(now) {
      if (!_activeOverlay) return;
      const elapsed = now - startTs;
      ctx.clearRect(0, 0, W, H);

      let alive = 0;
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        m.px = m.x;
        m.py = m.y;
        m.x += m.vx;
        m.y += m.vy;
        m.vx *= 0.972;
        m.vy = m.vy * 0.972 - 0.018;
        if (elapsed > 1400) m.alpha = Math.max(0, m.alpha - m.decay);
        if (m.alpha <= 0.01) continue;
        alive++;

        const twinkle = 0.7 + 0.3 * Math.sin(elapsed * 0.008 + m.phase);
        const a = m.alpha * twinkle;
        const [r, g, b] = m.col;

        // Delicate silk motion streak
        ctx.beginPath();
        ctx.moveTo(m.px, m.py);
        ctx.lineTo(m.x, m.y);
        ctx.strokeStyle = `rgba(${r},${g},${b},${(a * 0.45).toFixed(3)})`;
        ctx.lineWidth = m.r * 0.85;
        ctx.lineCap = "round";
        ctx.stroke();

        // Soft luminous bokeh orb
        const grd = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 3.4);
        grd.addColorStop(0, `rgba(255,255,255,${a.toFixed(3)})`);
        grd.addColorStop(0.35, `rgba(${r},${g},${b},${(a * 0.72).toFixed(3)})`);
        grd.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = grd;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r * 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (alive > 0 && elapsed < 5200) _rafId = requestAnimationFrame(frame);
    }
    _rafId = requestAnimationFrame(frame);
  }

  function closeCompeteVictory() {
    _clearTimers();
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = 0; }
    if (_activeOverlay) {
      const ov = _activeOverlay;
      _activeOverlay = null;
      const v = ov.querySelector("video");
      if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch (_) {} }
      ov.classList.add("leaving");
      setTimeout(() => ov.remove(), 240);
    }
  }

  function triggerCompeteVictory({
    matchId = "",
    solvedCount = 0,
    totalCount = 0,
    scoreText = "",
    ratingDelta = 0,
    modeLabel = "1v1 Arena",
    winnerName = "",
    netMs = 0,
    force = false,
  } = {}) {
    if (matchId && !force && _SEEN_VICTORIES.has(matchId)) return;
    if (matchId) _SEEN_VICTORIES.add(matchId);
    closeCompeteVictory();

    const totalStars = Math.max(1, Math.min(5, Number(totalCount) || 0));
    const earnedStars = Math.max(0, Math.min(totalStars, Number(solvedCount) || 0));
    const finalScoreText = scoreText || (totalCount > 0 ? `${earnedStars}/${totalCount}` : "");

    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduced) _playSubwayVictoryAudio(_createAudioCtx(), ratingDelta, earnedStars);

    const overlay = document.createElement("div");
    overlay.id = "pr-victory-stage";
    overlay.className = "pr-vic-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Outcoded Victory");

    const aurora = document.createElement("div");
    aurora.className = "pr-vic-aurora";
    aurora.setAttribute("aria-hidden", "true");
    overlay.appendChild(aurora);

    const canvas = document.createElement("canvas");
    canvas.className = "pr-vic-canvas";
    overlay.appendChild(canvas);

    const card = document.createElement("div");
    card.className = "pr-vic-center";

    // Real Blender 5.3 Apple Obsidian-Glass 3D Pi Monolith (back-right swoop -> center)
    const mediaWrap = document.createElement("div");
    mediaWrap.className = "pr-vic-blender-wrap";
    const vid = document.createElement("video");
    vid.className = "pr-vic-blender-vid";
    vid.src = "/victory-p-3d.webm?v=20261225z110";
    vid.autoplay = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.setAttribute("playsinline", "");
    vid.setAttribute("muted", "");
    vid.addEventListener("ended", () => {
      try { vid.currentTime = 1.02; vid.play(); } catch (_) {}
    });
    mediaWrap.appendChild(vid);
    card.appendChild(mediaWrap);

    // Accurate Stars based on solvedCount / totalCount
    const stars = document.createElement("div");
    stars.className = "pr-vic-stars";
    stars.setAttribute("aria-label", `${earnedStars} of ${totalStars} questions solved`);
    for (let i = 0; i < totalStars; i++) {
      const earned = i < earnedStars;
      const s = document.createElement("span");
      s.className = `pr-vic-star${earned ? " earned" : " empty"}`;
      s.style.setProperty("--st-delay", `${640 + i * 140}ms`);
      const gid = `prStarG_${i}`;
      s.innerHTML = earned
        ? `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><defs><linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#38bdf8"/><stop offset="52%" stop-color="#2997ff"/><stop offset="100%" stop-color="#8b5cf6"/></linearGradient></defs><path d="M12 2.4l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.2l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.4z" fill="url(#${gid})"/></svg>`
        : '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 2.4l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.2l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" opacity="0.32"/></svg>';
      stars.appendChild(s);
    }
    card.appendChild(stars);

    const kicker = document.createElement("div");
    kicker.className = "pr-vic-kicker";
    kicker.textContent = modeLabel;
    card.appendChild(kicker);

    const title = document.createElement("h2");
    title.className = "pr-vic-title";
    title.textContent = "OUTCODED!";
    card.appendChild(title);

    if (winnerName) {
      const nameEl = document.createElement("p");
      nameEl.className = "pr-vic-sub";
      nameEl.textContent = winnerName;
      card.appendChild(nameEl);
    }

    const stats = document.createElement("div");
    stats.className = "pr-vic-stats";
    let ratingValNode = null;
    let speedValNode = null;

    if (finalScoreText) {
      const item = document.createElement("div");
      item.className = "pr-vic-stat";
      const lbl = document.createElement("span");
      lbl.textContent = "Score";
      const val = document.createElement("strong");
      val.textContent = finalScoreText;
      item.appendChild(lbl);
      item.appendChild(val);
      stats.appendChild(item);
    }
    if (ratingDelta > 0) {
      const item = document.createElement("div");
      item.className = "pr-vic-stat";
      const lbl = document.createElement("span");
      lbl.textContent = "Rating";
      ratingValNode = document.createElement("strong");
      ratingValNode.textContent = "+0";
      item.appendChild(lbl);
      item.appendChild(ratingValNode);
      stats.appendChild(item);
    }
    if (netMs > 0) {
      const item = document.createElement("div");
      item.className = "pr-vic-stat";
      const lbl = document.createElement("span");
      lbl.textContent = "Speed";
      speedValNode = document.createElement("strong");
      speedValNode.textContent = "0 ms";
      item.appendChild(lbl);
      item.appendChild(speedValNode);
      stats.appendChild(item);
    }
    card.appendChild(stats);

    const acts = document.createElement("div");
    acts.className = "pr-vic-actions";

    const btnAgain = document.createElement("button");
    btnAgain.type = "button";
    btnAgain.className = "btn btn-primary";
    btnAgain.textContent = "Continue";
    btnAgain.addEventListener("click", closeCompeteVictory);

    const btnShare = document.createElement("button");
    btnShare.type = "button";
    btnShare.className = "btn btn-secondary";
    btnShare.textContent = "Copy Victory";
    btnShare.addEventListener("click", () => {
      const msg = `OUTCODED! ${winnerName ? `${winnerName} · ` : ""}${modeLabel} on pirank.online${finalScoreText ? ` (${finalScoreText})` : ""}${ratingDelta > 0 ? ` +${ratingDelta} rating` : ""}`;
      try { navigator.clipboard.writeText(msg); } catch (_) {}
      btnShare.textContent = "Copied";
      setTimeout(() => { btnShare.textContent = "Copy Victory"; }, 1400);
    });

    acts.appendChild(btnAgain);
    acts.appendChild(btnShare);
    card.appendChild(acts);

    overlay.appendChild(card);
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) closeCompeteVictory();
    });

    document.body.appendChild(overlay);
    _activeOverlay = overlay;

    if (!reduced) {
      _timers.push(setTimeout(() => _startSilkStardust(canvas), 540));
      _timers.push(setTimeout(() => {
        if (ratingValNode) _animateNumber(ratingValNode, ratingDelta, "+", "", 640);
        if (speedValNode) _animateNumber(speedValNode, netMs, "", " ms", 520);
      }, 1020));
    } else {
      if (ratingValNode) ratingValNode.textContent = `+${ratingDelta}`;
      if (speedValNode) speedValNode.textContent = `${netMs} ms`;
    }
  }

  window.triggerCompeteVictory = triggerCompeteVictory;
  window.closeCompeteVictory = closeCompeteVictory;
})();
