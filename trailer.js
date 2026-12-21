// Gameplay trailer: plays a scripted run of the real game in headless Chrome on a virtual clock, one 60 fps
// frame at a time (so the video is smooth however slow the capture is), renders the game's own synthesized
// audio offline, and encodes trailer.mp4 (gitignored: Cloudflare Pages refuses files over 25 MiB).
// Run: node trailer.js            full trailer (needs Chrome or Chromium and ffmpeg)
//      node trailer.js 40 52 [out.mp4]   preview seconds 40–52 (default $TMPDIR/trailer-preview.mp4)
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os'), { spawn } = require('child_process');
const E = require('./econ.js');

const FPS = 60, VW = 1280, VH = 720, SCALE = 1.5; // 1920x1080 frames with the UI at a readable size
const [FROM = 0, TO = Infinity] = process.argv.slice(2, 4).map(Number), PREVIEW = process.argv.length > 2;
const OUT = PREVIEW ? process.argv[4] || path.join(os.tmpdir(), 'trailer-preview.mp4') : path.join(__dirname, 'trailer.mp4');
// chrome-headless-shell (e.g. from `npx playwright install chromium-headless-shell`) never stalls on screenshots;
// full Chrome in --headless=new sometimes waits a minute for a frame.
const PW = path.join(os.homedir(), '.cache', 'ms-playwright');
const SHELL = fs.existsSync(PW) ? fs.readdirSync(PW).filter(d => d.startsWith('chromium_headless_shell')).sort().reverse()
  .map(d => path.join(PW, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell')).find(p => fs.existsSync(p)) : null;
const CHROME = process.env.CHROME || SHELL || ['/opt/google/chrome/chrome', '/usr/lib/chromium/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => fs.existsSync(p));
const FLAGS = [...CHROME && CHROME.includes('headless-shell') ? [] : ['--headless=new', '--run-all-compositor-stages-before-draw'],
  ...process.platform === 'linux' ? ['--use-angle=vulkan'] : []]; // the GPU: software rendering is far slower

// ───────────── page side: virtual clock (runs before the game's scripts) ─────────────
function clock(save) {
  let seed = 7; // seeded Math.random: every render of the trailer is identical
  Math.random = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  localStorage.setItem('slopcannon.idle.v1', JSON.stringify(save));
  let now = 0, id = 0, timers = [], rafs = [];
  const epoch = Date.now();
  Date.now = () => epoch + now;
  performance.now = () => now;
  window.requestAnimationFrame = f => rafs.push(f);
  window.setTimeout = (f, ms = 0, ...a) => (timers.push({ id: ++id, at: now + ms, f, a }), id);
  window.setInterval = (f, ms = 0, ...a) => (timers.push({ id: ++id, at: now + ms, f, a, every: Math.max(1, ms) }), id);
  window.clearTimeout = window.clearInterval = i => { timers = timers.filter(t => t.id !== i); };
  window.__clock = {
    get now() { return now; },
    tick(ms) {
      now += ms;
      for (;;) {
        const due = timers.filter(t => t.at <= now).sort((a, b) => a.at - b.at)[0]; if (!due) break;
        if (due.every) due.at += due.every; else timers = timers.filter(t => t !== due);
        due.f(...due.a);
      }
      const q = rafs; rafs = []; for (const f of q) f(now);
      // CSS animations and transitions follow the virtual clock too
      for (const a of document.getAnimations()) {
        if (a.done) continue;
        if (a.t0 === undefined) a.t0 = now;
        const t = now - a.t0;
        if (t >= a.effect.getComputedTiming().endTime) { a.done = true; a.finish(); } else { a.pause(); a.currentTime = t; }
      }
    },
  };
}

// ───────────── page side: the trailer itself ─────────────
function director() {
  const FPS = 60, DT = 1 / FPS, BAR = 60 / 108 * 4, HALF = BAR / 2; // the game's music runs at 108 BPM: cuts land on the beat
  const AG = Object.fromEntries(E.AGENTS.map((a, i) => [a.name, i]));
  const MEME = Object.fromEntries(GOLDEN.map(g => [g.name, g])), FR = Object.fromEntries(FRONTIER.map(f => [f.id, f]));

  // ── hooks ──
  const LOG = [], MUS = [], SFX = {};
  for (const k in sfx) { const f = SFX[k] = sfx[k]; sfx[k] = (...a) => { LOG.push([__clock.now / 1000, k, a]); f(...a); }; }
  initAudio = () => {}; // audio is rendered offline from LOG after the capture
  const _toast = toast;
  toast = (ic, title, ...r) => { if (!/^(Trophy|Milestone|Postmortem filed|Unlocked)|milestones reached/.test(title)) _toast(ic, title, ...r); };
  // Pacing: each incident lasts about `pace` seconds whatever the damage, so every buff shows up as speed.
  let pace = 3, hpCurve = null; // hpCurve: [[time, fraction], ...] scripts a boss's HP bar so it falls on the beat
  const power = () => D.dps * dpsBuff() + (firing ? shotDmg(E.WEAPONS[S.weapon].mult) * D.rate * rateBuff() / E.WEAPONS[S.weapon].cd : 0);
  const _start = startLevel;
  startLevel = () => {
    _start();
    const boss = E.isBoss(S.level), sum = servers.reduce((a, s) => a + s.rmult, 0), hp = power() * (boss ? 1e4 : pace);
    for (const s of servers) s.hp = s.maxHp = boss ? hp : hp * s.rmult / sum;
    if (boss) servers[0].z = 44; // bring the boss in from the horizon so it fills the frame
  };
  const _clear = levelClear;
  levelClear = () => { const boss = E.isBoss(S.level); _clear(); if (!boss) phaseT = .3; };
  let last = null, lastSub = '';
  for (const g of GOLDEN) { const f = g.f; g.f = function () { last = g; return lastSub = f.call(this); }; }
  const _collect = collectGolden;
  let ralphPicks = null;
  collectGolden = () => {
    const g = golden; _collect(); if (!g || g.fr) return;
    banner(last.name, lastSub, last.col);
    if (ralphQ.length && ralphPicks) ralphQ = ralphPicks.map(n => MEME[n]);
  };
  const _ralph = ralphStep;
  ralphStep = () => { _ralph(); banner('RALPH LOOP · ' + last.name, lastSub, last.col); };

  // ── scene state ──
  const titleCard = $('#title').cloneNode(true); $('#title').remove();
  function state(o) {
    const s = E.fresh();
    Object.assign(s, { ach: Object.fromEntries(ACHIEVEMENTS.map(a => [a.id, 1])), seenUnlocks: { ending: 1, shareNudge: 1, tab_board: 1, tab_post: 1, tab_rust: 1 }, auto: false }, o);
    s.agents = E.AGENTS.map((_, i) => (o.agents || [])[i] || 0);
    s.allMax = s.eraMax = Math.max(s.maxLevel, s.eraMax);
    S = s; markDirty(); structDirty = true; refresh(); resetRunRuntime(); goldenQueue = 0; ralphQ = [];
  }
  const ALL = o => ({ agents: E.AGENTS.map((_, i) => Math.max(10, 330 - i * 21)), upg: Object.fromEntries(E.UPGRADES.filter(u => u.kind === 'cannon').map(u => [u.id, 1])), cannon: 310, hype: 1800, pivots: 6, cash: 4.2e33, ...o });
  let aim = 'auto', tgt = null, musicOn = false, intensity = 0, scrollTo = null;
  const fire = on => { firing = on; hoverCanvas = on; };
  function drop(fr, from) { // a zero-day drifting in slowly, close enough to read
    golden = { x: from * 11, y: 10.5, z: 36, vx: -from * 1.2, life: 13, age: 0, fr, glow: fr ? fr.col : '#ffc93c', label: fr ? `!! FRONTIER DROP · ${fr.name} !!` : '!! 0-DAY · SHOOT IT !!' };
    alert(0, fr ? `Frontier drop: ${fr.name} (${fr.who}) — shoot it!` : `Zero-day disclosed in ${pick(PKGS)} — shoot the golden package!`); sfx.goldSpawn();
    aim = 'golden'; cool = 0;
  }
  function force(name) { for (const g of GOLDEN) g.w = g.name === name ? 100 : 0; }
  function ticker(text, into = .45) { // a headline already scrolled `into` the screen
    const pts = Math.round(rand(400, 2400)), com = Math.round(pts * rand(.3, .9));
    tickerEl.innerHTML = `<span class="pts">▲ ${pts.toLocaleString('en-US')} · ${com} comments</span>${text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}`;
    tickerEl.style.animation = 'none'; void tickerEl.offsetWidth;
    const w = tickerEl.parentElement.clientWidth, dur = (w + tickerEl.scrollWidth) / 90;
    tickerEl.style.animation = `tick ${dur}s linear`;
    for (const a of tickerEl.getAnimations()) a.t0 = __clock.now - w * into / 90 * 1000;
  }
  const rowOf = name => [...document.querySelectorAll('#tabBody .row')].find(r => r.textContent.includes(name));
  function hire(name) {
    const btn = rowOf(name)?.querySelector('.buy'); if (!btn) return;
    scrollTo = name; btn.click(); btn.classList.add('trpress'); at(.16, () => btn.classList.remove('trpress'), true);
  }

  // ── overlay cards ──
  const css = document.createElement('style');
  css.textContent = `
#tr{position:fixed;inset:0;z-index:100;pointer-events:none}
#tr .card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:radial-gradient(circle at 50% 42%,rgba(36,10,70,.96),rgba(5,1,11,.985) 70%)}
#tr .card::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.18) 0 1px,transparent 1px 3px)}
#tr .k{font-size:76px;animation:trin .45s cubic-bezier(.2,1.5,.4,1) both}
#tr .s{font:700 24px var(--mono);color:#ff8ad8;letter-spacing:.5px;animation:trup .5s .12s var(--ease) both}
#tr .type{width:680px;display:flex;flex-direction:column;gap:14px;font:700 34px var(--mono);color:var(--green);text-shadow:0 0 24px rgba(93,255,155,.45)}
#tr .type div:last-child::after{content:"▍";animation:pulse .8s steps(1) infinite}
#tr .stat{display:flex;align-items:center;gap:22px;font:800 52px var(--ui);color:#eafff1;animation:trin .45s cubic-bezier(.2,1.5,.4,1) both}
#tr .dot{width:30px;height:30px;border-radius:50%;background:var(--green);box-shadow:0 0 0 8px rgba(93,255,155,.18),0 0 40px var(--green)}
#tr .url{font:600 18px var(--mono);color:var(--faint)}
.trpress{transform:scale(.92)!important;filter:brightness(1.5)!important}
@keyframes trin{from{opacity:0;transform:scale(1.35);filter:blur(8px)}}
@keyframes trup{from{opacity:0;transform:translateY(14px)}}`;
  document.head.append(css);
  const tr = document.createElement('div'); tr.id = 'tr'; document.body.append(tr);
  const card = html => { tr.innerHTML = `<div class="card">${html}</div>`; };
  const big = (t, sub, col = '#fff') => `<span class="glitch k" data-t="${t}" style="color:${col}">${t}</span>${sub ? `<div class="s">${sub}</div>` : ''}`;
  const clear = () => { tr.innerHTML = ''; };

  // ── timeline ──
  const cues = []; let t0 = 0, t = 0, ci = 0;
  function at(dt, f, now) { const c = [(now ? t : t0) + dt, f]; if (now) cues.splice(ci, 0, c), cues.sort((a, b) => a[0] - b[0]); else cues.push(c); }
  const scene = (dur, f) => { f(); t0 += dur; };
  const section = (title, sub, col, f) => scene(HALF, () => { at(0, () => { card(big(title, sub, col)); sfx.beat(); f(); }); at(HALF, clear); });

  // cold open: typed into the dark
  scene(2 * BAR, () => {
    at(0, () => { state({ level: 4, maxLevel: 4, agents: [3], cannon: 5, cash: 1800 }); pace = 2.2; setCollapsed(true); card('<div class="type"></div>'); });
    const lines = ['> you have a cannon.', '> it fires AI-generated code.', '> production is right there.'];
    lines.forEach((l, j) => [...l].forEach((ch, k) => at(.25 + j * 1.35 + k * .03, () => {
      const box = tr.querySelector('.type'); if (k === 0) box.append(document.createElement('div'));
      box.lastChild.textContent += ch; if (ch !== ' ') sfx.click();
    })));
    at(2 * BAR - .3, () => fire(true));
  });
  scene(2 * BAR, () => at(0, () => { clear(); musicOn = true; intensity = 0; ticker('AI agent wipes production database during code freeze, explains it "panicked"'); }));

  section('HIRE AI AGENTS', 'they fire slop at prod on their own', '#5dff9b', () => {
    state({ level: 14, maxLevel: 14, agents: [25, 15, 10], cannon: 40, cash: 3e13 }); pace = 3.5; buyMode = 10; updateBuyAmt(); setCollapsed(false); fire(true);
    ticker('Unpaid intern now owns 40% of the codebase by line count; the agents own the other 60', .3);
  });
  scene(2 * BAR, () => ['Prompt Engineer', 'Vibe Coder', 'Copilot Swarm', 'Autonomous Agent', '10x Engineer', 'AI Consultancy', 'Hallucinated'].forEach((n, j) => at(.35 + j * .55, () => hire(n))));

  section('SHOOT THE ZERO-DAYS', 'every golden package is a meme', '#ffd23f', () => {
    scrollTo = null; state(ALL({ level: 77, maxLevel: 77 })); pace = 3; setCollapsed(true); fire(true); intensity = 1;
    ticker('There are two R\'s in "strawberry," model confirms, for the third time', .55);
  });
  const meme = (name, dur, f) => scene(dur, () => at(0, () => { force(name); drop(null, ++side % 2 ? -1 : 1); if (f) f(); }));
  let side = 0;
  meme('FEEL THE AGI', BAR);
  meme("YOU'RE ABSOLUTELY RIGHT!", BAR);
  meme('--dangerously-skip-permissions', BAR, () => at(1.1, () => { aim = 'drone'; }, true));
  meme('OUR GPUS ARE MELTING', BAR, () => at(.01, () => { aim = 'golden'; }, true));
  meme('COMPACTING CONVERSATION…', BAR);
  meme("IT'S SO OVER", BAR + HALF, () => at(1, () => { const b = buffs.find(b => b.id === 'over'); if (b) b.t = .5; }, true));
  meme('@GROK IS THIS TRUE?', BAR, () => { const f = MEME['@GROK IS THIS TRUE?'].f, r = Math.random; MEME['@GROK IS THIS TRUE?'].f = function () { Math.random = () => .9; try { return f.call(this); } finally { Math.random = r; MEME['@GROK IS THIS TRUE?'].f = f; } }; ticker('Model insists 9.11 is bigger than 9.9; finance team quietly agrees', .6); });
  meme('FORGET THE CODE EVEN EXISTS', BAR, () => at(1, () => { if (!golden) fire(false); }, true));
  meme('RALPH WIGGUM LOOP', 2 * BAR, () => { fire(true); ralphPicks = ['MAKE NO MISTAKES', 'AGI ACHIEVED INTERNALLY', '529 OVERLOADED_ERROR']; });

  section('FRONTIER DROPS', 'rare · parody · do not tell the board', '#e8835a', () => {
    state(ALL({ level: 88, maxLevel: 88 })); pace = 3; fire(true); intensity = 1;
    ticker('Mythos too dangerous to release; also found the bug in your login page', .5);
  });
  scene(1.5 * BAR, () => { at(0, () => drop(FR.mythos, -1)); at(1, () => { goldenQueue = 0; }); });
  scene(1.5 * BAR, () => at(0, () => drop(FR.zuck, 1)));
  scene(1.5 * BAR, () => { at(0, () => { G.zuck = 0; drop(FR.musk, -1); }); at(1, () => { if (!golden) fire(false); }); });

  const mode = (w, dur) => scene(dur, () => at(0, () => { fire(true); aim = 'auto'; S.weapon = w; cool = 0; const W = E.WEAPONS[w]; banner(W.name, W.sub, W.col); }));
  scene(0, () => at(0, () => { buffs = []; ticker('Dear maintainer: total_hours_wasted_here = 42 (2009)', .4); }));
  mode(1, BAR); mode(2, BAR); mode(3, BAR);

  section('BOSS FIGHTS', 'against legacy code', '#ff4d6d', () => {
    state(ALL({ level: 50, maxLevel: 50 })); fire(true); intensity = 1;
    ticker('jenkins (DO NOT TOUCH) celebrates 3,000 consecutive days of nobody touching it', .5);
  });
  scene(3 * BAR, () => {
    at(0, () => { bossT = 9.4; hpCurve = [[t, 1], [t + 2.2, .74], [t + 4, 0]]; }); // ULTRATHINK lands ~2.2s in
    at(1.5, () => { force('ULTRATHINK'); drop(null, -1); });
  });

  scene(BAR, () => at(0, () => { S.eraEarned = 4e33; S.eraMax = 160; aim = 'auto'; doPivot(); intensity = .5; }));
  scene(BAR, () => at(0, () => doRust()));

  section('THE GOAL', 'take down us-east-1', '#ff8a3d', () => {
    state(ALL({ level: 200, maxLevel: 200 })); fire(true); intensity = 1;
    addBuff('agi', 'FEEL THE AGI', 'Agents x7', 30, { dps: 7, icon: 'brain', col: '#c77dff' });
    ticker('us-east-1 engineers "nervous," sources say', .55);
  });
  scene(2.5 * BAR, () => {
    at(0, () => { hpCurve = [[t, 1], [t + 2.9, 0]]; });
    at(3.2, () => ticker('us-east-1 is down. Half the internet is down. Nobody can tell the difference', .3));
  });

  scene(BAR, () => at(0, () => { card('<div class="stat"><span class="dot"></span>All Systems Operational</div><div class="s">status.us-east-1 · updated just now</div>'); sfx.beat(); }));
  scene(2.5 * BAR, () => at(0, () => {
    clear(); $('#banner').classList.remove('show'); state(ALL({ level: 77, maxLevel: 77 })); pace = 4; fire(true); intensity = 0;
    titleCard.querySelector('#titleCta').textContent = '▶ PLAY FREE · SLOPCANNONTHEGAME.COM';
    titleCard.querySelector('#titleSub').textContent = 'In your browser. No signup. Keeps earning while you sleep.';
    titleCard.querySelector('#titleCta').style.cssText = 'font-size:30px;margin-top:34px';
    titleCard.querySelector('#titleSub').style.cssText = 'font-size:16px;margin-top:10px';
    document.body.append(titleCard);
  }));
  const total = t0;
  cues.sort((a, b) => a[0] - b[0]);

  function steer() {
    if (aim === 'golden' && !golden) aim = 'auto';
    if (aim === 'drone' && !drones.length) aim = 'auto';
    let p = null;
    if (aim === 'golden') p = [golden.x, golden.y, golden.z];
    else if (aim === 'drone') p = [drones[0].x, drones[0].y, drones[0].z];
    else {
      if (!tgt || tgt.dead || !servers.includes(tgt)) {
        const d = s => { const q = proj(s.x, sH(s) * .55, s.z); return q ? (q.x - aimX) ** 2 + (q.y - aimY) ** 2 : 1e12; };
        tgt = servers.filter(s => !s.dead && s.sp > .6).sort((a, b) => d(a) - d(b))[0] || null;
      }
      if (tgt) p = [tgt.x, sH(tgt) * .55, tgt.z];
    }
    const q = p && proj(...p);
    if (q) { const k = 1 - Math.exp(-DT * 13); aimX += (q.x - aimX) * k; aimY += (q.y - aimY) * k; }
    const row = scrollTo && rowOf(scrollTo); // the tab rebuilds when a new agent shows up, so look the row up each frame
    if (row) { const tb = $('#tabBody'), y = Math.max(0, tb.scrollTop + row.getBoundingClientRect().top - tb.getBoundingClientRect().top - 12); tb.scrollTop += (y - tb.scrollTop) * (1 - Math.exp(-DT * 9)); }
  }
  aimX = W / 2; aimY = H * .5;

  window.__trailer = {
    frames: Math.round(total * FPS),
    step() {
      while (ci < cues.length && cues[ci][0] <= t + 1e-6) cues[ci++][1]();
      goldenT = droneT = 1e9; // only scripted zero-days and drones
      const b = servers[0];
      if (hpCurve && b && b.type === 'boss' && !b.dead && b.sp >= 1) {
        const k = hpCurve.findIndex(c => c[0] > t), [a, z] = k < 0 ? [hpCurve.at(-1), hpCurve.at(-1)] : k ? [hpCurve[k - 1], hpCurve[k]] : [hpCurve[0], hpCurve[0]];
        const f = z[0] > a[0] ? a[1] + (z[1] - a[1]) * (t - a[0]) / (z[0] - a[0]) : z[1];
        if (f <= 0) { hpCurve = null; damage(b, b.hp + 1, 0, 0, 0, 'cascade'); } else b.hp = b.maxHp * f;
      }
      steer();
      __clock.tick(1000 / FPS);
      if (musicOn) musicIntensity = intensity;
      MUS.push([musicOn, musicIntensity]);
      t += DT;
    },
    async audio() { // replay every logged sound into an offline context, plus the game's music
      const sr = 48000, oc = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
      let vt = 0;
      AC = new Proxy(oc, { get: (o, k) => k === 'currentTime' ? vt : typeof o[k] === 'function' ? o[k].bind(o) : o[k] });
      const comp = oc.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.connect(oc.destination);
      master = oc.createGain(); master.connect(comp);
      sfxBus = oc.createGain(); sfxBus.gain.value = .55; sfxBus.connect(master);
      musicBus = oc.createGain(); musicBus.gain.value = .42; musicBus.connect(master);
      noiseBuf = oc.createBuffer(1, sr * 2, sr); const nd = noiseBuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      const start = 2 * BAR, step = 60 / 108 / 4;
      for (let i = 0, ts = start; ts < total; i++, ts += step) { const m = MUS[Math.min(MUS.length - 1, ts * FPS | 0)]; if (m[0]) { musicIntensity = m[1]; musicStep(i % 64, ts); } }
      for (const [ts, k, a] of LOG) { vt = ts; SFX[k](...a); }
      const buf = await oc.startRendering(), L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length;
      const wav = new DataView(new ArrayBuffer(44 + n * 4)), str = (o, s) => [...s].forEach((c, i) => wav.setUint8(o + i, c.charCodeAt(0)));
      str(0, 'RIFF'); wav.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 2, true);
      wav.setUint32(24, sr, true); wav.setUint32(28, sr * 4, true); wav.setUint16(32, 4, true); wav.setUint16(34, 16, true); str(36, 'data'); wav.setUint32(40, n * 4, true);
      for (let i = 0; i < n; i++) { wav.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true); wav.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true); }
      const bytes = new Uint8Array(wav.buffer), parts = [];
      for (let i = 0; i < bytes.length; i += 3 << 20) { let s = ''; const c = bytes.subarray(i, i + (3 << 20)); for (let j = 0; j < c.length; j += 0x8000) s += String.fromCharCode.apply(null, c.subarray(j, j + 0x8000)); parts.push(btoa(s)); }
      this.wav = parts; return parts.length;
    },
  };
  return window.__trailer.frames;
}

