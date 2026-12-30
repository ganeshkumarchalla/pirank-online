/* Pi Rank — Official 20-Badge Code-Themed Verifiable SVG Credential Engine */
(function (global) {
  "use strict";

  const BADGES = [
    // --- CODE RANKS (5) ---
    { id: "syntax-forger", code: "PRK-CD-01", name: "Syntax Forger", subtitle: "First programming solution accepted", category: "ranks", categoryLabel: "CODE RANK", tier: "Tier I", rarity: "Rare", accent: "#94A3B8", percentile: "Top 40%", req: "Solve your first Python problem", desc: "Awarded for passing your first verified Python coding challenge on Pi Rank.", evalStat: (s) => ({ earned: s.solved >= 1, current: Math.min(s.solved, 1), target: 1, unit: "solved" }) },
    { id: "algorithm-crafter", code: "PRK-CD-02", name: "Algorithm Crafter", subtitle: "10 verified programming solutions", category: "ranks", categoryLabel: "CODE RANK", tier: "Tier II", rarity: "Epic", accent: "#F59E0B", percentile: "Top 15%", req: "Solve 10 Python problems", desc: "Awarded for solving 10 verified Python coding challenges on Pi Rank.", evalStat: (s) => ({ earned: s.solved >= 10, current: Math.min(s.solved, 10), target: 10, unit: "solved" }) },
    { id: "runtime-optimizer", code: "PRK-CD-03", name: "Runtime Optimizer", subtitle: "25 verified programming solutions", category: "ranks", categoryLabel: "CODE RANK", tier: "Tier III", rarity: "Mythic", accent: "#00D2FF", percentile: "Top 5%", req: "Solve 25 Python problems", desc: "Awarded for solving 25 verified Python coding challenges on Pi Rank.", evalStat: (s) => ({ earned: s.solved >= 25, current: Math.min(s.solved, 25), target: 25, unit: "solved" }) },
    { id: "systems-architect", code: "PRK-CD-04", name: "Systems Architect", subtitle: "50 verified programming solutions", category: "ranks", categoryLabel: "CODE RANK", tier: "Tier IV", rarity: "Legendary", accent: "#5EEAD4", percentile: "Top 1.5%", req: "Solve 50 Python problems", desc: "Awarded for solving 50 verified Python coding challenges on Pi Rank.", evalStat: (s) => ({ earned: s.solved >= 50, current: Math.min(s.solved, 50), target: 50, unit: "solved" }) },
    { id: "kernel-sovereign", code: "PRK-CD-05", name: "Kernel Sovereign", subtitle: "150 verified programming solutions", category: "ranks", categoryLabel: "CODE RANK", tier: "Tier V", rarity: "Apex Flagship", accent: "#FBBF24", percentile: "Top 0.1%", req: "Solve 150 Python problems", desc: "Awarded for solving 150 verified Python coding challenges on Pi Rank.", evalStat: (s) => ({ earned: s.solved >= 150, current: Math.min(s.solved, 150), target: 150, unit: "solved" }) },

    // --- PYTHON TRACK (3) ---
    { id: "pythonic-core", code: "PRK-PY-01", name: "Pythonic Core", subtitle: "150+ verified points", category: "python", categoryLabel: "PYTHON TRACK", tier: "Track I", rarity: "Rare", accent: "#10B981", percentile: "Top 25%", req: "Reach 150 total points", desc: "Awarded for reaching 150+ total points across coding, MCQs, and mock exams.", evalStat: (s) => ({ earned: s.pts >= 150, current: Math.min(s.pts, 150), target: 150, unit: "pts" }) },
    { id: "bytecode-specialist", code: "PRK-PY-02", name: "Bytecode Specialist", subtitle: "450+ verified points", category: "python", categoryLabel: "PYTHON TRACK", tier: "Track II", rarity: "Epic", accent: "#06B6D4", percentile: "Top 8%", req: "Reach 450 total points", desc: "Awarded for reaching 450+ total points across coding, MCQs, and mock exams.", evalStat: (s) => ({ earned: s.pts >= 450, current: Math.min(s.pts, 450), target: 450, unit: "pts" }) },
    { id: "cpython-virtuoso", code: "PRK-PY-03", name: "CPython Virtuoso", subtitle: "800+ verified points", category: "python", categoryLabel: "PYTHON TRACK", tier: "Track III", rarity: "Iconic Flagship", accent: "#8B5CF6", percentile: "Top 1%", req: "Reach 800 total points", desc: "Awarded for reaching 800+ total points and mastering Python on Pi Rank.", evalStat: (s) => ({ earned: s.pts >= 800, current: Math.min(s.pts, 800), target: 800, unit: "pts" }) },

    // --- COMMIT STREAKS (5) ---
    { id: "streak-3", code: "PRK-ST-03", name: "3-Day Commit Spark", subtitle: "3 consecutive coding days", category: "streaks", categoryLabel: "COMMIT STREAK", tier: "Milestone I", rarity: "Uncommon", accent: "#FB923C", percentile: "Top 35%", req: "Code 3 days in a row", desc: "Awarded for solving verified Python problems for 3 consecutive days.", evalStat: (s) => ({ earned: s.bestStreak >= 3, current: Math.min(s.bestStreak, 3), target: 3, unit: "days" }) },
    { id: "streak-7", code: "PRK-ST-07", name: "7-Day Build Streak", subtitle: "7 consecutive coding days", category: "streaks", categoryLabel: "COMMIT STREAK", tier: "Milestone II", rarity: "Rare", accent: "#38BDF8", percentile: "Top 18%", req: "Code 7 days in a row", desc: "Awarded for maintaining a 7-day consecutive Python coding streak.", evalStat: (s) => ({ earned: s.bestStreak >= 7, current: Math.min(s.bestStreak, 7), target: 7, unit: "days" }) },
    { id: "streak-25", code: "PRK-ST-25", name: "25-Day Ship Streak", subtitle: "25 consecutive coding days", category: "streaks", categoryLabel: "COMMIT STREAK", tier: "Milestone III", rarity: "Epic", accent: "#FBBF24", percentile: "Top 5%", req: "Code 25 days in a row", desc: "Awarded for maintaining a 25-day consecutive Python coding streak.", evalStat: (s) => ({ earned: s.bestStreak >= 25, current: Math.min(s.bestStreak, 25), target: 25, unit: "days" }) },
    { id: "streak-50", code: "PRK-ST-50", name: "50-Day Compiler Streak", subtitle: "50 consecutive coding days", category: "streaks", categoryLabel: "COMMIT STREAK", tier: "Milestone IV", rarity: "Legendary", accent: "#EC4899", percentile: "Top 1%", req: "Code 50 days in a row", desc: "Awarded for maintaining a 50-day consecutive Python coding streak.", evalStat: (s) => ({ earned: s.bestStreak >= 50, current: Math.min(s.bestStreak, 50), target: 50, unit: "days" }) },
    { id: "streak-100", code: "PRK-ST-100", name: "100-Day Kernel Streak", subtitle: "100 consecutive coding days", category: "streaks", categoryLabel: "COMMIT STREAK", tier: "Milestone V", rarity: "Immortal Flagship", accent: "#00D2FF", percentile: "Top 0.05%", req: "Code 100 days in a row", desc: "Awarded for maintaining a 100-day consecutive Python coding streak.", evalStat: (s) => ({ earned: s.bestStreak >= 100, current: Math.min(s.bestStreak, 100), target: 100, unit: "days" }) },
    { id: "streak-200", code: "PRK-ST-200", name: "200-Day Sovereign Streak", subtitle: "200 consecutive coding days", category: "streaks", categoryLabel: "COMMIT STREAK", tier: "Milestone VI", rarity: "Immortal Flagship", accent: "#F43F5E", percentile: "Top 0.01%", req: "Code 200 days in a row", desc: "Awarded for maintaining a relentless 200-day coding streak on Pi Rank.", evalStat: (s) => ({ earned: s.bestStreak >= 200, current: Math.min(s.bestStreak, 200), target: 200, unit: "days" }) },

    // --- DSA MASTERY (6) ---
    { id: "dsa-50", code: "PRK-DS-01", name: "DSA 50 Initiator", subtitle: "50 verified DSA solutions", category: "ranks", categoryLabel: "DSA MASTERY", tier: "DSA I", rarity: "Rare", accent: "#38BDF8", percentile: "Top 20%", req: "Solve 50 DSA problems", desc: "Awarded for solving 50 verified Data Structures & Algorithms problems on Pi Rank.", evalStat: (s) => ({ earned: s.dsaSolved >= 50, current: Math.min(s.dsaSolved, 50), target: 50, unit: "DSA" }) },
    { id: "dsa-100", code: "PRK-DS-02", name: "DSA 100 Centurion", subtitle: "100 verified DSA solutions", category: "ranks", categoryLabel: "DSA MASTERY", tier: "DSA II", rarity: "Epic", accent: "#14B8A6", percentile: "Top 10%", req: "Solve 100 DSA problems", desc: "Awarded for solving 100 verified Data Structures & Algorithms problems on Pi Rank.", evalStat: (s) => ({ earned: s.dsaSolved >= 100, current: Math.min(s.dsaSolved, 100), target: 100, unit: "DSA" }) },
    { id: "dsa-200", code: "PRK-DS-03", name: "DSA 200 Vanguard", subtitle: "200 verified DSA solutions", category: "ranks", categoryLabel: "DSA MASTERY", tier: "DSA III", rarity: "Epic", accent: "#6366F1", percentile: "Top 5%", req: "Solve 200 DSA problems", desc: "Awarded for solving 200 verified Data Structures & Algorithms problems on Pi Rank.", evalStat: (s) => ({ earned: s.dsaSolved >= 200, current: Math.min(s.dsaSolved, 200), target: 200, unit: "DSA" }) },
    { id: "dsa-500", code: "PRK-DS-04", name: "DSA 500 Architect", subtitle: "500 verified DSA solutions", category: "ranks", categoryLabel: "DSA MASTERY", tier: "DSA IV", rarity: "Mythic", accent: "#A855F7", percentile: "Top 1.5%", req: "Solve 500 DSA problems", desc: "Awarded for solving 500 verified Data Structures & Algorithms problems on Pi Rank.", evalStat: (s) => ({ earned: s.dsaSolved >= 500, current: Math.min(s.dsaSolved, 500), target: 500, unit: "DSA" }) },
    { id: "dsa-1000", code: "PRK-DS-05", name: "DSA 1,000 Grandmaster", subtitle: "1,000 verified DSA solutions", category: "ranks", categoryLabel: "DSA MASTERY", tier: "DSA V", rarity: "Legendary", accent: "#F59E0B", percentile: "Top 0.3%", req: "Solve 1,000 DSA problems", desc: "Awarded for solving 1,000 verified Data Structures & Algorithms problems on Pi Rank.", evalStat: (s) => ({ earned: s.dsaSolved >= 1000, current: Math.min(s.dsaSolved, 1000), target: 1000, unit: "DSA" }) },
    { id: "dsa-1500", code: "PRK-DS-06", name: "DSA 1,500 Sovereign", subtitle: "1,500 verified DSA solutions", category: "ranks", categoryLabel: "DSA MASTERY", tier: "DSA VI", rarity: "Immortal Flagship", accent: "#FDE047", percentile: "Top 0.05%", req: "Solve 1,500 DSA problems", desc: "Awarded for conquering 1,500 verified Data Structures & Algorithms problems on Pi Rank.", evalStat: (s) => ({ earned: s.dsaSolved >= 1500, current: Math.min(s.dsaSolved, 1500), target: 1500, unit: "DSA" }) },

    // --- CORE TRACKS (4) ---
    { id: "dsa-architect", code: "PRK-CR-01", name: "MCQ Architect", subtitle: "80%+ MCQ accuracy", category: "core", categoryLabel: "CORE TRACK", tier: "Track I", rarity: "Epic", accent: "#6366F1", percentile: "Top 8%", req: "Score 80%+ on All Topics MCQ", desc: "Awarded for scoring 80% or higher on the All Topics Python MCQ assessment.", evalStat: (s) => ({ earned: s.mcqBest >= 80, current: Math.min(s.mcqBest, 80), target: 80, unit: "%" }) },
    { id: "query-engine", code: "PRK-CR-02", name: "Query Engine Specialist", subtitle: "100+ Mock Exam points", category: "core", categoryLabel: "CORE TRACK", tier: "Track II", rarity: "Rare", accent: "#14B8A6", percentile: "Top 12%", req: "Earn 100+ points in Mock Exams", desc: "Awarded for earning 100+ points in timed Python mock exams.", evalStat: (s) => ({ earned: s.mockScore >= 100, current: Math.min(s.mockScore, 100), target: 100, unit: "mock pts" }) },
    { id: "neural-systems", code: "PRK-CR-03", name: "Score Centurion", subtitle: "1,200+ verified points", category: "core", categoryLabel: "CORE TRACK", tier: "Track III", rarity: "Legendary", accent: "#D946EF", percentile: "Top 2%", req: "Reach 1,200 total points", desc: "Awarded for reaching 1,200+ total verified points on Pi Rank.", evalStat: (s) => ({ earned: s.pts >= 1200, current: Math.min(s.pts, 1200), target: 1200, unit: "pts" }) },
    { id: "fullstack-compiler", code: "PRK-CR-04", name: "Full-Stack Compiler", subtitle: "All 3 tracks completed", category: "core", categoryLabel: "CORE TRACK", tier: "Track IV", rarity: "Rare", accent: "#38BDF8", percentile: "Top 15%", req: "Score in Coding, MCQs & Mocks", desc: "Awarded for earning verified points in Coding, MCQs, and Timed Mock Exams.", evalStat: (s) => { const p = (s.codingScore > 0 ? 1 : 0) + (s.mcqScore > 0 ? 1 : 0) + (s.mockScore > 0 ? 1 : 0); return { earned: p >= 3, current: p, target: 3, unit: "tracks" }; } },

    // --- SPEED & DEBUG HONORS (3) ---
    { id: "o1-speedrunner", code: "PRK-CS-01", name: "O(1) Speedrunner", subtitle: "250+ Coding Arena points", category: "community", categoryLabel: "SPEED", tier: "Honor I", rarity: "Epic", accent: "#F43F5E", percentile: "Top 6%", req: "Earn 250+ Coding Arena points", desc: "Awarded for earning 250+ verified points in the Python Coding Arena.", evalStat: (s) => ({ earned: s.codingScore >= 250, current: Math.min(s.codingScore, 250), target: 250, unit: "code pts" }) },
    { id: "edge-case-debugger", code: "PRK-CS-02", name: "Edge-Case Debugger", subtitle: "5 hidden-test passes", category: "community", categoryLabel: "DEBUG", tier: "Honor II", rarity: "Rare", accent: "#34D399", percentile: "Top 10%", req: "Solve 5 Python problems", desc: "Awarded for solving 5 Python challenges passing all hidden test cases.", evalStat: (s) => ({ earned: s.solved >= 5, current: Math.min(s.solved, 5), target: 5, unit: "solved" }) },
    { id: "code-vanguard", code: "PRK-CS-03", name: "Top 1% Code Vanguard", subtitle: "Top 3 leaderboard rank", category: "community", categoryLabel: "VANGUARD", tier: "Honor III", rarity: "Mythic", accent: "#FDE047", percentile: "Top 1%", req: "Rank in the Top 3 on the leaderboard", desc: "Awarded for holding a Top 3 position on the live Pi Rank leaderboard.", evalStat: (s) => ({ earned: s.rank > 0 && s.rank <= 3, current: s.rank > 0 && s.rank <= 3 ? 1 : 0, target: 1, unit: "top 3" }) },

    // --- NEW YEAR 2027 SEASONAL (3) ---
    { id: "nye-countdown-coder", code: "PRK-NY-01", name: "NYE Countdown Coder", subtitle: "Coded during the 2027 countdown", category: "streaks", categoryLabel: "NEW YEAR 2027", tier: "Event I", rarity: "Epic", accent: "#F59E0B", percentile: "Limited", req: "Solve a problem during the 2027 countdown", desc: "Awarded for solving a Python problem during the New Year 2027 countdown.", evalStat: () => { const ny = (global.PiRankNY2027 && global.PiRankNY2027.getEventStats) ? global.PiRankNY2027.getEventStats() : { solves: 0 }; return { earned: ny.solves >= 1, current: Math.min(ny.solves, 1), target: 1, unit: "solve" }; } },
    { id: "midnight-2027-pioneer", code: "PRK-NY-02", name: "Midnight 2027 Pioneer", subtitle: "12:00 AM New Year 2027", category: "ranks", categoryLabel: "NEW YEAR 2027", tier: "Event II", rarity: "Mythic", accent: "#FBBF24", percentile: "Limited", req: "Celebrate 12:00 AM New Year 2027", desc: "Awarded for celebrating the 12:00 AM 2027 countdown on Pi Rank.", evalStat: () => { const ny = (global.PiRankNY2027 && global.PiRankNY2027.getEventStats) ? global.PiRankNY2027.getEventStats() : { blastSeen: false }; return { earned: Boolean(ny.blastSeen), current: ny.blastSeen ? 1 : 0, target: 1, unit: "midnight" }; } },
    { id: "ny-2027-spark", code: "PRK-NY-03", name: "2027 First Spark", subtitle: "3+ New Year 2027 gifts", category: "community", categoryLabel: "NEW YEAR 2027", tier: "Event III", rarity: "Legendary", accent: "#38BDF8", percentile: "Limited", req: "Collect 3 New Year 2027 gifts", desc: "Awarded for collecting 3 or more New Year 2027 gifts on Pi Rank.", evalStat: () => { const ny = (global.PiRankNY2027 && global.PiRankNY2027.getEventStats) ? global.PiRankNY2027.getEventStats() : { giftCount: 0 }; return { earned: ny.giftCount >= 3, current: Math.min(ny.giftCount, 3), target: 3, unit: "gifts" }; } }
  ];

  const ALIASES = {
    "silver-solver": "syntax-forger", "golden-solver": "algorithm-crafter",
    "diamond-solver": "runtime-optimizer", "platinum-solver": "systems-architect",
    "grandmaster-solver": "kernel-sovereign", "python-master": "pythonic-core",
    "python-expert": "bytecode-specialist", "python-legend": "cpython-virtuoso",
    "streak-10": "streak-7", "streak-365": "streak-100",
    "sql-virtuoso": "query-engine", "ai-engineer": "neural-systems",
    "web-builder": "fullstack-compiler", "speed-demon": "o1-speedrunner",
    "bug-hunter": "edge-case-debugger", "top-1-elite": "code-vanguard",
    "rank-bronze": "pythonic-core", "rank-silver": "bytecode-specialist",
    "rank-gold": "cpython-virtuoso", "rank-master": "neural-systems",
    "solve-1": "syntax-forger", "solve-10": "algorithm-crafter",
    "solve-50": "systems-architect", "mcq-ace": "dsa-architect"
  };

  function resolveBadge(idOrCode) {
    if (!idOrCode) return null;
    const raw = String(idOrCode).trim().toLowerCase();
    const mapped = ALIASES[raw] || raw;
    return BADGES.find((b) => b.id === mapped || b.code.toLowerCase() === raw) || null;
  }

  function polyPoints(cx, cy, r, sides, off) {
    const o = off === undefined ? -90 : off;
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const a = ((i * 360) / sides + o) * (Math.PI / 180);
      pts.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
    }
    return pts.join(" ");
  }

  function rosettePoints(cx, cy, rOuter, rInner, points, off) {
    const o = off === undefined ? -90 : off;
    const pts = [];
    const total = points * 2;
    for (let i = 0; i < total; i++) {
      const r = i % 2 === 0 ? rOuter : rInner;
      const a = ((i * 360) / total + o) * (Math.PI / 180);
      pts.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
    }
    return pts.join(" ");
  }

  function precisionTicks(cx, cy, rOuter, count, color, opacity, majorEvery, majorLen, minorLen) {
    let out = "";
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 - Math.PI / 2;
      const isMajor = i % (majorEvery || 6) === 0;
      const rIn = rOuter - (isMajor ? (majorLen || 6) : (minorLen || 3));
      out += `<line x1="${(cx + rIn * Math.cos(a)).toFixed(1)}" y1="${(cy + rIn * Math.sin(a)).toFixed(1)}" x2="${(cx + rOuter * Math.cos(a)).toFixed(1)}" y2="${(cy + rOuter * Math.sin(a)).toFixed(1)}" stroke="${color}" stroke-width="${isMajor ? 1.5 : 0.85}" stroke-linecap="round"/>`;
    }
    return `<g opacity="${opacity || 0.42}">${out}</g>`;
  }

  function sparkleStar(cx, cy, r, fill, opacity) {
    const i = r * 0.28;
    return `<polygon points="${cx},${cy - r} ${cx + i},${cy - i} ${cx + r},${cy} ${cx + i},${cy + i} ${cx},${cy + r} ${cx - i},${cy + i} ${cx - r},${cy} ${cx - i},${cy - i}" fill="${fill}" opacity="${opacity === undefined ? 0.95 : opacity}"/>`;
  }

  function segmentedRing(cx, cy, r, segments, gapDeg, strokeWidth, colors) {
    const step = 360 / segments;
    let out = "";
    for (let i = 0; i < segments; i++) {
      const s = (i * step + gapDeg / 2 - 90) * (Math.PI / 180);
      const e = ((i + 1) * step - gapDeg / 2 - 90) * (Math.PI / 180);
      const col = Array.isArray(colors) ? colors[i % colors.length] : colors;
      out += `<path d="M ${(cx + r * Math.cos(s)).toFixed(2)} ${(cy + r * Math.sin(s)).toFixed(2)} A ${r} ${r} 0 0 1 ${(cx + r * Math.cos(e)).toFixed(2)} ${(cy + r * Math.sin(e)).toFixed(2)}" fill="none" stroke="${col}" stroke-width="${strokeWidth}" stroke-linecap="round"/>`;
    }
    return out;
  }

  function facetedPLogo(uid, x, y, scale) {
    const sc = scale || 1;
    const pPath = "M-22 -28 H5 C19 -28 28 -19.5 28 -8 C28 3.5 19 12 5 12 H-9 V28 H-22 Z M-9 -16 V0 H4 C10.5 0 14.5 -3 14.5 -8 C14.5 -13 10.5 -16 4 -16 Z";
    return `<g transform="translate(${x},${y}) scale(${sc})"><defs><clipPath id="${uid}-pc"><path d="${pPath}" fill-rule="evenodd"/></clipPath><linearGradient id="${uid}-ps" x1="0" y1="0" x2="0.15" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="#DCEBFF"/></linearGradient><linearGradient id="${uid}-py" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#00D2FF"/><stop offset="100%" stop-color="#38BDF8"/></linearGradient><linearGradient id="${uid}-pi" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6366F1"/><stop offset="100%" stop-color="#818CF8"/></linearGradient></defs><path d="${pPath}" fill="#020617" fill-opacity="0.38" fill-rule="evenodd" transform="translate(0,2.2)"/><g clip-path="url(#${uid}-pc)"><rect x="-26" y="-32" width="58" height="64" fill="url(#${uid}-ps)"/><polygon points="-2,-32 32,-32 32,-2 12,-8" fill="url(#${uid}-py)"/><polygon points="12,-8 32,-2 32,16 -2,16" fill="url(#${uid}-pi)" opacity="0.9"/><line x1="-22" y1="-27" x2="28" y2="-27" stroke="#FFFFFF" stroke-opacity="0.72" stroke-width="1"/></g></g>`;
  }

  function credentialRibbon(label, fillUrl, strokeColor, textColor, width, y) {
    const w = width || 148, yy = y || 188, x = 120 - w / 2, h = 24, n = 7;
    const d = `M${x} ${yy} H${x + w} L${x + w - n} ${yy + h / 2} L${x + w} ${yy + h} H${x} L${x + n} ${yy + h / 2} Z`;
    return `<g><path d="${d}" fill="#020617" fill-opacity="0.4" transform="translate(0,2)"/><path d="${d}" fill="${fillUrl}" stroke="${strokeColor}" stroke-width="1.15" stroke-linejoin="round"/><text x="120" y="${yy + 15.8}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display',Inter,sans-serif" font-size="9.2" font-weight="700" letter-spacing="1.05" fill="${textColor || "#FFFFFF"}">${label}</text></g>`;
  }

  function renderBadgeSVG(badgeId, uidPrefix) {
    const b = resolveBadge(badgeId);
    const id = b ? b.id : "syntax-forger";
    const uid = `${uidPrefix || "b"}-${id}-${Math.floor(Math.random() * 1e6)}`;

    switch (id) {
      case "syntax-forger":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#F1F5F9"/><stop offset="50%" stop-color="#94A3B8"/><stop offset="100%" stop-color="#475569"/></linearGradient><linearGradient id="${uid}-a" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="#CBD5E1"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1E293B"/><stop offset="100%" stop-color="#090D16"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#1E293B"/><stop offset="50%" stop-color="#475569"/><stop offset="100%" stop-color="#1E293B"/></linearGradient><clipPath id="${uid}-c"><circle cx="120" cy="112" r="68"/></clipPath></defs><circle cx="120" cy="112" r="82" fill="none" stroke="url(#${uid}-r)" stroke-width="5" opacity="0.45"/><path d="M 120 30 A 82 82 0 0 1 191 153" fill="none" stroke="url(#${uid}-a)" stroke-width="6.5" stroke-linecap="round"/>${precisionTicks(120,112,74,24,"#E2E8F0",0.36,6,5,2.5)}<circle cx="120" cy="112" r="68" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="2.4"/><g clip-path="url(#${uid}-c)"><polygon points="50,42 190,42 50,182" fill="#FFFFFF" opacity="0.06"/><polygon points="50,42 140,42 50,132" fill="#FFFFFF" opacity="0.07"/></g><text x="120" y="33" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11" font-weight="800" fill="#E2E8F0">&lt;/&gt;</text>${facetedPLogo(uid,120,108,1.18)}${sparkleStar(120,159,6.2,"#E2E8F0",0.95)}${credentialRibbon("SYNTAX • I",`url(#${uid}-b)`,"#CBD5E1","#F8FAFC",136,186)}</svg>`;

      case "algorithm-crafter":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FEF08A"/><stop offset="48%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#B45309"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#291E0F"/><stop offset="100%" stop-color="#0F0B05"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#78350F"/><stop offset="50%" stop-color="#D97706"/><stop offset="100%" stop-color="#78350F"/></linearGradient><clipPath id="${uid}-c"><path d="M120 38 L178 64 L172 132 C168 158 145 178 120 188 C95 178 72 158 68 132 L62 64 Z"/></clipPath></defs><path d="M120 26 L189 56 L182 134 C177 166 150 188 120 200 C90 188 63 166 58 134 L51 56 Z" fill="none" stroke="url(#${uid}-g)" stroke-width="3.2" stroke-linejoin="round" opacity="0.65"/><path d="M120 38 L178 64 L172 132 C168 158 145 178 120 188 C95 178 72 158 68 132 L62 64 Z" fill="url(#${uid}-p)" stroke="url(#${uid}-g)" stroke-width="4" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="56,34 184,34 56,162" fill="#FDE047" opacity="0.08"/><polygon points="56,34 134,34 56,112" fill="#FFFFFF" opacity="0.09"/></g><path d="M120 48 L168 69 L163 130 C160 151 141 168 120 177 C99 168 80 151 77 130 L72 69 Z" fill="none" stroke="#FDE68A" stroke-width="1" opacity="0.48"/><polygon points="120,18 127,26 120,34 113,26" fill="#FDE047" stroke="#92400E" stroke-width="1.2"/>${facetedPLogo(uid,120,108,1.15)}${sparkleStar(102,158,4.8,"#FDE047")}${sparkleStar(120,161,6,"#FEF08A")}${sparkleStar(138,158,4.8,"#FDE047")}${credentialRibbon("ALGO • II",`url(#${uid}-b)`,"#FDE047","#FEFCE8",136,188)}</svg>`;

      case "runtime-optimizer":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#F0F9FF"/><stop offset="32%" stop-color="#00D2FF"/><stop offset="68%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#6366F1"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0F1F3D"/><stop offset="100%" stop-color="#060A16"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0369A1"/><stop offset="50%" stop-color="#4F46E5"/><stop offset="100%" stop-color="#0369A1"/></linearGradient><clipPath id="${uid}-c"><polygon points="${polyPoints(120,112,72,8,22.5)}"/></clipPath></defs><polygon points="${polyPoints(120,112,86,8,22.5)}" fill="none" stroke="url(#${uid}-r)" stroke-width="4" stroke-linejoin="round" opacity="0.72"/><polygon points="${polyPoints(120,112,72,8,22.5)}" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.6" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="40,36 200,36 120,112" fill="#00D2FF" opacity="0.12"/><polygon points="40,36 120,112 40,188" fill="#FFFFFF" opacity="0.06"/></g><polygon points="120,48 178,112 120,176 62,112" fill="none" stroke="#7DD3FC" stroke-width="1.2" opacity="0.5"/>${precisionTicks(120,112,65,32,"#BAE6FD",0.3,8,4.5,2.2)}<polygon points="120,16 130,27 120,38 110,27" fill="#00D2FF" stroke="#F0F9FF" stroke-width="1.3"/>${facetedPLogo(uid,120,108,1.12)}${sparkleStar(92,155,3.6,"#7DD3FC")}${sparkleStar(106,160,4.2,"#BAE6FD")}${sparkleStar(120,162,5.2,"#F0F9FF")}${sparkleStar(134,160,4.2,"#BAE6FD")}${sparkleStar(148,155,3.6,"#7DD3FC")}${credentialRibbon("OPT • III",`url(#${uid}-b)`,"#7DD3FC","#F0F9FF",140,188)}</svg>`;

      case "systems-architect":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#F8FAFC"/><stop offset="40%" stop-color="#CBD5E1"/><stop offset="70%" stop-color="#5EEAD4"/><stop offset="100%" stop-color="#64748B"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#14232C"/><stop offset="100%" stop-color="#070E12"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#334155"/><stop offset="50%" stop-color="#0F766E"/><stop offset="100%" stop-color="#334155"/></linearGradient><clipPath id="${uid}-c"><polygon points="${polyPoints(120,112,72,10,-90)}"/></clipPath></defs><polygon points="${polyPoints(120,112,87,10,-90)}" fill="none" stroke="url(#${uid}-r)" stroke-width="3.2" stroke-linejoin="round" opacity="0.65"/>${precisionTicks(120,112,79,40,"#99F6E4",0.35,4,4.5,2.2)}<polygon points="${polyPoints(120,112,72,10,-90)}" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.8" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="40,36 200,36 40,188" fill="#5EEAD4" opacity="0.09"/><polygon points="40,36 140,36 40,136" fill="#FFFFFF" opacity="0.08"/></g><circle cx="120" cy="112" r="54" fill="none" stroke="#CBD5E1" stroke-width="1" stroke-dasharray="16 8" opacity="0.45"/><polygon points="108,29 114,21 120,27 126,21 132,29 120,34" fill="#99F6E4" stroke="#F8FAFC" stroke-width="1"/>${facetedPLogo(uid,120,110,1.12)}${sparkleStar(96,158,3.8,"#99F6E4")}${sparkleStar(120,162,5.2,"#F8FAFC")}${sparkleStar(144,158,3.8,"#99F6E4")}${credentialRibbon("SYSTEMS • IV",`url(#${uid}-b)`,"#99F6E4","#F8FAFC",148,188)}</svg>`;

      case "kernel-sovereign":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FEF3C7"/><stop offset="32%" stop-color="#FBBF24"/><stop offset="68%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#0071E3"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#14161D"/><stop offset="100%" stop-color="#040507"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#78350F"/><stop offset="50%" stop-color="#1E3A8A"/><stop offset="100%" stop-color="#78350F"/></linearGradient><clipPath id="${uid}-c"><path d="M120 40 L182 65 L175 134 C170 160 146 178 120 189 C94 178 70 160 65 134 L58 65 Z"/></clipPath></defs><polygon points="${rosettePoints(120,112,92,82,12,-90)}" fill="#07080F" fill-opacity="0.65" stroke="url(#${uid}-r)" stroke-width="2.6" stroke-linejoin="round"/>${precisionTicks(120,112,79,48,"#FDE68A",0.38,8,5,2.2)}<path d="M120 40 L182 65 L175 134 C170 160 146 178 120 189 C94 178 70 160 65 134 L58 65 Z" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.6" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="52,36 188,36 52,172" fill="#FBBF24" opacity="0.1"/><polygon points="52,36 140,36 52,124" fill="#38BDF8" opacity="0.08"/></g><path d="M102 33 L108 19 L115 27 L120 13 L125 27 L132 19 L138 33 Z" fill="url(#${uid}-r)" stroke="#FEF9C3" stroke-width="1" stroke-linejoin="round"/><circle cx="120" cy="12" r="2.4" fill="#FFFFFF"/>${sparkleStar(66,62,5,"#FDE047")}${sparkleStar(174,62,5,"#38BDF8")}${facetedPLogo(uid,120,110,1.14)}${credentialRibbon("KERNEL • V",`url(#${uid}-b)`,"#FDE047","#FEFCE8",148,189)}</svg>`;

      case "pythonic-core":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-h" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#10B981"/><stop offset="55%" stop-color="#06B6D4"/><stop offset="100%" stop-color="#059669"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0B2222"/><stop offset="100%" stop-color="#061013"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#064E3B"/><stop offset="50%" stop-color="#047857"/><stop offset="100%" stop-color="#064E3B"/></linearGradient><clipPath id="${uid}-c"><polygon points="${polyPoints(120,112,74,6,-90)}"/></clipPath></defs><polygon points="${polyPoints(120,112,86,6,-90)}" fill="none" stroke="url(#${uid}-h)" stroke-width="3" stroke-linejoin="round" opacity="0.52"/>${[0,1,2,3,4,5].map(i=>{const a=(i*60-90)*(Math.PI/180);return`<circle cx="${(120+86*Math.cos(a)).toFixed(1)}" cy="${(112+86*Math.sin(a)).toFixed(1)}" r="3.4" fill="#10B981" stroke="#064E3B" stroke-width="1"/>`;}).join("")}<polygon points="${polyPoints(120,112,74,6,-90)}" fill="url(#${uid}-p)" stroke="url(#${uid}-h)" stroke-width="4" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="40,36 200,36 40,188" fill="#10B981" opacity="0.09"/><polygon points="40,36 140,36 40,136" fill="#FFFFFF" opacity="0.07"/></g><path d="M74 112 A46 46 0 0 1 120 66" fill="none" stroke="#34D399" stroke-width="2" stroke-linecap="round" opacity="0.72"/><path d="M166 112 A46 46 0 0 1 120 158" fill="none" stroke="#06B6D4" stroke-width="2" stroke-linecap="round" opacity="0.72"/><text x="120" y="34" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11" font-weight="800" fill="#6EE7B7">def()</text>${facetedPLogo(uid,120,112,1.16)}${credentialRibbon("PYTHONIC CORE",`url(#${uid}-b)`,"#34D399","#ECFDF5",152,188)}</svg>`;

      case "bytecode-specialist":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#10B981"/><stop offset="50%" stop-color="#06B6D4"/><stop offset="100%" stop-color="#F59E0B"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0F1F29"/><stop offset="100%" stop-color="#060C11"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0E7490"/><stop offset="55%" stop-color="#0F766E"/><stop offset="100%" stop-color="#B45309"/></linearGradient><clipPath id="${uid}-c"><polygon points="${polyPoints(120,112,72,6,-90)}"/></clipPath></defs><polygon points="${polyPoints(120,112,88,6,-90)}" fill="none" stroke="url(#${uid}-r)" stroke-width="2.5" stroke-linejoin="round" opacity="0.6"/><polygon points="${polyPoints(120,112,80,6,-90)}" fill="none" stroke="#F59E0B" stroke-width="1.2" stroke-dasharray="12 6" opacity="0.7"/>${[0,1,2,3,4,5].map(i=>{const a=(i*60-90)*(Math.PI/180),cx=(120+88*Math.cos(a)).toFixed(1),cy=(112+88*Math.sin(a)).toFixed(1);return`<circle cx="${cx}" cy="${cy}" r="4" fill="#0F172A" stroke="#FDE047" stroke-width="1.3"/><circle cx="${cx}" cy="${cy}" r="1.4" fill="#06B6D4"/>`;}).join("")}<polygon points="${polyPoints(120,112,72,6,-90)}" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="4" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="40,36 200,36 40,188" fill="#06B6D4" opacity="0.08"/><polygon points="40,36 140,36 40,136" fill="#FFFFFF" opacity="0.07"/></g><circle cx="120" cy="112" r="49" fill="none" stroke="#10B981" stroke-width="1.5" stroke-dasharray="22 10" opacity="0.65"/><text x="120" y="34" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="10.5" font-weight="800" fill="#FDE047">0xPY</text>${facetedPLogo(uid,120,112,1.14)}${credentialRibbon("BYTECODE",`url(#${uid}-b)`,"#FDE047","#FFFFFF",142,188)}</svg>`;

      case "cpython-virtuoso":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-h" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#00D2FF"/><stop offset="35%" stop-color="#38BDF8"/><stop offset="70%" stop-color="#8B5CF6"/><stop offset="100%" stop-color="#FBBF24"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#111936"/><stop offset="100%" stop-color="#070A18"/></linearGradient><linearGradient id="${uid}-k" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="#FBBF24"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#1E1B4B"/><stop offset="50%" stop-color="#4C1D95"/><stop offset="100%" stop-color="#1E1B4B"/></linearGradient><clipPath id="${uid}-c"><polygon points="${polyPoints(120,112,66,6,-90)}"/></clipPath></defs><polygon points="${rosettePoints(120,112,92,81,12,-90)}" fill="#090D1C" fill-opacity="0.55" stroke="url(#${uid}-h)" stroke-width="3.2" stroke-linejoin="round"/>${precisionTicks(120,112,78,48,"#C4B5FD",0.42,6,5.5,2.5)}<polygon points="${polyPoints(120,112,66,6,-90)}" fill="url(#${uid}-p)" stroke="url(#${uid}-h)" stroke-width="3" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="48,40 192,40 48,184" fill="#00D2FF" opacity="0.1"/><polygon points="48,40 135,40 48,127" fill="#FFFFFF" opacity="0.08"/></g><ellipse cx="120" cy="112" rx="52" ry="20" fill="none" stroke="url(#${uid}-h)" stroke-width="1.3" opacity="0.55" transform="rotate(-28 120 112)"/><ellipse cx="120" cy="112" rx="52" ry="20" fill="none" stroke="url(#${uid}-h)" stroke-width="1.3" opacity="0.45" transform="rotate(28 120 112)"/><path d="M104 34 L109 21 L116 28 L120 15 L124 28 L131 21 L136 34 Z" fill="url(#${uid}-k)" stroke="#FEF3C7" stroke-width="1" stroke-linejoin="round"/><circle cx="120" cy="14" r="2.4" fill="#FFFFFF"/>${sparkleStar(62,58,5.5,"#00D2FF")}${sparkleStar(178,58,5.5,"#FBBF24")}${facetedPLogo(uid,120,112,1.12)}${credentialRibbon("CPYTHON • CERT",`url(#${uid}-b)`,`url(#${uid}-h)`,"#F8FAFC",152,189)}</svg>`;

      case "streak-3":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#281810"/><stop offset="100%" stop-color="#100906"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#9A3412"/><stop offset="50%" stop-color="#EA580C"/><stop offset="100%" stop-color="#9A3412"/></linearGradient><clipPath id="${uid}-c"><circle cx="120" cy="112" r="68"/></clipPath></defs>${segmentedRing(120,112,82,10,7,5.8,["#EA580C","#F97316","#FB923C","#FDBA74","#FB923C"])}<circle cx="120" cy="112" r="68" fill="url(#${uid}-p)" stroke="#FB923C" stroke-width="2.2" stroke-opacity="0.75"/><g clip-path="url(#${uid}-c)"><polygon points="50,42 190,42 50,182" fill="#FB923C" opacity="0.08"/><polygon points="50,42 140,42 50,132" fill="#FFFFFF" opacity="0.07"/></g><path d="M120 17 C126 24 128 29 125 34 C124 36 122 37 120 37 C118 37 116 36 115 34 C112 29 114 24 120 17 Z" fill="#FB923C" stroke="#FEF3C7" stroke-width="1"/><text x="120" y="120" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text',Inter,sans-serif" font-weight="700" font-size="54" fill="#FFFFFF" letter-spacing="-2">3D</text>${facetedPLogo(uid,120,152,0.44)}${credentialRibbon("3D COMMIT",`url(#${uid}-b)`,"#FDBA74","#FFF7ED",142,188)}</svg>`;

      case "streak-7":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#E0F2FE"/><stop offset="45%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#0284C7"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0C2038"/><stop offset="100%" stop-color="#07101E"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#075985"/><stop offset="50%" stop-color="#0284C7"/><stop offset="100%" stop-color="#075985"/></linearGradient><clipPath id="${uid}-c"><path d="M120 38 L182 68 L170 144 L120 182 L70 144 L58 68 Z"/></clipPath></defs><path d="M120 26 L193 62 L179 149 L120 194 L61 149 L47 62 Z" fill="none" stroke="url(#${uid}-r)" stroke-width="3.2" stroke-linejoin="round" opacity="0.62"/><path d="M120 38 L182 68 L170 144 L120 182 L70 144 L58 68 Z" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.8" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="50,36 190,36 50,176" fill="#38BDF8" opacity="0.09"/><polygon points="50,36 140,36 50,126" fill="#FFFFFF" opacity="0.07"/></g><polygon points="122,16 112,30 119,30 117,40 128,25 121,25" fill="#38BDF8" stroke="#E0F2FE" stroke-width="0.9"/><text x="120" y="122" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text',Inter,sans-serif" font-weight="700" font-size="54" fill="#FFFFFF" letter-spacing="-2">7D</text>${facetedPLogo(uid,120,152,0.44)}${credentialRibbon("7D BUILD",`url(#${uid}-b)`,"#7DD3FC","#F0F9FF",142,188)}</svg>`;

      case "streak-25":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FEF08A"/><stop offset="50%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#EA580C"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2B1E0D"/><stop offset="100%" stop-color="#120C06"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#B45309"/><stop offset="50%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#B45309"/></linearGradient><clipPath id="${uid}-c"><polygon points="${polyPoints(120,112,72,8,22.5)}"/></clipPath></defs><polygon points="${polyPoints(120,112,88,8,22.5)}" fill="none" stroke="url(#${uid}-r)" stroke-width="3" stroke-linejoin="round" opacity="0.65"/>${precisionTicks(120,112,80,32,"#FDE047",0.38,4,5,2.5)}<polygon points="${polyPoints(120,112,72,8,22.5)}" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.8" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="40,36 200,36 40,188" fill="#FBBF24" opacity="0.09"/><polygon points="40,36 140,36 40,136" fill="#FFFFFF" opacity="0.08"/></g><path d="M98 32 L113 28 L120 19 L127 28 L142 32 L125 36 L120 40 L115 36 Z" fill="url(#${uid}-r)" stroke="#FEF9C3" stroke-width="0.9"/><text x="120" y="122" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text',Inter,sans-serif" font-weight="700" font-size="52" fill="#FFFFFF" letter-spacing="-2">25</text>${facetedPLogo(uid,120,152,0.44)}${credentialRibbon("25D SHIP",`url(#${uid}-b)`,"#FDE047","#FFFBEB",142,188)}</svg>`;

      case "streak-50":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#00D2FF"/><stop offset="28%" stop-color="#38BDF8"/><stop offset="56%" stop-color="#8B5CF6"/><stop offset="80%" stop-color="#EC4899"/><stop offset="100%" stop-color="#FBBF24"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#111827"/><stop offset="100%" stop-color="#070A12"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#1E1B4B"/><stop offset="50%" stop-color="#701A75"/><stop offset="100%" stop-color="#78350F"/></linearGradient><clipPath id="${uid}-c"><circle cx="120" cy="112" r="64"/></clipPath></defs><polygon points="${rosettePoints(120,112,94,83,16,-90)}" fill="#090D18" fill-opacity="0.58" stroke="url(#${uid}-r)" stroke-width="2.8" stroke-linejoin="round"/>${precisionTicks(120,112,79,60,"#E2E8F0",0.34,6,5.2,2.2)}<circle cx="120" cy="112" r="64" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.2"/><g clip-path="url(#${uid}-c)"><polygon points="48,40 192,40 48,184" fill="#00D2FF" opacity="0.09"/><polygon points="48,40 135,40 48,127" fill="#FFFFFF" opacity="0.08"/></g><path d="M104 33 L109 20 L116 27 L120 14 L124 27 L131 20 L136 33 Z" fill="url(#${uid}-r)" stroke="#FFFFFF" stroke-width="0.9" stroke-linejoin="round"/>${sparkleStar(58,56,5.2,"#00D2FF")}${sparkleStar(182,56,5.2,"#FBBF24")}<text x="120" y="121" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text',Inter,sans-serif" font-weight="700" font-size="50" fill="#FFFFFF" letter-spacing="-2">50</text>${facetedPLogo(uid,120,150,0.42)}${credentialRibbon("50D COMPILER",`url(#${uid}-b)`,`url(#${uid}-r)`,"#FFFFFF",150,189)}</svg>`;

      case "streak-100":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FDE047"/><stop offset="30%" stop-color="#00D2FF"/><stop offset="65%" stop-color="#6366F1"/><stop offset="100%" stop-color="#F472B6"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0D1628"/><stop offset="100%" stop-color="#050811"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0369A1"/><stop offset="50%" stop-color="#4338CA"/><stop offset="100%" stop-color="#92400E"/></linearGradient><clipPath id="${uid}-c"><circle cx="120" cy="112" r="64"/></clipPath></defs>${segmentedRing(120,112,86,12,6,4.5,["#00D2FF","#38BDF8","#6366F1","#8B5CF6","#EC4899","#FBBF24"])}${precisionTicks(120,112,77,60,"#E0F2FE",0.38,5,5,2.2)}<circle cx="120" cy="112" r="64" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.6"/><g clip-path="url(#${uid}-c)"><polygon points="48,40 192,40 48,184" fill="#00D2FF" opacity="0.11"/><polygon points="48,40 135,40 48,127" fill="#FFFFFF" opacity="0.09"/></g><polygon points="120,13 128,23 120,33 112,23" fill="url(#${uid}-r)" stroke="#FFFFFF" stroke-width="1.1"/>${sparkleStar(54,58,5.2,"#FDE047")}${sparkleStar(186,58,5.2,"#00D2FF")}<text x="120" y="121" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text',Inter,sans-serif" font-weight="700" font-size="46" fill="#FFFFFF" letter-spacing="-2">100</text>${facetedPLogo(uid,120,150,0.42)}${credentialRibbon("100D KERNEL",`url(#${uid}-b)`,`url(#${uid}-r)`,"#FFFFFF",150,189)}</svg>`;

      case "dsa-architect":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#818CF8"/><stop offset="50%" stop-color="#6366F1"/><stop offset="100%" stop-color="#00D2FF"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#171A38"/><stop offset="100%" stop-color="#0B0D1E"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#312E81"/><stop offset="50%" stop-color="#4338CA"/><stop offset="100%" stop-color="#0369A1"/></linearGradient><clipPath id="${uid}-c"><polygon points="${polyPoints(120,112,72,6,-90)}"/></clipPath></defs><polygon points="${polyPoints(120,112,86,6,-90)}" fill="none" stroke="url(#${uid}-r)" stroke-width="2.6" stroke-linejoin="round" opacity="0.6"/>${[0,1,2,3,4,5].map(i=>{const a=(i*60-90)*(Math.PI/180);return`<circle cx="${(120+86*Math.cos(a)).toFixed(1)}" cy="${(112+86*Math.sin(a)).toFixed(1)}" r="4" fill="#00D2FF" stroke="#1E1B4B" stroke-width="1.2"/>`;}).join("")}<polygon points="${polyPoints(120,112,72,6,-90)}" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.8" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="40,36 200,36 40,188" fill="#6366F1" opacity="0.12"/><polygon points="40,36 140,36 40,136" fill="#FFFFFF" opacity="0.06"/></g><path d="M120 20 L108 32 M120 20 L132 32" stroke="#818CF8" stroke-width="1.8" stroke-linecap="round"/><circle cx="120" cy="20" r="3" fill="#00D2FF"/><circle cx="108" cy="32" r="2.6" fill="#A5B4FC"/><circle cx="132" cy="32" r="2.6" fill="#A5B4FC"/>${facetedPLogo(uid,120,112,1.14)}${credentialRibbon("MCQ ARCHITECT",`url(#${uid}-b)`,"#818CF8","#EEF2FF",152,188)}</svg>`;

      case "query-engine":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#5EEAD4"/><stop offset="50%" stop-color="#14B8A6"/><stop offset="100%" stop-color="#475569"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0D2626"/><stop offset="100%" stop-color="#081416"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#115E59"/><stop offset="50%" stop-color="#0F766E"/><stop offset="100%" stop-color="#334155"/></linearGradient><clipPath id="${uid}-c"><path d="M120 38 L180 62 L173 132 C168 158 145 178 120 188 C95 178 72 158 67 132 L60 62 Z"/></clipPath></defs><path d="M120 26 L191 55 L183 135 C177 166 150 188 120 200 C90 188 63 166 57 135 L49 55 Z" fill="none" stroke="url(#${uid}-r)" stroke-width="2.8" stroke-linejoin="round" opacity="0.62"/><path d="M120 38 L180 62 L173 132 C168 158 145 178 120 188 C95 178 72 158 67 132 L60 62 Z" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.8" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><polygon points="50,36 190,36 50,176" fill="#14B8A6" opacity="0.1"/><polygon points="50,36 135,36 50,121" fill="#FFFFFF" opacity="0.06"/></g><g fill="none" stroke="#5EEAD4" stroke-width="1.6"><ellipse cx="120" cy="21" rx="11" ry="4" fill="#0F766E" fill-opacity="0.5"/><path d="M109 21 v11 a11 4 0 0 0 22 0 v-11"/><path d="M109 26.5 a11 4 0 0 0 22 0"/></g>${facetedPLogo(uid,120,112,1.12)}${credentialRibbon("QUERY ENGINE",`url(#${uid}-b)`,"#5EEAD4","#F0FDFA",148,188)}</svg>`;

      case "neural-systems":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#D946EF"/><stop offset="50%" stop-color="#8B5CF6"/><stop offset="100%" stop-color="#38BDF8"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#221238"/><stop offset="100%" stop-color="#0D071A"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#701A75"/><stop offset="50%" stop-color="#5B21B6"/><stop offset="100%" stop-color="#0369A1"/></linearGradient><clipPath id="${uid}-c"><circle cx="120" cy="112" r="68"/></clipPath></defs><circle cx="120" cy="112" r="83" fill="none" stroke="url(#${uid}-r)" stroke-width="3.2" stroke-dasharray="28 10" opacity="0.72"/>${precisionTicks(120,112,75,36,"#F0ABFC",0.35,6,4.5,2)}<circle cx="120" cy="112" r="68" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.4"/><g clip-path="url(#${uid}-c)"><polygon points="50,42 190,42 50,182" fill="#D946EF" opacity="0.1"/><polygon points="50,42 140,42 50,132" fill="#FFFFFF" opacity="0.08"/></g>${sparkleStar(120,26,9,"#F0ABFC")}${sparkleStar(105,31,4,"#38BDF8")}${sparkleStar(135,31,4,"#A855F7")}${facetedPLogo(uid,120,112,1.14)}${credentialRibbon("1200+ PTS",`url(#${uid}-b)`,"#F0ABFC","#FDF4FF",148,188)}</svg>`;

      case "fullstack-compiler":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38BDF8"/><stop offset="50%" stop-color="#2563EB"/><stop offset="100%" stop-color="#00D2FF"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0F203D"/><stop offset="100%" stop-color="#081020"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#1E40AF"/><stop offset="50%" stop-color="#0284C7"/><stop offset="100%" stop-color="#1E40AF"/></linearGradient><clipPath id="${uid}-c"><rect x="52" y="44" width="136" height="136" rx="30"/></clipPath></defs><rect x="40" y="32" width="160" height="160" rx="36" fill="none" stroke="url(#${uid}-r)" stroke-width="2.6" opacity="0.58"/><rect x="52" y="44" width="136" height="136" rx="30" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.8"/><g clip-path="url(#${uid}-c)"><polygon points="48,40 192,40 48,184" fill="#38BDF8" opacity="0.09"/><polygon points="48,40 140,40 48,132" fill="#FFFFFF" opacity="0.07"/></g><text x="120" y="34" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11.5" font-weight="800" fill="#7DD3FC">{ }</text>${facetedPLogo(uid,120,112,1.14)}${credentialRibbon("FULL-STACK",`url(#${uid}-b)`,"#7DD3FC","#F0F9FF",148,188)}</svg>`;

      case "o1-speedrunner":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FBBF24"/><stop offset="48%" stop-color="#F97316"/><stop offset="100%" stop-color="#F43F5E"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2E1216"/><stop offset="100%" stop-color="#14080A"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#9A3412"/><stop offset="50%" stop-color="#BE123C"/><stop offset="100%" stop-color="#9A3412"/></linearGradient><clipPath id="${uid}-c"><circle cx="120" cy="112" r="68"/></clipPath></defs><circle cx="120" cy="112" r="82" fill="none" stroke="url(#${uid}-r)" stroke-width="4" stroke-dasharray="18 8" opacity="0.72"/>${precisionTicks(120,112,74,24,"#FDBA74",0.42,3,6,3)}<circle cx="120" cy="112" r="68" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.6"/><g clip-path="url(#${uid}-c)"><polygon points="50,42 190,42 50,182" fill="#F43F5E" opacity="0.1"/><polygon points="50,42 140,42 50,132" fill="#FFFFFF" opacity="0.07"/></g><path d="M108 32 L120 20 L132 32 M112 37 L120 29 L128 37" fill="none" stroke="#FBBF24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${facetedPLogo(uid,120,112,1.14)}${credentialRibbon("O(1) SPEED",`url(#${uid}-b)`,"#FDBA74","#FFF1F2",148,188)}</svg>`;

      case "edge-case-debugger":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6EE7B7"/><stop offset="50%" stop-color="#10B981"/><stop offset="100%" stop-color="#475569"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#10241E"/><stop offset="100%" stop-color="#091310"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#065F46"/><stop offset="50%" stop-color="#047857"/><stop offset="100%" stop-color="#1E293B"/></linearGradient><clipPath id="${uid}-c"><path d="M120 38 L180 62 L173 132 C168 158 145 178 120 188 C95 178 72 158 67 132 L60 62 Z"/></clipPath></defs><path d="M120 26 L191 55 L183 135 C177 166 150 188 120 200 C90 188 63 166 57 135 L49 55 Z" fill="none" stroke="url(#${uid}-r)" stroke-width="2.6" stroke-linejoin="round" opacity="0.6"/><path d="M120 38 L180 62 L173 132 C168 158 145 178 120 188 C95 178 72 158 67 132 L60 62 Z" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.8" stroke-linejoin="round"/><g clip-path="url(#${uid}-c)"><circle cx="120" cy="112" r="54" fill="none" stroke="#34D399" stroke-width="0.9" opacity="0.22"/><circle cx="120" cy="112" r="34" fill="none" stroke="#34D399" stroke-width="0.9" opacity="0.25"/><polygon points="50,36 190,36 50,176" fill="#34D399" opacity="0.08"/></g><circle cx="120" cy="25" r="7" fill="none" stroke="#6EE7B7" stroke-width="1.5"/><line x1="120" y1="15" x2="120" y2="35" stroke="#6EE7B7" stroke-width="1.2"/><line x1="110" y1="25" x2="130" y2="25" stroke="#6EE7B7" stroke-width="1.2"/><circle cx="120" cy="25" r="2" fill="#FFFFFF"/>${facetedPLogo(uid,120,112,1.12)}${credentialRibbon("DEBUGGER",`url(#${uid}-b)`,"#6EE7B7","#ECFDF5",144,188)}</svg>`;

      case "nye-countdown-coder":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FDE047"/><stop offset="55%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#38BDF8"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1A1A22"/><stop offset="100%" stop-color="#090B12"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#78350F"/><stop offset="50%" stop-color="#B45309"/><stop offset="100%" stop-color="#0C4A6E"/></linearGradient></defs>${precisionTicks(120,112,80,48,"#FDE68A",0.36,4,5,2)}<circle cx="120" cy="112" r="66" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.6"/><path d="M120 72v40l24 14" fill="none" stroke="#FEF08A" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="120" cy="112" r="5.5" fill="#38BDF8"/>${sparkleStar(72,72,5,"#FDE047")}${sparkleStar(168,72,4.5,"#38BDF8")}${credentialRibbon("NYE COUNTDOWN",`url(#${uid}-b)`,"#FDE047","#FEFCE8",154,189)}</svg>`;

      case "midnight-2027-pioneer":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FEF08A"/><stop offset="45%" stop-color="#FBBF24"/><stop offset="100%" stop-color="#38BDF8"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#18181B"/><stop offset="100%" stop-color="#07080D"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#1E1B4B"/><stop offset="50%" stop-color="#92400E"/><stop offset="100%" stop-color="#1E1B4B"/></linearGradient></defs><polygon points="${rosettePoints(120,112,92,80,16,-90)}" fill="#090B12" fill-opacity="0.6" stroke="url(#${uid}-r)" stroke-width="2.8" stroke-linejoin="round"/><circle cx="120" cy="112" r="64" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.6"/>${sparkleStar(66,64,5.5,"#FEF08A")}${sparkleStar(174,64,5.5,"#38BDF8")}<text x="120" y="122" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display',Inter,sans-serif" font-weight="800" font-size="42" fill="#FEF9C3" letter-spacing="-1.5">2027</text>${facetedPLogo(uid,120,150,0.4)}${credentialRibbon("MIDNIGHT 12AM",`url(#${uid}-b)`,"#FDE047","#FEFCE8",152,189)}</svg>`;

      case "ny-2027-spark":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38BDF8"/><stop offset="50%" stop-color="#FBBF24"/><stop offset="100%" stop-color="#F43F5E"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0F172A"/><stop offset="100%" stop-color="#060812"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#0C4A6E"/><stop offset="50%" stop-color="#92400E"/><stop offset="100%" stop-color="#881337"/></linearGradient></defs><polygon points="${polyPoints(120,112,84,6,-90)}" fill="none" stroke="url(#${uid}-r)" stroke-width="2.6" opacity="0.65"/><polygon points="${polyPoints(120,112,70,6,-90)}" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.6" stroke-linejoin="round"/><path d="M120 68l10 30 30 10-30 10-10 30-10-30-30-10 30-10Z" fill="url(#${uid}-r)"/><circle cx="120" cy="108" r="6" fill="#FFFFFF"/>${credentialRibbon("2027 SPARK",`url(#${uid}-b)`,"#7DD3FC","#F0F9FF",148,189)}</svg>`;

      case "dsa-50":
      case "dsa-100":
      case "dsa-200":
      case "dsa-500":
      case "dsa-1000":
      case "dsa-1500": {
        const meta = {
          "dsa-50":   ["#38BDF8", "#0284C7", "#0C4A6E", "50",   "DSA • 50"],
          "dsa-100":  ["#2DD4BF", "#0D9488", "#134E4A", "100",  "DSA • 100"],
          "dsa-200":  ["#818CF8", "#4F46E5", "#312E81", "200",  "DSA • 200"],
          "dsa-500":  ["#C084FC", "#9333EA", "#581C87", "500",  "DSA • 500"],
          "dsa-1000": ["#FBBF24", "#D97706", "#78350F", "1K",   "DSA • 1000"],
          "dsa-1500": ["#FEF08A", "#F59E0B", "#713F12", "1.5K", "DSA • 1500"]
        }[id];
        const [c1, c2, c3, big, rib] = meta;
        const sides = id === "dsa-1500" ? 12 : (id === "dsa-1000" ? 10 : (id === "dsa-500" ? 8 : 6));
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="55%" stop-color="${c2}"/><stop offset="100%" stop-color="${c1}"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141824"/><stop offset="100%" stop-color="#07090F"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="${c3}"/><stop offset="50%" stop-color="${c2}"/><stop offset="100%" stop-color="${c3}"/></linearGradient></defs><polygon points="${rosettePoints(120,112,92,80,sides,-90)}" fill="#07090F" fill-opacity="0.6" stroke="url(#${uid}-r)" stroke-width="2.6" stroke-linejoin="round"/>${precisionTicks(120,112,77,36,c1,0.34,7,5,2.0)}<polygon points="${polyPoints(120,112,67,sides,-90)}" fill="url(#${uid}-p)" stroke="url(#${uid}-r)" stroke-width="3.6" stroke-linejoin="round"/><circle cx="120" cy="112" r="52" fill="none" stroke="${c1}" stroke-width="1.2" opacity="0.28"/>${sparkleStar(120,22,id==="dsa-1500"?9:6,c1)}${id==="dsa-1000"||id==="dsa-1500"?sparkleStar(54,62,4.5,c1)+sparkleStar(186,62,4.5,c1):""}<text x="120" y="106" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display',Inter,sans-serif" font-weight="800" font-size="${big.length>3?28:34}" fill="${c1}" letter-spacing="-0.5">${big}</text><text x="120" y="128" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Text',Inter,sans-serif" font-weight="600" font-size="11" fill="#E2E8F0" letter-spacing="2.2">DSA</text>${credentialRibbon(rib,`url(#${uid}-b)`,c1,"#F8FAFC",148,189)}</svg>`;
      }

      case "streak-200":
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-f" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FDE047"/><stop offset="45%" stop-color="#FB7185"/><stop offset="100%" stop-color="#BE123C"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1E0C12"/><stop offset="100%" stop-color="#090407"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#881337"/><stop offset="50%" stop-color="#E11D48"/><stop offset="100%" stop-color="#881337"/></linearGradient></defs><polygon points="${rosettePoints(120,112,92,81,16,-90)}" fill="#090407" fill-opacity="0.6" stroke="url(#${uid}-f)" stroke-width="2.8" stroke-linejoin="round"/>${precisionTicks(120,112,77,40,"#FDA4AF",0.35,7,5,2.1)}<circle cx="120" cy="112" r="65" fill="url(#${uid}-p)" stroke="url(#${uid}-f)" stroke-width="3.6"/><path d="M120 60c14 18 28 31 28 50a28 28 0 1 1-56 0c0-15 8-26 16-36-2 9 3 14 9 14 3-10 3-19 3-28Z" fill="url(#${uid}-f)" opacity="0.22"/><text x="120" y="110" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display',Inter,sans-serif" font-weight="800" font-size="34" fill="#FDE047" letter-spacing="-0.8">200</text><text x="120" y="130" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Text',Inter,sans-serif" font-weight="600" font-size="11" fill="#FFE4E6" letter-spacing="2">DAY STREAK</text>${sparkleStar(120,22,8,"#FDE047")}${sparkleStar(58,64,4.5,"#FB7185")}${sparkleStar(182,64,4.5,"#FB7185")}${credentialRibbon("200D SOVEREIGN",`url(#${uid}-b)`,"#FDA4AF","#FFF1F2",148,189)}</svg>`;

      case "code-vanguard":
      default:
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="100%" height="100%"><defs><linearGradient id="${uid}-h" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#F8FAFC"/><stop offset="30%" stop-color="#FDE047"/><stop offset="65%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#CBD5E1"/></linearGradient><linearGradient id="${uid}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1E2030"/><stop offset="100%" stop-color="#090B12"/></linearGradient><linearGradient id="${uid}-b" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#334155"/><stop offset="50%" stop-color="#854D0E"/><stop offset="100%" stop-color="#334155"/></linearGradient><clipPath id="${uid}-c"><circle cx="120" cy="112" r="65"/></clipPath></defs><polygon points="${rosettePoints(120,112,92,82,14,-90)}" fill="#090B12" fill-opacity="0.55" stroke="url(#${uid}-h)" stroke-width="2.8" stroke-linejoin="round"/>${precisionTicks(120,112,78,42,"#FEF08A",0.35,7,5,2.2)}<circle cx="120" cy="112" r="65" fill="url(#${uid}-p)" stroke="url(#${uid}-h)" stroke-width="3.4"/><g clip-path="url(#${uid}-c)"><polygon points="48,40 192,40 48,184" fill="#FDE047" opacity="0.09"/><polygon points="48,40 135,40 48,127" fill="#FFFFFF" opacity="0.08"/></g><path d="M74 140 A54 54 0 0 1 74 84" fill="none" stroke="#FDE047" stroke-width="2" stroke-linecap="round" opacity="0.72"/><path d="M166 140 A54 54 0 0 0 166 84" fill="none" stroke="#FDE047" stroke-width="2" stroke-linecap="round" opacity="0.72"/>${sparkleStar(120,22,8,"#FDE047")}${sparkleStar(60,60,4.5,"#38BDF8")}${sparkleStar(180,60,4.5,"#F8FAFC")}${facetedPLogo(uid,120,108,1.08)}<text x="120" y="160" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text',Inter,sans-serif" font-weight="700" font-size="14" fill="#FEF08A" letter-spacing="1.2">TOP 1%</text>${credentialRibbon("VANGUARD • 1%",`url(#${uid}-b)`,"#FDE047","#FEFCE8",148,189)}</svg>`;
    }
  }

  function evaluateUserBadges(stats) {
    const s = {
      pts: Number(stats.total_points || 0),
      solved: Number(stats.solved_count || 0),
      dsaSolved: Number(stats.dsa_solved || 0),
      codingScore: Number(stats.coding_score || 0),
      mcqScore: Number(stats.mcq_score || 0),
      mockScore: Number(stats.mock_score || 0),
      mcqBest: Number(stats.topics345_best_accuracy || stats.best_mcq_accuracy || 0),
      rank: Number(stats.rank || 0),
      bestStreak: Math.max(
        Number((stats.streak && (stats.streak.best || stats.streak.longest_streak)) || 0),
        Number((stats.streak && (stats.streak.current || stats.streak.current_streak)) || 0)
      )
    };
    return BADGES.map((b) => Object.assign({}, b, b.evalStat(s)));
  }


  // ==================== LIVE DYNAMIC RARITY & 20 UNIQUE BADGE ANIMATIONS ====================
  let _rarityPromise = null;
  let _rarityCache = null;

  function fetchLiveRarity() {
    if (_rarityCache) return Promise.resolve(_rarityCache);
    if (!_rarityPromise) {
      _rarityPromise = fetch("/api/badges/rarity")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && d.badges) _rarityCache = d;
          return _rarityCache;
        })
        .catch(() => null);
    }
    return _rarityPromise;
  }

  function getDynamicRarity(badgeId) {
    const b = resolveBadge(badgeId);
    const id = b ? b.id : badgeId;
    const entry = _rarityCache && _rarityCache.badges && _rarityCache.badges[id];
    if (entry) {
      const pctLabel = entry.holders === 0 ? "0% earned" : `${entry.pct}% earned`;
      return { rarity: entry.rarity, holders: entry.holders, total: entry.total_users, pct: entry.pct, label: pctLabel };
    }
    return { rarity: (b && b.rarity) || "Rare", holders: null, total: null, pct: null, label: (b && b.percentile) || "Verified" };
  }

  // Each of the 20 badges has its own signature entrance + subtle idle motion
  const BADGE_ANIM_PROFILES = {
    "syntax-forger": {
      label: "Anvil Forge Slam",
      enter: [
        { opacity: 0, transform: "translateY(-95px) scale(2.4)", filter: "brightness(2.4)" },
        { opacity: 1, transform: "translateY(10px) scale(0.86)", filter: "brightness(1.5)", offset: 0.56 },
        { opacity: 1, transform: "translateY(-4px) scale(1.06)", filter: "brightness(1.15)", offset: 0.78 },
        { opacity: 1, transform: "translateY(0) scale(1)", filter: "brightness(1)" }
      ],
      dur: 680,
      idle: [{ transform: "translateY(0px)" }, { transform: "translateY(-5px)" }, { transform: "translateY(0px)" }],
      idleDur: 3600
    },
    "algorithm-crafter": {
      label: "Golden 3D Coin Flip",
      enter: [
        { opacity: 0, transform: "perspective(800px) rotateY(360deg) scale(2.2)", filter: "brightness(2.2)" },
        { opacity: 1, transform: "perspective(800px) rotateY(22deg) scale(0.92)", filter: "brightness(1.4)", offset: 0.62 },
        { opacity: 1, transform: "perspective(800px) rotateY(-8deg) scale(1.05)", filter: "brightness(1.1)", offset: 0.82 },
        { opacity: 1, transform: "perspective(800px) rotateY(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 820,
      idle: [{ transform: "perspective(700px) rotateY(-6deg)" }, { transform: "perspective(700px) rotateY(6deg)" }, { transform: "perspective(700px) rotateY(-6deg)" }],
      idleDur: 4400
    },
    "runtime-optimizer": {
      label: "Diamond Prism Warp",
      enter: [
        { opacity: 0, transform: "scale(0.15) rotate(-135deg)", filter: "brightness(3) hue-rotate(45deg)" },
        { opacity: 1, transform: "scale(1.22) rotate(12deg)", filter: "brightness(1.6) hue-rotate(0deg)", offset: 0.58 },
        { opacity: 1, transform: "scale(0.94) rotate(-4deg)", filter: "brightness(1.15)", offset: 0.8 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 760,
      idle: [{ transform: "scale(1) rotate(0deg)" }, { transform: "scale(1.04) rotate(2deg)" }, { transform: "scale(1) rotate(0deg)" }],
      idleDur: 3800
    },
    "systems-architect": {
      label: "Orbital Decagon Lock",
      enter: [
        { opacity: 0, transform: "scale(2.6) rotate(180deg)", filter: "brightness(2.2)" },
        { opacity: 1, transform: "scale(0.9) rotate(-10deg)", filter: "brightness(1.4)", offset: 0.62 },
        { opacity: 1, transform: "scale(1.05) rotate(3deg)", filter: "brightness(1.1)", offset: 0.82 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 780,
      idle: [{ transform: "translateY(0px) rotate(0deg)" }, { transform: "translateY(-4px) rotate(-2deg)" }, { transform: "translateY(0px) rotate(0deg)" }],
      idleDur: 4200
    },
    "kernel-sovereign": {
      label: "Sovereign Crown Slam",
      enter: [
        { opacity: 0, transform: "scale(3.4) translateY(-70px) rotate(-22deg)", filter: "brightness(3) saturate(1.6)" },
        { opacity: 1, transform: "scale(0.82) translateY(10px) rotate(5deg)", filter: "brightness(1.8)", offset: 0.54 },
        { opacity: 1, transform: "scale(1.12) translateY(-5px) rotate(-2deg)", filter: "brightness(1.25)", offset: 0.78 },
        { opacity: 1, transform: "scale(1) translateY(0) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 880,
      idle: [{ transform: "translateY(0px) scale(1)" }, { transform: "translateY(-6px) scale(1.03)" }, { transform: "translateY(0px) scale(1)" }],
      idleDur: 3400
    },
    "pythonic-core": {
      label: "Emerald Helix Spiral",
      enter: [
        { opacity: 0, transform: "scale(0.3) rotate(-240deg) translateY(40px)", filter: "brightness(2.2)" },
        { opacity: 1, transform: "scale(1.14) rotate(12deg) translateY(-6px)", filter: "brightness(1.3)", offset: 0.64 },
        { opacity: 1, transform: "scale(1) rotate(0deg) translateY(0)", filter: "brightness(1)" }
      ],
      dur: 760,
      idle: [{ transform: "translateY(0px)" }, { transform: "translateY(-5px)" }, { transform: "translateY(0px)" }],
      idleDur: 3600
    },
    "bytecode-specialist": {
      label: "Glitch-Compile Materialize",
      enter: [
        { opacity: 0, transform: "translateX(-44px) skewX(24deg) scale(1.6)", filter: "brightness(2.6)" },
        { opacity: 0.85, transform: "translateX(26px) skewX(-18deg) scale(0.92)", filter: "brightness(1.8)", offset: 0.28 },
        { opacity: 0.95, transform: "translateX(-12px) skewX(10deg) scale(1.08)", filter: "brightness(1.4)", offset: 0.56 },
        { opacity: 1, transform: "translateX(4px) skewX(-3deg) scale(0.98)", filter: "brightness(1.1)", offset: 0.78 },
        { opacity: 1, transform: "translateX(0) skewX(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 720,
      idle: [{ transform: "translateY(0px)" }, { transform: "translateY(-4px)" }, { transform: "translateY(0px)" }],
      idleDur: 3200
    },
    "cpython-virtuoso": {
      label: "Holographic Ascension",
      enter: [
        { opacity: 0, transform: "perspective(800px) translateY(80px) rotateX(45deg) scale(0.55)", filter: "brightness(2.5) hue-rotate(-30deg)" },
        { opacity: 1, transform: "perspective(800px) translateY(-10px) rotateX(-8deg) scale(1.1)", filter: "brightness(1.4) hue-rotate(0deg)", offset: 0.65 },
        { opacity: 1, transform: "perspective(800px) translateY(0) rotateX(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 840,
      idle: [{ transform: "perspective(700px) translateY(0) rotateX(0deg)" }, { transform: "perspective(700px) translateY(-6px) rotateX(6deg)" }, { transform: "perspective(700px) translateY(0) rotateX(0deg)" }],
      idleDur: 4000
    },
    "streak-3": {
      label: "Flame Ignition Pop",
      enter: [
        { opacity: 0, transform: "scale(0.2) translateY(30px)", filter: "brightness(2.8)" },
        { opacity: 1, transform: "scale(1.24) translateY(-10px)", filter: "brightness(1.5)", offset: 0.52 },
        { opacity: 1, transform: "scale(0.95) translateY(2px)", filter: "brightness(1.1)", offset: 0.78 },
        { opacity: 1, transform: "scale(1) translateY(0)", filter: "brightness(1)" }
      ],
      dur: 650,
      idle: [{ transform: "scale(1)" }, { transform: "scale(1.045)" }, { transform: "scale(1)" }],
      idleDur: 2800
    },
    "streak-7": {
      label: "Thunderbolt Strike",
      enter: [
        { opacity: 0, transform: "translate(50px, -90px) scale(2.1) skewX(-16deg)", filter: "brightness(3)" },
        { opacity: 1, transform: "translate(-6px, 8px) scale(0.88) skewX(6deg)", filter: "brightness(1.7)", offset: 0.48 },
        { opacity: 1, transform: "translate(2px, -3px) scale(1.06) skewX(0deg)", filter: "brightness(1.15)", offset: 0.74 },
        { opacity: 1, transform: "translate(0, 0) scale(1) skewX(0deg)", filter: "brightness(1)" }
      ],
      dur: 640,
      idle: [{ transform: "translateY(0)" }, { transform: "translateY(-5px)" }, { transform: "translateY(0)" }],
      idleDur: 3000
    },
    "streak-25": {
      label: "Solar Wing Expansion",
      enter: [
        { opacity: 0, transform: "scaleX(0.15) scaleY(1.8)", filter: "brightness(2.6)" },
        { opacity: 1, transform: "scaleX(1.18) scaleY(0.9)", filter: "brightness(1.5)", offset: 0.56 },
        { opacity: 1, transform: "scaleX(0.96) scaleY(1.04)", filter: "brightness(1.1)", offset: 0.8 },
        { opacity: 1, transform: "scaleX(1) scaleY(1)", filter: "brightness(1)" }
      ],
      dur: 740,
      idle: [{ transform: "translateY(0) scale(1)" }, { transform: "translateY(-5px) scale(1.03)" }, { transform: "translateY(0) scale(1)" }],
      idleDur: 3500
    },
    "streak-50": {
      label: "Supernova Sunburst",
      enter: [
        { opacity: 0, transform: "scale(0.1) rotate(220deg)", filter: "brightness(3.4)" },
        { opacity: 1, transform: "scale(1.28) rotate(-12deg)", filter: "brightness(1.8)", offset: 0.54 },
        { opacity: 1, transform: "scale(0.94) rotate(4deg)", filter: "brightness(1.2)", offset: 0.78 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 820,
      idle: [{ transform: "rotate(0deg) scale(1)" }, { transform: "rotate(3deg) scale(1.035)" }, { transform: "rotate(0deg) scale(1)" }],
      idleDur: 3800
    },
    "streak-100": {
      label: "Aurora Orbital Ring",
      enter: [
        { opacity: 0, transform: "perspective(800px) rotateX(70deg) rotateZ(-90deg) scale(2.4)", filter: "brightness(3)" },
        { opacity: 1, transform: "perspective(800px) rotateX(-12deg) rotateZ(10deg) scale(0.92)", filter: "brightness(1.5)", offset: 0.6 },
        { opacity: 1, transform: "perspective(800px) rotateX(0deg) rotateZ(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 880,
      idle: [{ transform: "perspective(700px) rotateY(-5deg) translateY(0)" }, { transform: "perspective(700px) rotateY(5deg) translateY(-6px)" }, { transform: "perspective(700px) rotateY(-5deg) translateY(0)" }],
      idleDur: 4200
    },
    "dsa-architect": {
      label: "Node-Graph Snap",
      enter: [
        { opacity: 0, transform: "scale(2.1) rotate(-90deg)", filter: "brightness(2.2)" },
        { opacity: 1, transform: "scale(0.9) rotate(8deg)", filter: "brightness(1.4)", offset: 0.58 },
        { opacity: 1, transform: "scale(1.05) rotate(-3deg)", filter: "brightness(1.1)", offset: 0.8 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 720,
      idle: [{ transform: "translateY(0)" }, { transform: "translateY(-4px)" }, { transform: "translateY(0)" }],
      idleDur: 3600
    },
    "query-engine": {
      label: "Vault Seal Lock",
      enter: [
        { opacity: 0, transform: "scale(1.9) rotate(120deg)", filter: "brightness(2)" },
        { opacity: 1, transform: "scale(0.94) rotate(-6deg)", filter: "brightness(1.3)", offset: 0.64 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 740,
      idle: [{ transform: "translateY(0)" }, { transform: "translateY(-4px)" }, { transform: "translateY(0)" }],
      idleDur: 4000
    },
    "neural-systems": {
      label: "Synapse Surge",
      enter: [
        { opacity: 0, transform: "scale(0.25)", filter: "brightness(3) blur(8px)" },
        { opacity: 1, transform: "scale(1.2)", filter: "brightness(1.7) blur(0px)", offset: 0.52 },
        { opacity: 1, transform: "scale(0.95)", filter: "brightness(1.15)", offset: 0.78 },
        { opacity: 1, transform: "scale(1)", filter: "brightness(1)" }
      ],
      dur: 760,
      idle: [{ transform: "scale(1)", filter: "brightness(1)" }, { transform: "scale(1.045)", filter: "brightness(1.12)" }, { transform: "scale(1)", filter: "brightness(1)" }],
      idleDur: 3200
    },
    "fullstack-compiler": {
      label: "Bracket Compile Build",
      enter: [
        { opacity: 0, transform: "scaleY(0.2) scaleX(1.6)", filter: "brightness(2.2)" },
        { opacity: 1, transform: "scaleY(1.15) scaleX(0.9)", filter: "brightness(1.3)", offset: 0.55 },
        { opacity: 1, transform: "scaleY(0.96) scaleX(1.04)", filter: "brightness(1.08)", offset: 0.78 },
        { opacity: 1, transform: "scaleY(1) scaleX(1)", filter: "brightness(1)" }
      ],
      dur: 700,
      idle: [{ transform: "translateY(0)" }, { transform: "translateY(-4px)" }, { transform: "translateY(0)" }],
      idleDur: 3600
    },
    "o1-speedrunner": {
      label: "Mach-1 Supersonic Dash",
      enter: [
        { opacity: 0, transform: "translateX(-180px) skewX(-28deg) scale(1.3)", filter: "brightness(2.6)" },
        { opacity: 1, transform: "translateX(16px) skewX(12deg) scale(0.95)", filter: "brightness(1.5)", offset: 0.54 },
        { opacity: 1, transform: "translateX(-4px) skewX(-3deg) scale(1.03)", filter: "brightness(1.1)", offset: 0.78 },
        { opacity: 1, transform: "translateX(0) skewX(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 620,
      idle: [{ transform: "translateX(0)" }, { transform: "translateX(3px)" }, { transform: "translateX(0)" }],
      idleDur: 2400
    },
    "edge-case-debugger": {
      label: "Radar Lock-On",
      enter: [
        { opacity: 0, transform: "scale(2.5)", filter: "brightness(2.4)" },
        { opacity: 1, transform: "scale(0.88)", filter: "brightness(1.5)", offset: 0.45 },
        { opacity: 1, transform: "scale(1.08)", filter: "brightness(1.2)", offset: 0.68 },
        { opacity: 1, transform: "scale(0.98)", filter: "brightness(1.05)", offset: 0.84 },
        { opacity: 1, transform: "scale(1)", filter: "brightness(1)" }
      ],
      dur: 720,
      idle: [{ transform: "scale(1)" }, { transform: "scale(1.035)" }, { transform: "scale(1)" }],
      idleDur: 3000
    },
    "code-vanguard": {
      label: "Podium Laurel Reveal",
      enter: [
        { opacity: 0, transform: "perspective(800px) translateY(70px) rotateY(-180deg) scale(1.8)", filter: "brightness(2.8)" },
        { opacity: 1, transform: "perspective(800px) translateY(-8px) rotateY(12deg) scale(1.06)", filter: "brightness(1.4)", offset: 0.65 },
        { opacity: 1, transform: "perspective(800px) translateY(0) rotateY(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 860,
      idle: [{ transform: "translateY(0) scale(1)" }, { transform: "translateY(-6px) scale(1.03)" }, { transform: "translateY(0) scale(1)" }],
      idleDur: 3600
    },
    "nye-countdown-coder": {
      label: "Countdown Pulse",
      enter: [
        { opacity: 0, transform: "scale(0.3) rotate(-90deg)", filter: "brightness(2.2)" },
        { opacity: 1, transform: "scale(1.08) rotate(8deg)", filter: "brightness(1.3)", offset: 0.65 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 780,
      idle: [{ transform: "translateY(0) scale(1)" }, { transform: "translateY(-4px) scale(1.03)" }, { transform: "translateY(0) scale(1)" }],
      idleDur: 3200
    },
    "midnight-2027-pioneer": {
      label: "Midnight 2027 Burst",
      enter: [
        { opacity: 0, transform: "perspective(800px) rotateY(-180deg) scale(1.6)", filter: "brightness(2.8)" },
        { opacity: 1, transform: "perspective(800px) rotateY(14deg) scale(1.08)", filter: "brightness(1.4)", offset: 0.65 },
        { opacity: 1, transform: "perspective(800px) rotateY(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 860,
      idle: [{ transform: "rotate(-2deg) scale(1)" }, { transform: "rotate(2deg) scale(1.045)" }, { transform: "rotate(-2deg) scale(1)" }],
      idleDur: 3400
    },
    "dsa-50": {
      label: "Wave Sweep",
      enter: [
        { opacity: 0, transform: "translateX(-60px) scale(0.5) rotate(-18deg)", filter: "brightness(2)" },
        { opacity: 1, transform: "translateX(8px) scale(1.08) rotate(3deg)", filter: "brightness(1.25)", offset: 0.65 },
        { opacity: 1, transform: "translateX(0) scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 740,
      idle: [{ transform: "translateY(0)" }, { transform: "translateY(-4px)" }, { transform: "translateY(0)" }],
      idleDur: 3400
    },
    "dsa-100": {
      label: "Precision Hex Lock",
      enter: [
        { opacity: 0, transform: "scale(0.25) rotate(120deg)", filter: "brightness(2.4)" },
        { opacity: 1, transform: "scale(1.1) rotate(-8deg)", filter: "brightness(1.3)", offset: 0.64 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 780,
      idle: [{ transform: "rotate(-2deg)" }, { transform: "rotate(2deg)" }, { transform: "rotate(-2deg)" }],
      idleDur: 4000
    },
    "dsa-200": {
      label: "Binary Surge",
      enter: [
        { opacity: 0, transform: "perspective(800px) rotateX(90deg) scale(1.6)", filter: "brightness(2.3)" },
        { opacity: 1, transform: "perspective(800px) rotateX(-12deg) scale(0.95)", filter: "brightness(1.35)", offset: 0.62 },
        { opacity: 1, transform: "perspective(800px) rotateX(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 800,
      idle: [{ transform: "perspective(700px) rotateY(-6deg)" }, { transform: "perspective(700px) rotateY(6deg)" }, { transform: "perspective(700px) rotateY(-6deg)" }],
      idleDur: 4200
    },
    "dsa-500": {
      label: "Graph Pulse",
      enter: [
        { opacity: 0, transform: "scale(2.1) rotate(-45deg)", filter: "brightness(2.6) blur(4px)" },
        { opacity: 1, transform: "scale(0.92) rotate(6deg)", filter: "brightness(1.35) blur(0px)", offset: 0.6 },
        { opacity: 1, transform: "scale(1.06) rotate(-2deg)", filter: "brightness(1.15)", offset: 0.8 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 860,
      idle: [{ transform: "scale(1)", filter: "brightness(1)" }, { transform: "scale(1.045)", filter: "brightness(1.16)" }, { transform: "scale(1)", filter: "brightness(1)" }],
      idleDur: 3000
    },
    "dsa-1000": {
      label: "Solar Forge",
      enter: [
        { opacity: 0, transform: "perspective(900px) rotateY(360deg) scale(2.0)", filter: "brightness(2.8)" },
        { opacity: 1, transform: "perspective(900px) rotateY(14deg) scale(0.94)", filter: "brightness(1.4)", offset: 0.62 },
        { opacity: 1, transform: "perspective(900px) rotateY(0deg) scale(1.06)", filter: "brightness(1.2)", offset: 0.82 },
        { opacity: 1, transform: "perspective(900px) rotateY(0deg) scale(1)", filter: "brightness(1)" }
      ],
      dur: 940,
      idle: [{ transform: "scale(1) translateY(0)", filter: "brightness(1)" }, { transform: "scale(1.05) translateY(-4px)", filter: "brightness(1.22)" }, { transform: "scale(1) translateY(0)", filter: "brightness(1)" }],
      idleDur: 3200
    },
    "dsa-1500": {
      label: "Apex Ascension",
      enter: [
        { opacity: 0, transform: "translateY(80px) scale(0.18) rotate(-180deg)", filter: "brightness(3.2)" },
        { opacity: 1, transform: "translateY(-10px) scale(1.18) rotate(10deg)", filter: "brightness(1.55)", offset: 0.62 },
        { opacity: 1, transform: "translateY(3px) scale(0.97) rotate(-3deg)", filter: "brightness(1.2)", offset: 0.82 },
        { opacity: 1, transform: "translateY(0) scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 1020,
      idle: [{ transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }, { transform: "scale(1.06) rotate(3deg)", filter: "brightness(1.25)" }, { transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }],
      idleDur: 2800
    },
    "streak-200": {
      label: "Eternal Flame",
      enter: [
        { opacity: 0, transform: "translateY(70px) scale(0.3)", filter: "brightness(3) hue-rotate(-20deg)" },
        { opacity: 1, transform: "translateY(-8px) scale(1.15)", filter: "brightness(1.5) hue-rotate(0deg)", offset: 0.6 },
        { opacity: 1, transform: "translateY(0) scale(1)", filter: "brightness(1)" }
      ],
      dur: 900,
      idle: [{ transform: "scale(1) translateY(0)", filter: "brightness(1)" }, { transform: "scale(1.05) translateY(-5px)", filter: "brightness(1.22)" }, { transform: "scale(1) translateY(0)", filter: "brightness(1)" }],
      idleDur: 2600
    },
    "ny-2027-spark": {
      label: "Starburst Bloom",
      enter: [
        { opacity: 0, transform: "scale(0.15) rotate(120deg)", filter: "brightness(2.5)" },
        { opacity: 1, transform: "scale(1.12) rotate(-8deg)", filter: "brightness(1.35)", offset: 0.62 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ],
      dur: 760,
      idle: [{ transform: "scale(1)", filter: "brightness(1)" }, { transform: "scale(1.05)", filter: "brightness(1.18)" }, { transform: "scale(1)", filter: "brightness(1)" }],
      idleDur: 2900
    }
  };

  function animateBadgeElement(el, badgeId, mode, delayMs) {
    if (!el || typeof el.animate !== "function") return null;
    const b = resolveBadge(badgeId);
    const id = b ? b.id : "syntax-forger";
    const prof = BADGE_ANIM_PROFILES[id] || BADGE_ANIM_PROFILES["syntax-forger"];
    const delay = delayMs || 0;

    if (mode === "card") {
      // Crisp, lightweight entrance when a badge card renders in /results or /credentials
      return el.animate([
        { opacity: 0, transform: "scale(0.45) rotate(-14deg)", filter: "brightness(1.8)" },
        { opacity: 1, transform: "scale(1.08) rotate(3deg)", filter: "brightness(1.15)", offset: 0.68 },
        { opacity: 1, transform: "scale(1) rotate(0deg)", filter: "brightness(1)" }
      ], { duration: 760, delay, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" });
    }

    if (mode === "first_unlock") {
      // Combine slow deep-back emergence with each badge's own unique signature animation from BADGE_ANIM_PROFILES
      const frames = [
        { opacity: 0, transform: "perspective(1100px) translateZ(-520px) scale(0.08)", filter: "blur(14px) brightness(0.4)" },
        ...prof.enter.map((kf, idx) => {
          const baseOff = kf.offset !== undefined ? kf.offset : (idx / Math.max(1, prof.enter.length - 1));
          return Object.assign({}, kf, { offset: Number((0.28 + baseOff * 0.72).toFixed(3)) });
        })
      ];
      const enterAnim = el.animate(frames, {
        duration: Math.round(prof.dur * 3.2),
        delay,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "both"
      });
      enterAnim.onfinish = () => {
        try {
          if (!el.isConnected) return;
          el.animate(prof.idle, {
            duration: prof.idleDur || 3600,
            iterations: Infinity,
            easing: "ease-in-out"
          });
        } catch (_) {}
      };
      return { anim: enterAnim, profile: prof };
    }

    // Full unique signature entrance + continuous living idle animation ("celebration" or "pedestal")
    const dur = mode === "pedestal" ? Math.round(prof.dur * 1.8) : Math.round(prof.dur * 1.6);
    const enterAnim = el.animate(prof.enter, {
      duration: dur,
      delay,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      fill: "both"
    });
    const _rm = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!_rm && prof.idle) {
      enterAnim.onfinish = () => {
        try {
          if (!el.isConnected) return;
          el.animate(prof.idle, {
            duration: prof.idleDur || 3600,
            iterations: Infinity,
            easing: "ease-in-out"
          });
        } catch (_) {}
      };
    }
    return { anim: enterAnim, profile: prof };
  }

  global.PiRankBadges = { BADGES, resolveBadge, renderBadgeSVG, evaluateUserBadges, fetchLiveRarity, getDynamicRarity, animateBadgeElement, BADGE_ANIM_PROFILES };
})(window);
