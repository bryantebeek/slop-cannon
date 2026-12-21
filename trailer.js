// Announcement video: kinetic type on the beat over the real game, scripted in headless Chrome on a virtual clock, one 60 fps
// frame at a time (so the video is smooth however slow the capture is), renders the game's own synthesized
// audio offline, and encodes trailer.mp4 (gitignored: Cloudflare Pages refuses files over 25 MiB).
// Run: node trailer.js            full trailer (needs Chrome or Chromium and ffmpeg)
//      node trailer.js 8 18 [out.mp4]   preview seconds 8–18 (default $TMPDIR/trailer-preview.mp4)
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

// ───────────── page side: the announcement itself ─────────────
function director() {
  const FPS = 60, DT = 1 / FPS, BAR = 60 / 108 * 4, HALF = BAR / 2, BEAT = BAR / 4; // the game's music runs at 108 BPM: every cut lands on the beat
  const MEME = Object.fromEntries(GOLDEN.map(g => [g.name, g]));

  // ── hooks ──
  const LOG = [], MUS = [], SFX = {};
  for (const k in sfx) { const f = SFX[k] = sfx[k]; sfx[k] = (...a) => { LOG.push([__clock.now / 1000, k, a]); f(...a); }; }
  initAudio = () => {}; // audio is rendered offline from LOG after the capture
  drawAlerts = () => {};
  // Pacing: each incident lasts about `pace` seconds whatever the damage, so every buff shows up as speed.
  let pace = 2, hpCurve = null; // hpCurve: [[time, fraction], ...] scripts a boss's HP so it dies on the beat
  const power = () => D.dps * dpsBuff() + (firing ? shotDmg(E.WEAPONS[S.weapon].mult) * D.rate * rateBuff() / E.WEAPONS[S.weapon].cd : 0);
  const _start = startLevel;
  startLevel = () => {
    _start();
    const boss = E.isBoss(S.level), sum = servers.reduce((a, s) => a + s.rmult, 0), hp = power() * (boss ? 1e4 : pace);
    for (const s of servers) s.hp = s.maxHp = boss ? hp : hp * s.rmult / sum;
    if (boss) { servers[0].z = 40; bossT = 60; } // bring the boss in from the horizon so it fills the frame
  };
  const _clear = levelClear;
  levelClear = () => { const boss = E.isBoss(S.level); _clear(); if (!boss) phaseT = .3; };
  let lastSub = '';
  for (const g of GOLDEN) { const f = g.f; g.f = function () { return lastSub = f.call(this); }; }

  // ── game state ──
  const titleCard = $('#title').cloneNode(true); $('#title').remove();
  function state(level, o) {
    const s = E.fresh();
    Object.assign(s, {
      ach: Object.fromEntries(ACHIEVEMENTS.map(a => [a.id, 1])), seenUnlocks: { ending: 1, shareNudge: 1, tab_board: 1, tab_post: 1, tab_rust: 1 }, auto: false,
      upg: Object.fromEntries(E.UPGRADES.filter(u => u.kind === 'cannon').map(u => [u.id, 1])), cannon: 310, hype: 1800, pivots: 6, cash: 4.2e33, level, maxLevel: level,
    }, o);
    s.agents = E.AGENTS.map((_, i) => Math.max(10, 330 - i * 21));
    s.allMax = s.eraMax = level;
    S = s; firing = hoverCanvas = true; markDirty(); structDirty = true; refresh(); resetRunRuntime(); ralphQ = [];
  }
  const force = name => { for (const g of GOLDEN) g.w = g.name === name ? 100 : 0; };
  function pop(name) { // a zero-day explodes in the sky and its meme goes off in the game
    force(name);
    golden ||= { x: rand(-7, 7), y: rand(8, 12), z: rand(24, 30), vx: 0, life: 9, age: 0, glow: '#ffc93c', label: '' };
    collectGolden(); texts.pop(); shake += .4; // the big type says the name, not the in-world label
  }

  // ── kinetic type over the game ──
  const css = document.createElement('style');
  css.textContent = `
#hud,#panel,#foot,#ticker,#toasts,#banner,#buffs,#weapons,#chBanner{display:none!important}
#tr{position:fixed;inset:0;z-index:100;pointer-events:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center}
#tr.band{background:linear-gradient(transparent 32%,rgba(6,2,14,.8) 41%,rgba(6,2,14,.8) 59%,transparent 68%)}
#tr.bandlow{background:linear-gradient(transparent 62%,rgba(6,2,14,.85) 74%,rgba(6,2,14,.85) 92%,transparent)}
#tr::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.16) 0 1px,transparent 1px 3px)}
#trDim{position:fixed;inset:0;z-index:99;pointer-events:none;background:radial-gradient(circle at 50% 50%,rgba(20,6,40,.78),rgba(4,1,10,.96) 75%);backdrop-filter:blur(7px);opacity:0;transition:opacity .25s}
#trDim.half{opacity:.55;backdrop-filter:none}#trDim.on{opacity:1}
#trFlash{position:fixed;inset:0;z-index:101;pointer-events:none;background:#fff;opacity:0}
#trFlash.go{animation:trflash .3s ease-out}
#tr .w{white-space:nowrap;font:900 92px/1 var(--disp);letter-spacing:3px;color:#fff;text-shadow:5px 0 rgba(255,40,90,.75),-5px 1px rgba(40,200,255,.75),0 0 60px rgba(0,0,0,.7);animation:trslam .32s cubic-bezier(.2,1.5,.35,1) both;max-width:1180px}
#tr .w.m{font-size:64px}
#tr .w.s{font-size:56px}
#tr .w.xs{font-size:44px}
#tr .kick{font:800 18px var(--disp);letter-spacing:9px;color:var(--gold);animation:trup .4s var(--ease) both}
#tr .sub{font:700 24px var(--mono);color:#ff8ad8;text-shadow:0 2px 10px #000;animation:trup .45s .08s var(--ease) both}
#tr .low{position:absolute;bottom:70px;left:0;right:0;display:flex;flex-direction:column;align-items:center;gap:10px}
#title .foot{display:none}
@keyframes trslam{from{opacity:0;transform:scale(1.9);filter:blur(14px)}60%{opacity:1}}
@keyframes trup{from{opacity:0;transform:translateY(16px)}}
@keyframes trflash{from{opacity:.35}to{opacity:0}}`;
  document.head.append(css);
  const mk = (id, tag = 'div') => { const e = document.createElement(tag); e.id = id; document.body.append(e); return e; };
  const dimEl = mk('trDim'), tr = mk('tr'), flashEl = mk('trFlash');
  const esc = t => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  // say a line: big slammed words (cls m/s for smaller), optional kicker above and sub below; low puts it in the lower third
  function line(words, { col = '#fff', cls = '', kick = '', sub = '', low = false, dim = '' } = {}) {
    const h = `${kick ? `<div class="kick">${esc(kick)}</div>` : ''}<div class="w ${cls}" style="color:${col}">${esc(words)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}`;
    tr.innerHTML = low ? `<div class="low">${h}</div>` : h; tr.className = dim ? '' : low ? 'bandlow' : 'band';
    dimEl.className = dim; flashEl.classList.remove('go'); void flashEl.offsetWidth; flashEl.classList.add('go');
    sfx.beat(); sfx.hit();
  }
  const clear = (dim = '') => { tr.innerHTML = ''; tr.className = ''; dimEl.className = dim; };

  // ── timeline, in bars ──
  const cues = []; let t = 0, ci = 0, musicOn = false, intensity = 0;
  const at = (time, f) => cues.push([time, f]);
  let b = 0; // the bar each block starts on

  // hook: two lines over a blurred game, a riser into the logo
  at(0, () => { state(42); clear('on'); });
  at(.15, () => line('AI WRITES THE CODE NOW.', { dim: 'on', cls: 'm' }));
  at(BAR, () => line('SOMEONE HAS TO SHIP IT.', { dim: 'on', cls: 'm', col: '#ff4d6d' }));
  at(2 * BAR - 1.6, () => sfx.pivot());
  b = 2;
  at(b * BAR, () => {
    clear(); tr.innerHTML = `<h1 style="margin:0;display:flex;flex-direction:column;gap:6px"><span class="glitch" data-t="SLOP" style="color:var(--green)">SLOP</span><span class="glitch" data-t="CANNON">CANNON</span></h1><div class="sub" style="color:var(--gold)">an idle game about breaking production</div>`;
    tr.querySelector('h1').style.animation = 'trslam .4s cubic-bezier(.2,1.5,.35,1) both';
    dimEl.className = 'half'; flashEl.classList.add('go'); sfx.boom(2); sfx.clear(); shake += 1.2; musicOn = true; intensity = 0;
  });
  b = 3;
  at(b * BAR, () => { line('SHOOT THE GOLDEN ZERO-DAYS.', { cls: 's', low: true, kick: 'EVERY ONE IS AN AI MEME', col: 'var(--gold)' }); force('FEEL THE AGI'); spawnGolden(true); Object.assign(golden, { x: 6, y: 10, z: 28, vx: -1.2 }); intensity = .6; });

  // the memes: half a bar each, then one a beat
  const memes = [
    ['FEEL THE AGI', HALF], ["YOU'RE ABSOLUTELY RIGHT!", HALF], ['ULTRATHINK', HALF], ['COMPACTING CONVERSATION…', HALF],
    ['--dangerously-skip-permissions', HALF], ['MAKE NO MISTAKES', HALF],
    ["IT'S SO OVER", BEAT], ["WE'RE SO BACK", BEAT], ['@GROK IS THIS TRUE?', BEAT], ['RALPH WIGGUM LOOP', BEAT],
  ];
  let mt = 4 * BAR;
  at(mt, () => { intensity = 1; });
  for (const [name, dur] of memes) {
    at(mt, () => {
      if (name === "WE'RE SO BACK") { const o = buffs.find(b => b.id === 'over'); if (o) o.t = .001; sfx.golden(); sfx.coin(); line(name, { col: '#5dff9b', cls: 's', sub: 'agents x12' }); return; }
      const g = MEME[name]; pop(name);
      line(name, { col: g.col, cls: name.length > 26 ? 'xs' : name.length > 18 ? 's' : 'm', sub: dur === HALF || name.startsWith('@') ? lastSub.replace(/ · great point.*/, '') : '' });
    });
    mt += dur;
  }
  b = 8;

  // what else is in it: a bar each
  at(b * BAR, () => { state(60); line('HIRE 16 AI AGENTS', { sub: 'from Intern to Simulation Admin', col: 'var(--green)', low: true }); });
  at((b + 1) * BAR, () => { state(10); hpCurve = [[t + .5, 1], [t + 1.9, .35]]; line('FIGHT LEGACY CODE', { sub: 'jenkins (DO NOT TOUCH) is already sweating', col: '#ff4d6d', low: true }); });
  at((b + 2) * BAR, () => { hpCurve = null; line('PIVOT TO AI.', { col: 'var(--vio)', cls: 'm', dim: 'half' }); pop('AGI ACHIEVED INTERNALLY'); });
  at((b + 2) * BAR + HALF, () => { line('REWRITE IT IN RUST.', { col: 'var(--orange)', cls: 'm', dim: 'half' }); });
  at((b + 3) * BAR, () => { state(200); pace = 2; addBuff('agi', 'FEEL THE AGI', 'Agents x7', 30, { dps: 7, icon: 'brain', col: '#c77dff' }); line('TAKE DOWN US-EAST-1.', { col: 'var(--orange)', cls: 'm', low: true, kick: 'THE FINAL BOSS' }); });
  at((b + 3) * BAR + .1, () => { hpCurve = [[t, 1], [t + BAR + HALF - .2, 0]]; });
  b = 12.5;
  at(b * BAR, () => { line('SHIP SLOP.', { col: 'var(--green)' }); intensity = .5; });
  at(b * BAR + HALF, () => line('BREAK PROD.', { col: '#ff4d6d' }));
  b = 13.5;
  at(b * BAR, () => {
    clear(); state(77); pace = 4; intensity = 0; flashEl.classList.add('go'); sfx.boom(1); sfx.clear();
    titleCard.querySelector('.idle').textContent = 'OUT NOW · FREE';
    titleCard.querySelector('#titleCta').textContent = '▶ PLAY IN YOUR BROWSER · SLOPCANNONTHEGAME.COM';
    titleCard.querySelector('#titleCta').style.cssText = 'font-size:28px;margin-top:34px;animation:none';
    titleCard.querySelector('#titleSub').textContent = 'No signup. No install. Keeps earning while you sleep.';
    titleCard.querySelector('#titleSub').style.cssText = 'font-size:16px;margin-top:10px';
    document.body.append(titleCard);
  });
  const total = (b + 2.5) * BAR;
  cues.sort((x, y) => x[0] - y[0]);

  let tgt = null;
  function steer() { // aim at the nearest live server
    if (!tgt || tgt.dead || !servers.includes(tgt)) {
      const d = s => { const q = proj(s.x, sH(s) * .55, s.z); return q ? (q.x - aimX) ** 2 + (q.y - aimY) ** 2 : 1e12; };
      tgt = servers.filter(s => !s.dead && s.sp > .6).sort((a, b) => d(a) - d(b))[0] || null;
    }
    const q = tgt && proj(tgt.x, sH(tgt) * .55, tgt.z);
    if (q) { const k = 1 - Math.exp(-DT * 13); aimX += (q.x - aimX) * k; aimY += (q.y - aimY) * k; }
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