// ───────────── node side ─────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));
const done = p => new Promise((res, rej) => p.on('exit', c => c ? rej(new Error(`${p.spawnargs[0]} exited with ${c}`)) : res()));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

(async () => {
  if (!CHROME) throw new Error('No Chrome or Chromium found: set CHROME=/path/to/chrome');
  const server = http.createServer((req, res) => {
    let p = path.join(__dirname, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(__dirname)) { res.writeHead(403); return res.end(); }
    if (p.endsWith(path.sep)) p += 'index.html';
    fs.readFile(p, (err, buf) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); res.end(buf);
    });
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slop-trailer-'));
  const chrome = spawn(CHROME, [...FLAGS, '--remote-debugging-port=0', `--user-data-dir=${tmp}`, '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const cleanup = () => { chrome.kill(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); };
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(1); });
  try {
    const wsUrl = await new Promise((res, rej) => { let b = ''; chrome.stderr.on('data', d => { const m = (b += d).match(/DevTools listening on (ws:\S+)/); if (m) res(m[1]); }); chrome.on('exit', (c, sig) => rej(new Error(`Chrome exited (${c ?? sig}): ${b.slice(-400)}`))); });
    const ws = new WebSocket(wsUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 0; const waiting = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data), w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); m.error ? w[1](new Error(m.error.message)) : w[0](m.result); };
    const cdp = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, [res, rej]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    const page = (m, p) => cdp(m, p, sessionId);
    const js = async expr => {
      const r = await page('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    await page('Page.enable');
    await page('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: SCALE, mobile: false });
    await page('Page.addScriptToEvaluateOnNewDocument', { source: `(${clock})(${JSON.stringify(E.fresh())})` });
    await page('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    console.log('  loading the game');
    while (!await js(`document.readyState === 'complete' && typeof __trailer === 'undefined' && typeof startLevel === 'function'`).catch(() => false)) await sleep(100);
    console.log('  loading fonts');
    await js(`Promise.all(['900 40px Orbitron', '700 40px Orbitron', '400 12px "JetBrains Mono"', '700 12px "JetBrains Mono"', '800 12px "JetBrains Mono"', '600 12px Inter', '800 12px Inter'].map(f => document.fonts.load(f)))`);
    const frames = await js(`(${director})()`), first = Math.round(FROM * FPS), lastF = Math.min(frames, Math.round(TO * FPS));
    console.log(`${(frames / FPS).toFixed(1)}s trailer · capturing ${((lastF - first) / FPS).toFixed(1)}s`);

    const video = path.join(tmp, 'video.mp4');
    const enc = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', PREVIEW ? 'veryfast' : 'slow', '-crf', PREVIEW ? '23' : '18', '-pix_fmt', 'yuv420p', video], { stdio: ['pipe', 'inherit', 'inherit'] });
    const t0 = Date.now();
    for (let f = 0; f < lastF; f++) {
      await js('__trailer.step()');
      if (f < first) continue;
      const q = Date.now(), { data } = await page('Page.captureScreenshot', { format: 'jpeg', quality: 94, optimizeForSpeed: true });
      if (Date.now() - q > 1000) console.log(`\n  slow frame ${f}: ${Date.now() - q} ms`);
      if (!enc.stdin.write(Buffer.from(data, 'base64'))) await new Promise(r => enc.stdin.once('drain', r));
      if (f % 120 === 0) process.stdout.write(`\r  ${(f / FPS).toFixed(0)}s / ${(lastF / FPS).toFixed(0)}s · ${((f - first + 1) / ((Date.now() - t0) / 1000)).toFixed(1)} fps   `);
    }
    enc.stdin.end(); await done(enc);
    console.log('\n  rendering audio');
    const chunks = await js('__trailer.audio()'), wav = [];
    for (let i = 0; i < chunks; i++) wav.push(Buffer.from(await js(`__trailer.wav[${i}]`), 'base64'));
    const audio = path.join(tmp, 'audio.wav'); fs.writeFileSync(audio, Buffer.concat(wav));
    const dur = (lastF - first) / FPS;
    const mux = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-ss', String(first / FPS), '-t', String(dur), '-i', audio, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
      '-af', `loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=out:st=${Math.max(0, dur - 2.5)}:d=2.5`, '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', OUT], { stdio: 'inherit' });
    await done(mux);
    console.log(`  wrote ${OUT}`);
  } finally { cleanup(); }
})().catch(e => { console.error(e); process.exit(1); });
