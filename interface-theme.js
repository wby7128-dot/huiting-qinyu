(() => {
  const root = document.documentElement;
  const body = document.body;
  const byId = (id) => document.getElementById(id);
  const toggle = byId('interfaceToggle');
  const handoff = byId('handoffBar');
  const dock = byId('techNavSlot');
  const originalPosition = document.createComment('Original workflow navigation position');
  handoff.before(originalPosition);
  const map = byId('techMap');
  const canvas = byId('techFloorplan');
  const queue = byId('s4AnomalyList');
  const empty = byId('techZoneEmpty');
  const points = Array.from(map.querySelectorAll('[data-map-zone]'));
  const zones = ['A', 'B', 'C'];
  const state = { activeZone: null, renderedJob: null, sampleZone: null };
  let classicBackground = captureBackground();
  let frame = 0;

  function captureBackground() {
    return {
      classes: Array.from(body.classList).filter((name) => name === 'has-photo' || name.startsWith('bg-')),
      inline: body.style.background
    };
  }

  function switchInterface(theme) {
    const current = root.dataset.interface;
    if (current === 'classic' || theme === 'tech' && body.classList.contains('bg-smartnature')) {
      classicBackground = captureBackground();
    }
    root.dataset.interface = theme;
    if (theme === 'tech') {
      body.classList.remove(...captureBackground().classes);
      body.style.background = '';
      dock.append(handoff);
    } else {
      body.classList.add(...classicBackground.classes);
      body.style.background = classicBackground.inline;
      originalPosition.after(handoff);
    }
    toggle.textContent = theme === 'tech' ? '切换经典版' : '切换科技版';
    scheduleMap();
  }

  toggle.addEventListener('click', () => {
    const next = root.dataset.interface === 'tech' ? 'classic' : 'tech';
    switchInterface(next);
    try { localStorage.setItem('huiting-interface', next); } catch {}
    try {
      const url = new URL(location.href);
      url.searchParams.set('theme', next);
      history.replaceState(null, '', url);
    } catch {}
  });
  switchInterface(root.dataset.interface || 'tech');

  function scheduleMap() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      handoff.querySelectorAll('.step-btn').forEach((button) => {
        if (button.classList.contains('active')) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
      });
      renderMap();
    });
  }

  const observer = new MutationObserver(scheduleMap);
  observer.observe(handoff, {attributes:true, subtree:true, attributeFilter:['class']});
  observer.observe(byId('step-4'), {attributes:true, attributeFilter:['class']});
  observer.observe(byId('s4TotalEvents'), {childList:true});
  observer.observe(byId('s4SessionCough'), {childList:true});
  observer.observe(queue, {childList:true});
  new ResizeObserver(scheduleMap).observe(map);
  byId('threshSlider').addEventListener('input', scheduleMap);
  byId('s1Zone').addEventListener('change', scheduleMap);
  points.forEach((point) => point.addEventListener('click', () => {
    state.activeZone = point.dataset.mapZone;
    scheduleMap();
  }));

  function renderMap() {
    const tech = root.dataset.interface === 'tech';
    const hasStep1 = typeof flow !== 'undefined' && Boolean(flow.rawBuffer);
    const hasStep3 = typeof flow !== 'undefined' && Boolean(flow.classifyData);
    const sampled = hasStep1 ? byId('s1Zone').value : null;
    const job = hasStep3 ? flow.classifyData : (hasStep1 ? flow.audioName : null);
    if (state.renderedJob !== job || state.sampleZone !== sampled) {
      state.renderedJob = job;
      state.sampleZone = sampled;
      state.activeZone = sampled;
    }
    const filtered = tech && hasStep3 && state.activeZone !== sampled;
    queue.classList.toggle('tech-filtered', filtered);
    empty.hidden = !filtered;
    if (filtered) empty.textContent = `${state.activeZone} 区本次未采音。点击 ${sampled} 区可查看疑似片段。`;
    for (const point of points) point.disabled = !hasStep1;
    if (!tech || !byId('step-4').classList.contains('active')) return;
    const box = canvas.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(box.width * ratio);
    canvas.height = Math.round(box.height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(canvas.width / 860, canvas.height / 330);
    ctx.lineJoin = 'round';
    const risk = hasStep3 ? evaluateRisk(getEffectiveSessionCough()).level >= 2 : false;
    drawBarn(ctx, sampled, risk);
  }

  function project(x, y, z = 0) {
    return [177 + x * .98 - y * .52, 82 + x * .17 + y * .48 - z];
  }

  function drawBarn(ctx, sampled, risk) {
    function shape(points, fill, stroke, width = 1) {
      ctx.beginPath();
      for (const [index, point] of points.entries()) {
        if (index === 0) ctx.moveTo(...project(...point));
        else ctx.lineTo(...project(...point));
      }
      if (fill) {
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.stroke();
      }
    }
    function plane(x, y, w, h, z, fill, stroke) {
      shape([[x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z]],fill,stroke);
    }
    plane(-27,-22,660,235,-11,'#091321','#243b59');
    for (let x = -20; x <= 620; x += 20) shape([[x,-22,-11],[x,213,-11]],null,'#16263d',.7);
    for (let y = -20; y <= 210; y += 20) shape([[-27,y,-11],[633,y,-11]],null,'#16263d',.7);
    shape([[0,190,0],[606,190,0],[606,190,-9],[0,190,-9]],'#102036','#335278');
    shape([[606,0,0],[606,190,0],[606,190,-9],[606,0,-9]],'#0d1a2c','#335278');
    for (const [index, zone] of zones.entries()) {
      const x = index * 202;
      const hot = zone === sampled && risk;
      const chosen = zone === state.activeZone;
      const monitored = zone === sampled;
      const fill = hot ? '#3d2817' : monitored ? '#162d47' : '#101d30';
      const stroke = hot ? '#e5984a' : monitored || chosen ? '#5da9e9' : '#2f4b6e';
      const grid = hot ? '#5c3c22' : '#1d324d';
      plane(x,0,202,190,0,fill,stroke);
      for (let j = 1; j <= 7; j += 1) {
        shape([[x+j*25,2],[x+j*25,188]],null,grid,.6);
        shape([[x+2,j*24],[x+200,j*24]],null,grid,.6);
      }
      if (hot) {
        const [cx, cy] = project(x + 99, 98);
        ctx.save();
        ctx.translate(cx,cy);
        ctx.scale(1,.43);
        const glow = ctx.createRadialGradient(0,0,5,0,0,112);
        glow.addColorStop(0,'rgba(245, 158, 66, 0.36)');
        glow.addColorStop(1,'rgba(245, 158, 66, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(-112,-112,224,224);
        for (const size of [37,65]) {
          ctx.beginPath();
          ctx.arc(0,0,size,0,Math.PI*2);
          ctx.strokeStyle = 'rgba(229, 152, 74, 0.52)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        ctx.restore();
      }
      for (const y of [42,142]) {
        plane(x+13,y,176,8,4,hot ? '#4f331c' : '#193250',hot ? '#9a6534' : '#3e6691');
        for (let j = 1; j < 10; j += 1) {
          const [cx,cy] = project(x+13+j*17,y+4,3);
          ctx.beginPath();
          ctx.ellipse(cx,cy,2.5,1.4,.16,0,Math.PI*2);
          ctx.fillStyle = hot ? '#e5984a' : '#5da9e9';
          ctx.fill();
        }
      }
      const [px,py] = project(x+99,98,3);
      const pin = points[index];
      pin.style.left = `${px / 860 * 100}%`;
      pin.style.top = `${py / 330 * 100}%`;
      pin.dataset.risk = String(hot);
      pin.setAttribute('aria-pressed', String(chosen));
    }
    shape([[0,0,0],[606,0,0],[606,0,28],[0,0,28]],'rgba(30, 58, 95, 0.32)','#3b628d');
    shape([[0,0,0],[0,190,0],[0,190,18],[0,0,28]],'rgba(24, 48, 79, 0.38)','#355880');
    shape([[606,0,0],[606,190,0],[606,190,24],[606,0,28]],'rgba(20, 42, 70, 0.44)','#3f6794');
    shape([[0,190,0],[606,190,0],[606,190,10],[0,190,10]],'rgba(22, 46, 76, 0.46)','#456e9c');
    for (const x of [0,101,202,303,404,505,606]) {
      shape([[x,0,0],[x,0,32],[x,95,48],[x,190,26],[x,190,0]],null,'#4a74a3');
    }
    shape([[0,95,48],[606,95,48]],null,'#5b87b8');
    shape([[0,190,26],[606,190,26]],null,'#3d628c');
    ctx.font = '10px Consolas, monospace';
    ctx.fillStyle = '#8fb3d9';
    ctx.textAlign = 'center';
    zones.forEach((zone,index) => ctx.fillText(`${zone} / 0${index+1}`,...project(index*202+101,224,-10)));
  }
})();


// ==================== v23 多色系极光 A+B+C 融合动态背景 + 萌禽声学浮雕装饰 ====================
(() => {
  const root = document.documentElement;
  if (document.getElementById('techBgCanvas')) return;
  const bgCanvas = document.createElement('canvas');
  bgCanvas.id = 'techBgCanvas';
  bgCanvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(bgCanvas);
  const ctx = bgCanvas.getContext('2d');

  // 侧栏底部保持清爽，不额外注入徽章

  // 4 套多色极光配色（RGB 数组，支持丝滑自动呼吸渐变轮换）
  const PAL_RGB = [
    { base:[4,13,12],  g1:[16,185,129], g2:[245,158,11], g3:[6,182,212],  sonar:[52,211,153],  link:[45,212,191],  d1:[110,231,183], d2:[251,191,36],  r1a:[16,185,129],  r1b:[251,191,36],  r2a:[6,182,212],   r2b:[52,211,153],  r3a:[245,158,11], r3b:[16,185,129],  t1:[16,185,129],  t2:[45,212,191],  t3:[245,158,11] }, // 森海暮光
    { base:[7,6,20],   g1:[139,92,246], g2:[34,211,238], g3:[236,72,153], sonar:[167,139,250], link:[129,140,248], d1:[103,232,249], d2:[244,114,182], r1a:[168,85,247],  r1b:[34,211,238],  r2a:[34,211,238],  r2b:[236,72,153],  r3a:[236,72,153], r3b:[139,92,246],  t1:[139,92,246],  t2:[34,211,238],  t3:[236,72,153] }, // 极光星云
    { base:[5,8,20],   g1:[59,130,246], g2:[249,115,22], g3:[234,88,12],  sonar:[96,165,250],  link:[59,130,246],  d1:[147,197,253], d2:[251,146,60],  r1a:[59,130,246],  r1b:[249,115,22],  r2a:[56,189,248],  r2b:[251,191,36],  r3a:[249,115,22], r3b:[239,68,68],   t1:[59,130,246],  t2:[249,115,22],  t3:[251,191,36] }, // 深空日蚀
    { base:[6,8,20],   g1:[45,212,191], g2:[168,85,247], g3:[251,113,133],sonar:[45,212,191],  link:[192,132,252], d1:[94,234,212],  d2:[251,113,133], r1a:[45,212,191],  r1b:[168,85,247],  r2a:[168,85,247],  r2b:[251,113,133], r3a:[251,113,133],r3b:[45,212,191],  t1:[45,212,191],  t2:[168,85,247],  t3:[251,113,133] }  // 幻彩极光
  ];

  function lerpRgb(a, b, f) {
    return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f)];
  }
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  const rgbStr = (c) => `${c[0]},${c[1]},${c[2]}`;

  function getBlendedPalette(t) {
    const safeT = Number.isFinite(t) ? Math.abs(t) : 0;
    const cycle = (safeT / 9) % PAL_RGB.length; // 每 9 秒自然过渡到下一套极光色系
    const i0 = Math.floor(cycle) % PAL_RGB.length;
    const i1 = (i0 + 1) % PAL_RGB.length;
    const rawF = cycle - i0;
    const f = rawF * rawF * (3 - 2 * rawF); // smoothstep 丝滑缓动
    const A = PAL_RGB[i0], B = PAL_RGB[i1];
    return {
      base: rgb(lerpRgb(A.base, B.base, f)),
      glow1: rgba(lerpRgb(A.g1, B.g1, f), 0.35),
      glow2: rgba(lerpRgb(A.g2, B.g2, f), 0.30),
      glow3: rgba(lerpRgb(A.g3, B.g3, f), 0.24),
      sonar: rgbStr(lerpRgb(A.sonar, B.sonar, f)),
      link: rgbStr(lerpRgb(A.link, B.link, f)),
      dot1: rgba(lerpRgb(A.d1, B.d1, f), 0.88),
      dot2: rgba(lerpRgb(A.d2, B.d2, f), 0.92),
      r1: [rgb(lerpRgb(A.r1a, B.r1a, f)), rgb(lerpRgb(A.r1b, B.r1b, f))],
      r2: [rgb(lerpRgb(A.r2a, B.r2a, f)), rgb(lerpRgb(A.r2b, B.r2b, f))],
      r3: [rgb(lerpRgb(A.r3a, B.r3a, f)), rgb(lerpRgb(A.r3b, B.r3b, f))],
      t1: rgb(lerpRgb(A.t1, B.t1, f)),
      t2: rgb(lerpRgb(A.t2, B.t2, f)),
      t3: rgb(lerpRgb(A.t3, B.t3, f))
    };
  }

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dpr = 1;
  let particles = [];
  let floatIcons = [];
  const pointer = { x: -9999, y: -9999, active: false };
  let startTime = performance.now();

  // 背景漂浮的精致微光小动物/生态图标（小鸡、羽毛、声波、嫩叶）
  const ICON_KINDS = ['chick', 'feather', 'wave', 'leaf', 'chick'];

  function initParticles() {
    const count = W < 768 ? 26 : 54;
    particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * W,
        y: Math.random() * (H * 0.72),
        vx: (Math.random() - 0.5) * 0.42,
        vy: (Math.random() - 0.5) * 0.32,
        r: 1.5 + Math.random() * 2.1,
        warm: i % 5 === 0
      });
    }
    const iconCount = W < 768 ? 5 : 9;
    floatIcons = [];
    for (let i = 0; i < iconCount; i++) {
      floatIcons.push({
        kind: ICON_KINDS[i % ICON_KINDS.length],
        x: (0.08 + (i / iconCount) * 0.84) * W,
        y: (0.14 + ((i * 37) % 62) / 100) * H,
        size: W < 768 ? 16 : 20 + (i % 3) * 5,
        phase: i * 1.35,
        speed: 0.45 + (i % 4) * 0.14
      });
    }
  }

  function drawFloatGlyph(ic, t, pal) {
    const bobY = Math.sin(t * ic.speed + ic.phase) * 10;
    ctx.save();
    ctx.translate(Math.round(ic.x), Math.round(ic.y + bobY));
    ctx.globalAlpha = 0.34;
    const p = Math.max(2, Math.round(ic.size / 8)); // 像素块尺寸
    const px = (gx, gy, w, h, col) => {
      ctx.fillStyle = col;
      ctx.fillRect(gx * p, gy * p, w * p, h * p);
    };
    if (ic.kind === 'chick') {
      // 漂浮像素小黄鸡
      px(2, 0, 2, 1, '#f97316');
      px(1, 1, 5, 4, pal.dot2);
      px(4, 2, 1, 1, '#09111f');
      px(6, 3, 2, 1, '#fb923c');
      px(2, 5, 1, 2, '#f97316');
      px(4, 5, 1, 2, '#f97316');
    } else if (ic.kind === 'feather') {
      // 漂浮像素小鸭子
      px(2, 0, 3, 2, pal.dot2);
      px(1, 2, 6, 3, pal.dot1);
      px(4, 1, 1, 1, '#09111f');
      px(5, 1, 2, 1, '#fb923c');
      px(2, 5, 1, 1, '#f97316');
      px(4, 5, 1, 1, '#f97316');
    } else if (ic.kind === 'leaf') {
      // 漂浮像素小白鸟/小鹅
      px(3, 0, 2, 1, '#f43f5e');
      px(2, 1, 4, 4, '#e2e8f0');
      px(4, 2, 1, 1, '#09111f');
      px(6, 2, 2, 1, '#fb923c');
      px(1, 3, 1, 2, pal.dot1);
    } else {
      // 漂浮像素声波音符
      px(0, 3, 1, 2, pal.dot1);
      px(2, 1, 1, 6, pal.t2);
      px(4, 2, 1, 4, pal.dot2);
      px(6, 0, 1, 8, pal.dot1);
    }
    ctx.restore();
  }

  function resizeBg() {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    bgCanvas.width = Math.round(W * dpr);
    bgCanvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    initParticles();
  }

  resizeBg();
  window.addEventListener('resize', resizeBg);
  window.addEventListener('pointermove', (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
  }, { passive: true });
  window.addEventListener('pointerleave', () => { pointer.active = false; });

  function isAlertActive() {
    try {
      return typeof flow !== 'undefined' && flow.sentTo4 && typeof evaluateRisk === 'function' && evaluateRisk(getEffectiveSessionCough()).level >= 2;
    } catch { return false; }
  }

  function drawFrame(now) {
    if (root.dataset.interface !== 'tech' || document.hidden) {
      if (!reducedMotion) requestAnimationFrame(drawFrame);
      return;
    }

    const t = (now - startTime) * 0.001;
    const alert = isAlertActive();
    const pal = getBlendedPalette(t);

    // 多色极光三极光晕底色
    ctx.fillStyle = pal.base;
    ctx.fillRect(0, 0, W, H);
    const g1 = ctx.createRadialGradient(W * 0.20, H * 0.20, 10, W * 0.20, H * 0.20, W * 0.58);
    g1.addColorStop(0, pal.glow1); g1.addColorStop(1, 'transparent');
    ctx.fillStyle = g1; ctx.fillRect(0, 0, W, H);

    const g2 = ctx.createRadialGradient(W * 0.80, H * 0.22, 10, W * 0.80, H * 0.22, W * 0.58);
    g2.addColorStop(0, alert ? 'rgba(244, 63, 94, 0.34)' : pal.glow2); g2.addColorStop(1, 'transparent');
    ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);

    const g3 = ctx.createRadialGradient(W * 0.50, H * 0.88, 10, W * 0.50, H * 0.88, W * 0.55);
    g3.addColorStop(0, pal.glow3); g3.addColorStop(1, 'transparent');
    ctx.fillStyle = g3; ctx.fillRect(0, 0, W, H);

    // 保持纯净 A+B+C 极光动态背景，不叠加背景漂浮图标

    // ===== LAYER B: Sonar Rings + Neural Particle Constellation =====
    const sx = W * 0.74, sy = H * 0.24;
    for (let k = 0; k < 4; k++) {
      const prog = ((t * 0.18 + k * 0.25) % 1);
      const rad = 36 + prog * Math.min(W, H) * 0.46;
      const alpha = (1 - prog) * 0.30;
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.strokeStyle = alert ? `rgba(251, 113, 133, ${alpha})` : `rgba(${pal.sonar}, ${alpha})`;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    const maxDist = W < 768 ? 95 : 135;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      if (p.x < 0 || p.x > W) p.vx *= -1;
      if (p.y < 0 || p.y > H * 0.76) p.vy *= -1;

      if (pointer.active) {
        const d = Math.hypot(pointer.x - p.x, pointer.y - p.y);
        if (d < 150 && d > 1) {
          ctx.strokeStyle = `rgba(${pal.link}, ${(1 - d / 150) * 0.40})`;
          ctx.lineWidth = 0.85;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(pointer.x, pointer.y); ctx.stroke();
        }
      }
      for (let j = i + 1; j < particles.length; j++) {
        const q = particles[j];
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d < maxDist) {
          ctx.strokeStyle = `rgba(${pal.link}, ${(1 - d / maxDist) * 0.28})`;
          ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        }
      }
    }
    for (const p of particles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = (p.warm || alert) ? pal.dot2 : pal.dot1;
      ctx.fill();
    }

    // ===== LAYER C: Multi-Color Aurora Fluid Acoustic Ribbons =====
    const midY = H * 0.44;
    const ribbons = [
      { amp: 48, freq: 0.0055, speed: 1.05, phase: 0.0, c1: pal.r1[0], c2: pal.r1[1], w: 2.4 },
      { amp: 38, freq: 0.0075, speed: -0.82, phase: 1.8, c1: pal.r2[0], c2: pal.r2[1], w: 2.0 },
      { amp: 58, freq: 0.0042, speed: 0.65, phase: 3.1, c1: alert ? '#fb7185' : pal.r3[0], c2: alert ? '#f59e0b' : pal.r3[1], w: 1.8 }
    ];
    for (const rb of ribbons) {
      ctx.beginPath();
      const stepX = W < 768 ? 14 : 10;
      for (let x = 0; x <= W + stepX; x += stepX) {
        const env = Math.sin((x / W) * Math.PI);
        const y = midY
          + Math.sin(x * rb.freq + t * rb.speed + rb.phase) * rb.amp * env
          + Math.cos(x * rb.freq * 1.7 - t * rb.speed * 0.7) * (rb.amp * 0.35) * env;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      const sg = ctx.createLinearGradient(0, 0, W, 0);
      sg.addColorStop(0, 'transparent');
      sg.addColorStop(0.28, rb.c1);
      sg.addColorStop(0.72, rb.c2);
      sg.addColorStop(1, 'transparent');
      ctx.strokeStyle = sg;
      ctx.lineWidth = rb.w;
      ctx.stroke();
    }

    // ===== LAYER A: Multi-Color 3D Flowing Acoustic Topographic Wave Terrain =====
    const rows = W < 768 ? 13 : 18;
    const cols = W < 768 ? 24 : 36;
    const terrainTop = H * 0.56;
    const terrainSpan = H * 0.48;
    const tg = ctx.createLinearGradient(0, 0, W, 0);
    tg.addColorStop(0, pal.t1);
    tg.addColorStop(0.5, pal.t2);
    tg.addColorStop(1, pal.t3);

    for (let r = 0; r < rows; r++) {
      const depth = r / (rows - 1);
      const yBase = terrainTop + depth * terrainSpan;
      const spread = 0.72 + depth * 0.58;
      ctx.beginPath();
      for (let k = 0; k < cols; k++) {
        const u = k / (cols - 1);
        const x = W * 0.5 + (u - 0.5) * W * 1.15 * spread;
        const wv =
          Math.sin(u * 8.5 + r * 0.38 - t * 1.15) * 20 * Math.sin(u * Math.PI) +
          Math.cos(u * 14.0 - r * 0.32 + t * 0.85) * 9;
        const y = yBase - wv * (0.45 + depth * 0.75);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = tg;
      ctx.globalAlpha = 0.10 + depth * 0.38;
      ctx.lineWidth = 0.85 + depth * 0.85;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    if (!reducedMotion) requestAnimationFrame(drawFrame);
  }

  requestAnimationFrame(drawFrame);
})();


// ==================== v24 🐥 慧听禽医 · 实时感知大屏上下文的诊断智能体（支持 Tool Calling） ====================
(() => {
  const fab = document.getElementById('agentFab');
  const panel = document.getElementById('agentPanel');
  const closeBtn = document.getElementById('agentCloseBtn');
  const ctxBar = document.getElementById('agentCtxBar');
  const msgs = document.getElementById('agentMsgs');
  const form = document.getElementById('agentForm');
  const input = document.getElementById('agentInput');
  const alertDot = document.getElementById('agentAlertDot');
  if (!fab || !panel) return;

  function readTelemetry() {
    const farmSel = document.getElementById('farmSelect');
    const farmText = farmSel ? farmSel.options[farmSel.selectedIndex]?.text : 'S03 肉鸡舍 · 32日龄';
    const zone = document.getElementById('s1Zone')?.value || 'C';
    const zoneMap = { A: 'A区·前段近风机', B: 'B区·中段采食区', C: 'C区·末端静默区' };
    const temp = Number(document.getElementById('s1Temp')?.value || 23.4);
    const humi = Number(document.getElementById('s1Humi')?.value || 64);
    const fan = document.querySelector('#fanPills .seg-pill.active')?.dataset.fan || '2档运转';
    const ready = typeof flow !== 'undefined' && Boolean(flow.classifyData);
    const total = ready ? flow.classifyData.total : (typeof flow !== 'undefined' && flow.preprocessData ? flow.preprocessData.count : 0);
    const cough = ready && typeof getEffectiveSessionCough === 'function' ? getEffectiveSessionCough() : 0;
    const thresh = typeof flow !== 'undefined' ? (flow.threshold || 5) : 5;
    const lowConf = ready && flow.anomalies ? flow.anomalies.filter(a => a.status !== 'no' && (a.prob || 0) < 0.72).length : 0;
    const riskLevel = ready && typeof evaluateRisk === 'function' ? evaluateRisk(cough).level : 0;
    return { farmText, zone, zoneName: zoneMap[zone] || zone, temp, humi, fan, ready, total, cough, thresh, lowConf, riskLevel };
  }

  function refreshCtx() {
    const d = readTelemetry();
    if (ctxBar) {
      ctxBar.textContent = d.ready
        ? `上下文：${d.farmText} | ${d.zone}区 | 检出 ${d.cough}/${d.total} | ${d.temp}℃/${d.humi}%`
        : `上下文：${d.farmText} | ${d.zone}区 | ${d.temp}℃/${d.humi}% | 待运行实测`;
    }
    if (alertDot) {
      alertDot.classList.toggle('hidden', !(d.ready && d.cough >= d.thresh));
    }
  }

  function appendMsg(role, html, toolLabel = '') {
    const div = document.createElement('div');
    div.className = `ag-msg ${role}`;
    div.innerHTML = (toolLabel ? `<div class="ag-tool-pill">🔧 ${toolLabel}</div>` : '') + html;
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function buildDiagnosis() {
    const d = readTelemetry();
    if (!d.ready) {
      return {
        tool: 'readTelemetry() · 等待 Step 04 实测数据',
        html: `当前 <b>${d.farmText}</b>（${d.zoneName}，${d.temp}℃ / ${d.humi}%）尚未完成完整推理。<br>你可以点击下方 <b>「⚡ 调用工具跑通实采演示」</b>，我将自动载入 <code>H2D7.wav</code> 跑完四阶段降噪与 <code>rf_final</code> 分类，再为你出具精准诊断！`
      };
    }
    const isHigh = d.cough >= d.thresh;
    const envTips = [];
    if (d.humi >= 65) envTips.push(`当前湿度偏高（${d.humi}%），末端易积聚氨气与湿气`);
    if (d.temp < 21) envTips.push(`舍温偏低（${d.temp}℃），存在冷应激诱发呼吸道风险`);
    if (d.zone === 'C') envTips.push(`异常集中于 C 区末端静默区，需重点核查末端负压通风死角`);
    if (!envTips.length) envTips.push(`当前温湿度（${d.temp}℃ / ${d.humi}%）整体平稳，需重点核对局部通风与垫料状态`);

    return {
      tool: `analyzeSession(${d.zone}区 · rf_final 100树)`,
      html: `
        <b>【${isHigh ? '⚠️ 高危预警' : '✅ 平稳监测'} · ${d.farmText}】</b><br>
        本次在 <b>${d.zoneName}</b> 切分 <b>${d.total}</b> 段候选事件，有效疑似咳嗽 <b>${d.cough}</b> 次（红线 ${d.thresh} 次），其中低置信边界切片 <b>${d.lowConf}</b> 条。<br>
        <b>环境关联研判：</b>${envTips.join('；')}。
        <ul>
          <li><b>立即执行：</b>优先回听队列顶部的 ${d.lowConf || d.cough} 条低置信切片，推送 1 号复核剔除风机误报。</li>
          <li><b>24h 现场排查：</b>巡查 ${d.zoneName} 饮水线是否漏水、垫料是否板结，微调 ${d.fan} 避免冷风直吹。</li>
          <li><b>兽医协同：</b>若连续 2 日抬头（参考往期档案 Day 5 规律），及时联系执业兽医师采样排查并遵守休药期规范。</li>
        </ul>
      `
    };
  }

  function handleQuery(text) {
    const q = (text || '').trim();
    if (!q) return;
    appendMsg('user', q.replace(/</g, '&lt;'));
    refreshCtx();

    setTimeout(() => {
      const d = readTelemetry();
      if (/演示|跑通|实采|demo/i.test(q)) {
        appendMsg('bot', '收到！已自动为你触发 <code>H2D7.wav</code> 真实算法全链路（01 采音 → 02 四阶段降噪 → 03 <code>rf_final</code> 分类 → 04 预警大屏），跑完后点「诊断本次实测」即可查看处方。', 'Tool: runAutoDemo("H2D7.wav")');
        document.getElementById('autoDemoBtn')?.click();
        return;
      }
      if (/报告|pdf|打印/i.test(q)) {
        const rBtn = document.getElementById('openReportBtn');
        if (rBtn && !rBtn.disabled) {
          rBtn.click();
          appendMsg('bot', '已为你打开本次 <b>《鸡舍呼吸健康巡检报告》</b>，可直接打印或导出 PDF 存档。', 'Tool: openInspectionReport()');
        } else {
          appendMsg('bot', '当前尚未完成 04 预警大屏推理，请先点「⚡ 调用工具跑通实采演示」后再一键出报告。', 'Tool: checkReportReady()');
        }
        return;
      }
      if (/往期|档案|提前|曲线/i.test(q)) {
        document.getElementById('historyBtn')?.click();
        appendMsg('bot', '已为你展开 <b>「往期连续监测档案」</b>！建议切换至 <b>1–10 天</b>，可直观查看 Day 5 AI 率先预警与 Day 8 人工察觉的 3 天黄金窗口。', 'Tool: openHistoryDrawer()');
        return;
      }
      if (/手势|摄像头/i.test(q)) {
        document.getElementById('airGestureBtn')?.click();
        appendMsg('bot', '已为你启动 <b>零接触隔空 AI 手势</b>，巡检时戴着防护手套也能挥手切换步骤。', 'Tool: toggleAirGesture()');
        return;
      }
      if (/便宜|省钱|成本|太贵|贵了|预算|划算|降本|替代/i.test(q)) {
        appendMsg('bot', `完全有更省钱、性价比更高的方案！结合 <b>${d.farmText} · ${d.zone}区</b> 当前实测，为你对比 <b>3 套低成本替代方案</b>：
          <ul>
            <li><b>方案 A · 零药费物理隔离+降湿（约 ¥0.03–0.05/只，最省钱）：</b>先将 ${d.zone}区 缩颈/高频咳嗽的少数病鸡挑出单独隔离，立刻清理潮湿垫料把湿度从 ${d.humi}% 降到 55% 以下，饮水仅加 <b>维生素 C + 电解多维</b> 抗应激，早期轻症常可自然压住不扩散。</li>
            <li><b>方案 B · 分区定点给药代替全群投药（约 ¥0.08–0.15/只，直省 70% 药费）：</b>不要整栋鸡舍全群喂高价广谱药！依托本系统 <b>声学分区定位</b>，<b>只对 ${d.zone}区 / 隔离栏局部定点饮水给药</b>，选用平价基础款（如复方阿莫西林或甘草颗粒 + 麻杏石甘口服液，遵兽医指导），比全群用药节省 65%–75% 成本。</li>
            <li><b>方案 C · 先听音复核防误投（省冤枉钱）：</b>先让 1 号巡检员回听 ${d.cough} 条疑似咳嗽原声，若剔除误报后低于红线，直接免去投药开支！</li>
          </ul>`, `Cost Optimizer: 低成本防控方案对比 (省 65%–90%)`);
        return;
      }
      if (/睡觉|天亮|明天|半夜|晚上|撑到|现在去/i.test(q)) {
        appendMsg('bot', `理解你现在正在休息！结合 <b>${d.farmText} · ${d.zone}区</b> 当前 <b>${d.cough} 次</b> 疑似咳嗽与 <b>${d.temp}℃ / ${d.humi}%</b> 环境，给你最稳妥的 <b>夜间值守处置建议</b>：
          <ul>
            <li><b>可以撑到天亮，不必半夜惊群：</b>当前处于早期预警窗口（对应往期档案 Day 5 提前 3 天节点），半夜突然开灯进舍抓鸡反而容易引起全群惊恐应激、加重呼吸道负担。</li>
            <li><b>现在就能做的远程操作：</b>先远程微调 ${d.zone}区 末端排风/导流板，缓慢把湿度从 ${d.humi}% 压向 55%，避免冷风直吹鸡背。</li>
            <li><b>明早 6:00 第一时间执行：</b>进舍优先隔离 ${d.zone}区 水线旁缩颈喘息的病鸡，并启动分区局部给药；期间我会持续替你监听，如果后半夜咳嗽翻倍再立刻叫醒你！</li>
          </ul>`, 'Night Guard AI: 夜间值守风险评估');
        return;
      }
      if (/不用药|不用抗生素|土办法|物理|绿色/i.test(q)) {
        appendMsg('bot', `如果不想用抗生素（尤其 32 日龄临近出栏需严控休药期），推荐 <b>绿色无抗物理干预组合</b>：
          <ul>
            <li><b>物理阻断：</b>优先按声学定位隔离 ${d.zone}区 异常个体，隔离栏单独通风与饮水，降低舍内病原载量。</li>
            <li><b>微环境调优：</b>清除水线下方板结湿垫料、降低氨气与湿度（目标 50%–55%），减少呼吸道黏膜刺激。</li>
            <li><b>中兽药/营养辅助：</b>饮水补充麻杏石甘口服液（纯中药无休药期压力）+ 维 C，并连续 2 天用本系统复测咳嗽曲线验证好转。</li>
          </ul>`, 'RAG: 肉鸡无抗绿色防控指南');
        return;
      }
      if (/不管|亏多少钱|经济账|损失|值不值/i.test(q)) {
        appendMsg('bot', `按单栋 <b>10,000 只白羽肉鸡</b> 核算一笔直观经济账：
          <ul>
            <li><b>提前 3 天预警挽回死淘：</b>往期 17 天档案显示 AI 在 Day 5 预警、人工到 Day 8 才察觉；早 3 天隔离干预可将死淘压在 1% 以内，若拖延爆发死淘可能升至 4%–8%，按每只 ¥25 计可挽回 <b>¥7,500+</b> 损失。</li>
            <li><b>分区精准给药省药费：</b>只对 ${d.zone}区 局部定点投药，单次即可省去约 <b>70% 全群药费（约 ¥1,200/次）</b>。</li>
          </ul>`, 'ROI Calculator: 单舍经济账核算');
        return;
      }
      if (/第三步|第3步|测错|误报|调优|cmn|对比|校准/i.test(q)) {
        appendMsg('bot', `刚才 <b>2+3 号现场排障与调优</b> 的核心技术逻辑：
          <ul>
            <li><b>为什么初版会测错：</b>初版基线未开启 <b>MFCC 倒谱均值归一化 (CMN)</b>，且判定阈值设在 0.48 过松，鸡舍风机高频余噪和鸡群啄食声被误判为疑似咳嗽（虚高至 14 段）。</li>
            <li><b>现场如何调好：</b>我定位到异常后，您现场开启了 <b>CMN 特征校准</b>（消除稳态信道/风机频偏）并将置信度阈值调优至 <b>0.62</b>，重新推理后误报直降 <b>-57%</b>，精准收敛到 <b>6 段真实疑似咳嗽</b>。</li>
          </ul>`, 'Model Diagnostics: Step 03 现场调优复盘');
        return;
      }
      if (/第2步|2号|切片|降噪|为什么切出/i.test(q)) {
        appendMsg('bot', `<b>1+2 号四阶段降噪与切片</b> 解读：鸡舍风机噪声主要集中在低频与特定谐波段，经过 <b>二阶带通 → 四阶带阻 → 维纳滤波 → 谱减法</b> 后，背景稳态噪底被压低，短时能量与过零率双门限将突发性鸡鸣、啄食与咳嗽先切成候选段（如 ${d.total} 段），再交由 3 号随机森林精准分类，确保“宁可多切、绝不漏切”。`, 'Acoustic Pipeline: Step 02 降噪切片解读');
        return;
      }
      if (/药|休药|治疗|兽医/i.test(q)) {
        appendMsg('bot', `针对 <b>${d.farmText}</b> 呼吸道异常排查建议：<ul><li><b>先分因再用药：</b>先通过 1 号原声复核确认是否为真实群发咳嗽，再排查氨气/通风等环境诱因。</li><li><b>严守休药期：</b>32 日龄已临近中后期育肥阶段，切忌盲目投用广谱抗生素，具体处方与休药期请严格遵照执业兽医师指导与《兽药管理条例》。</li></ul>`, 'RAG: 肉鸡呼吸道安全用药规范');
        return;
      }
      if (/风|温|湿|通风|氨气|环境/i.test(q)) {
        appendMsg('bot', `当前舍内环境 <b>${d.temp}℃ / ${d.humi}%</b>，风机处于 <b>${d.fan}</b>：<ul><li><b>理想参考：</b>32 日龄肉鸡适宜舍温约 21–24℃、相对湿度 55%–65%。</li><li><b>实操建议：</b>若 C 区末端咳嗽集中，建议检查负压导流板角度，确保新风在舍顶混合后再下沉，避免冷风直吹鸡背。</li></ul>`, `RAG: 鸡舍环控分析(${d.temp}℃/${d.humi}%)`);
        return;
      }
      if (/诊断|处置|清单|怎么|分析|结果|咳嗽/i.test(q)) {
        const res = buildDiagnosis();
        appendMsg('bot', res.html, res.tool);
        return;
      }
      const res = buildDiagnosis();
      appendMsg('bot', res.html, res.tool);
    }, 260);
  }

  let greeted = false;
  function togglePanel(forceOpen) {
    const open = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !open);
    refreshCtx();
    if (open && !greeted) {
      greeted = true;
      appendMsg('bot', '你好！我是 <b>慧听禽医 · 声学诊断智能体</b> 🐥<br>我可以实时读取当前鸡舍实测数据、自动调用平台工具，并为你输出针对性的声学研判与环控处置清单。直接点击下方快捷指令即可体验！', 'Agent Ready · Context Synced');
    }
  }

  fab.addEventListener('click', () => togglePanel());
  closeBtn.addEventListener('click', () => togglePanel(false));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value.trim();
    if (!val) return;
    input.value = '';
    handleQuery(val);
  });
  document.querySelectorAll('#agentQuick .agq-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const map = {
        cheap: '有没有更便宜的方法？',
        sleep: '我现在在睡觉，能不能撑到天亮再进鸡舍处理？',
        diag: '请结合当前实测数据生成诊断与处置清单',
        demo: '帮我调用工具跑通 H2D7 实采演示',
        env: '结合当前温湿度和风机档位给些通风建议',
        archive: '帮我调阅往期提前3天预警档案'
      };
      handleQuery(map[btn.dataset.q] || btn.textContent);
    });
  });

  // 暴露全局调用入口，供各步骤智能体条、深夜急报弹窗与病鸡卡片直接交互
  window.HTAgent = {
    open() { togglePanel(true); },
    ask(question) {
      togglePanel(true);
      if (question) handleQuery(question);
    },
    focusInput() {
      togglePanel(true);
      setTimeout(() => input?.focus(), 120);
    }
  };

  // 实时监听 Step 4 计数变化以更新上下文与小红点
  const obs = new MutationObserver(refreshCtx);
  ['s4TotalEvents', 's4SessionCough'].forEach(id => {
    const el = document.getElementById(id);
    if (el) obs.observe(el, { childList: true });
  });
  ['farmSelect', 's1Zone', 's1Temp', 's1Humi'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', refreshCtx);
  });
  refreshCtx();
})();


// ==================== v26 方案 3（主动追因 + 禽病 RAG 知识库 + 隔离工单）& 方案 4（语音零接触副驾驶） ====================
(() => {
  const voiceBtn = document.getElementById('agentVoiceBtn');
  const proCard = document.getElementById('agentProactiveCard');
  const apSummary = document.getElementById('apSummary');
  const apClose = document.getElementById('apCloseBtn');
  const apOpenDiag = document.getElementById('apOpenDiagBtn');
  const apPlayTop = document.getElementById('apPlayTopBtn');
  const panel = document.getElementById('agentPanel');
  const msgs = document.getElementById('agentMsgs');
  const fab = document.getElementById('agentFab');
  if (!msgs || !panel) return;

  // 内置轻量级家禽呼吸道与环控标准 RAG 知识库
  const POULTRY_RAG = [
    {
      title: '《白羽肉鸡饲养管理规范 · 第4章 环控标准》',
      tags: ['温度', '湿度', '通风', '风机', '氨气', 'C区', '末端'],
      body: '28–35 日龄肉鸡适宜舍温 21–24℃，相对湿度 55%–65%，氨气浓度应低于 15 ppm。末端静默区若负压不足易形成通风死角，需核查导流板开启角度与垫料含水率。'
    },
    {
      title: '《家禽呼吸道疾病早期声学排查手册》',
      tags: ['咳嗽', '支原体', '传支', '异常', '隔离', '追因', '知识库'],
      body: '早期支原体（MG）或传染性支气管炎（IB）常在临床死淘前 3–5 天出现夜间及静默区咳嗽频次抬升。建议结合单次原声复核与连续 3 日趋势，达标即启动局部隔离采样。'
    },
    {
      title: '《兽药管理条例 · 肉鸡育肥期休药期规范》',
      tags: ['用药', '休药期', '抗生素', '兽医', '治疗'],
      body: '30 日龄以上肉鸡临近出栏窗口，严禁凭经验盲目投用长休药期药物；发现异常应先排查环境应激，再由执业兽医师采样确诊并开具合规处方。'
    }
  ];

  function appendExtraMsg(role, html, toolLabel = '') {
    const div = document.createElement('div');
    div.className = `ag-msg ${role}`;
    div.innerHTML = (toolLabel ? `<div class="ag-tool-pill">🔧 ${toolLabel}</div>` : '') + html;
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function speakShort(text) {
    try {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      u.rate = 1.08;
      window.speechSynthesis.speak(u);
    } catch {}
  }

  function showRagKnowledge() {
    const cards = POULTRY_RAG.map(item =>
      `<div class="ag-rag-card"><b>📖 ${item.title}</b><div>${item.body}</div></div>`
    ).join('');
    appendExtraMsg('bot', `已从内置 <b>家禽声学与环控 RAG 知识库</b> 检索到 3 条高相关规范：${cards}`, 'RAG: searchPoultryKB(top_k=3)');
  }

  function showWorkOrder() {
    const farmSel = document.getElementById('farmSelect');
    const farmText = farmSel ? farmSel.options[farmSel.selectedIndex]?.text : 'S03 肉鸡舍 · 32日龄';
    const zone = document.getElementById('s1Zone')?.value || 'C';
    const temp = document.getElementById('s1Temp')?.value || '23.4';
    const humi = document.getElementById('s1Humi')?.value || '64';
    const cough = typeof getEffectiveSessionCough === 'function' ? getEffectiveSessionCough() : 0;
    const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const woId = `WO-${zone}-${Date.now().toString().slice(-4)}`;
    appendExtraMsg('bot', `
      已为你自动草拟 <b>《鸡舍异常隔离与复核工单》</b>：
      <div class="ag-wo-box">
        <b>工单编号：${woId}（${nowStr}）</b><br>
        监测对象：${farmText} · <b>${zone} 区</b>（${temp}℃ / ${humi}%）<br>
        异常摘要：本次有效疑似咳嗽 <b>${cough} 次</b><br>
        派单动作：① 1号巡检员完成低置信原声听音核验；② 核查 ${zone} 区饮水线漏水与垫料湿度；③ 若连续 2 日超红线，通知驻场兽医采样。
      </div>
    `, `Tool: draftWorkOrder("${woId}")`);
  }

  function playTopSuspectedClip() {
    const firstAudio = document.querySelector('#s4AnomalyList audio');
    if (firstAudio) {
      firstAudio.currentTime = 0;
      firstAudio.play().catch(() => {});
      appendExtraMsg('bot', '已为你回放队列顶部最可疑的 <b>[低置信优先]</b> 咳嗽原声切片，请听音核验！', 'Tool: playTopAnomalyAudio()');
    } else {
      appendExtraMsg('bot', '当前 Step 04 队列中暂无疑似咳嗽切片，请先运行「⚡ 跑通实采演示」。', 'Tool: playTopAnomalyAudio()');
    }
  }

  // 接管新增的两个快捷按钮（RAG 知识库 & 隔离工单）
  document.querySelectorAll('#agentQuick .agq-btn[data-q="rag"], #agentQuick .agq-btn[data-q="workorder"]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      if (btn.dataset.q === 'rag') {
        appendExtraMsg('user', '检索禽病与环控 RAG 知识库');
        setTimeout(showRagKnowledge, 200);
      } else {
        appendExtraMsg('user', '为当前分区草拟隔离复核工单');
        setTimeout(showWorkOrder, 200);
      }
    }, true);
  });

  // 方案 3：监听 Step 4 高危触发，Agent 主动弹出追因提醒卡（每次推理仅弹一次）
  let lastProactiveKey = '';
  function checkProactiveTrigger() {
    if (document.documentElement.dataset.interface !== 'tech') return;
    const ready = typeof flow !== 'undefined' && flow.sentTo4 && Boolean(flow.classifyData);
    if (!ready) return;
    const cough = typeof getEffectiveSessionCough === 'function' ? getEffectiveSessionCough() : 0;
    const thresh = flow.threshold || 5;
    const key = `${flow.audioName || ''}_${cough}_${flow.classifyData.total}`;
    if (cough >= thresh && key !== lastProactiveKey && panel.classList.contains('hidden')) {
      lastProactiveKey = key;
      const zone = document.getElementById('s1Zone')?.value || 'C';
      const humi = document.getElementById('s1Humi')?.value || '64';
      if (apSummary) {
        apSummary.innerHTML = `主动发现 <b>${zone} 区</b> 本次有效疑似咳嗽达 <b>${cough} 次</b>（超红线 ${thresh} 次），当前湿度 ${humi}%。已检索《白羽肉鸡环控规范》并草拟隔离复核工单。`;
      }
      proCard?.classList.remove('hidden');
    }
  }

  const pObs = new MutationObserver(checkProactiveTrigger);
  const s4CoughEl = document.getElementById('s4SessionCough');
  if (s4CoughEl) pObs.observe(s4CoughEl, { childList: true });

  apClose?.addEventListener('click', () => proCard?.classList.add('hidden'));
  apOpenDiag?.addEventListener('click', () => {
    proCard?.classList.add('hidden');
    if (panel.classList.contains('hidden')) fab?.click();
    setTimeout(() => { showRagKnowledge(); showWorkOrder(); }, 180);
  });
  apPlayTop?.addEventListener('click', () => {
    proCard?.classList.add('hidden');
    if (panel.classList.contains('hidden')) fab?.click();
    setTimeout(playTopSuspectedClip, 150);
  });

  // 方案 4：Web Speech API 零接触语音副驾驶
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  let listening = false;

  if (voiceBtn) {
    voiceBtn.addEventListener('click', () => {
      if (!SpeechRec) {
        appendExtraMsg('bot', '当前浏览器暂不支持原生语音识别（建议使用电脑 Chrome / Edge 体验语音副驾驶），你可以直接打字或点击上方快捷按钮体验工具调用。', 'Voice: Web Speech API 不可用');
        return;
      }
      if (listening && rec) {
        rec.stop();
        return;
      }
      rec = new SpeechRec();
      rec.lang = 'zh-CN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      listening = true;
      voiceBtn.classList.add('listening');
      appendExtraMsg('bot', '🎙️ 语音副驾驶已倾听中… 请直接说出指令（例如：“跑通演示”、“播放咳嗽”、“打开往期档案”、“生成报告”、“查知识库”）。', 'Voice Copilot · Listening');

      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (!transcript) return;
        appendExtraMsg('user', `🎙️ “${transcript}”`);
        if (/播|听|咳嗽声|切片/.test(transcript)) {
          playTopSuspectedClip();
          speakShort('已为您播放最可疑的咳嗽原声切片');
        } else if (/知识库|手册|rag|追因/i.test(transcript)) {
          showRagKnowledge();
          speakShort('已检索家禽声学与环控知识库');
        } else if (/工单|隔离/.test(transcript)) {
          showWorkOrder();
          speakShort('已为您草拟隔离复核工单');
        } else if (/配色|换色|颜色/.test(transcript)) {
          document.getElementById('paletteSwitchBtn')?.click();
          appendExtraMsg('bot', '已为你切换多色极光背景！', 'Tool: switchAuroraPalette()');
          speakShort('已切换背景配色');
        } else {
          // 复用智能体主输入框处理（演示/报告/档案/手势/诊断）
          const inp = document.getElementById('agentInput');
          const fm = document.getElementById('agentForm');
          if (inp && fm) {
            inp.value = transcript;
            fm.dispatchEvent(new Event('submit', { cancelable: true }));
          }
        }
      };
      rec.onerror = () => {
        appendExtraMsg('bot', '未能识别到清晰语音，请确认麦克风权限已开启后再点 🎙️ 重试。', 'Voice: 未检测到有效语音');
      };
      rec.onend = () => {
        listening = false;
        voiceBtn.classList.remove('listening');
      };
      rec.start();
    });
  }
})();


// ==================== v27 像素小鸡智能体动态台词气泡互动 ====================
(() => {
  const bubble = document.getElementById('pxChickBubble');
  if (!bubble) return;
  const idleLines = [
    '叽~ 点我诊断!',
    '🎧 实时监听中~',
    '🎙️ 支持语音指挥哦',
    '📊 点我查知识库'
  ];
  let idx = 0;

  function updateBubble() {
    const ready = typeof flow !== 'undefined' && flow.sentTo4 && Boolean(flow.classifyData);
    const cough = ready && typeof getEffectiveSessionCough === 'function' ? getEffectiveSessionCough() : 0;
    const thresh = typeof flow !== 'undefined' ? (flow.threshold || 5) : 5;
    if (ready && cough >= thresh) {
      bubble.textContent = `⚠️ 检出 ${cough} 次咳嗽!`;
      bubble.classList.add('alert');
    } else {
      bubble.classList.remove('alert');
      bubble.textContent = idleLines[idx % idleLines.length];
      idx++;
    }
  }

  setInterval(updateBubble, 4200);
  const s4El = document.getElementById('s4SessionCough');
  if (s4El) new MutationObserver(updateBubble).observe(s4El, { childList: true });
})();


// ==================== v29 喊“慧听 / 小鸡 / 禽医”连续免触控语音唤醒引擎 ====================
(() => {
  const wakeBtn = document.getElementById('wakeVoiceBtn');
  const fab = document.getElementById('agentFab');
  const panel = document.getElementById('agentPanel');
  const bubble = document.getElementById('pxChickBubble');
  const msgs = document.getElementById('agentMsgs');
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!wakeBtn) return;

  let wakeActive = false;
  let wakeRec = null;
  let awaitFollowupUntil = 0;

  function speakReply(txt) {
    try {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(txt);
      u.lang = 'zh-CN';
      u.rate = 1.08;
      window.speechSynthesis.speak(u);
    } catch {}
  }

  function showToastMsg(txt) {
    const t = document.getElementById('toast');
    if (t) {
      t.textContent = txt;
      t.classList.add('show');
      clearTimeout(t._tm);
      t._tm = setTimeout(() => t.classList.remove('show'), 2800);
    }
  }

  function dispatchVoiceCommand(cmd) {
    if (!cmd) return;
    if (panel && panel.classList.contains('hidden')) fab?.click();
    // 特殊指令直接路由
    if (/关闭|收起|退下|再见/.test(cmd)) {
      panel?.classList.add('hidden');
      speakReply('好的，我先退下待命，有需要再喊我');
      return;
    }
    if (/配色|换色|换个颜色|换背景/.test(cmd)) {
      document.getElementById('paletteSwitchBtn')?.click();
      speakReply('已为您切换背景配色');
      return;
    }
    if (/播|听一下|咳嗽声|切片/.test(cmd)) {
      const firstAudio = document.querySelector('#s4AnomalyList audio');
      if (firstAudio) { firstAudio.currentTime = 0; firstAudio.play().catch(() => {}); speakReply('正在为您播放最可疑的咳嗽原声'); }
      else { speakReply('当前还没有检测到咳嗽切片，您可以说慧听跑通演示'); }
      return;
    }
    if (/知识库|手册|查资料/.test(cmd)) {
      document.querySelector('#agentQuick .agq-btn[data-q="rag"]')?.click();
      speakReply('已为您检索禽病与环控知识库');
      return;
    }
    if (/工单|隔离/.test(cmd)) {
      document.querySelector('#agentQuick .agq-btn[data-q="workorder"]')?.click();
      speakReply('已为您草拟鸡舍隔离复核工单');
      return;
    }
    // 其余全部送入智能体主对话（支持跑通演示、出报告、往期档案、隔空手势、诊断、温湿度、用药等）
    const inp = document.getElementById('agentInput');
    const fm = document.getElementById('agentForm');
    if (inp && fm) {
      inp.value = cmd;
      fm.dispatchEvent(new Event('submit', { cancelable: true }));
      if (/演示|跑/.test(cmd)) speakReply('收到，正在为您自动运行真实样本全链路演示');
      else if (/档案|往期/.test(cmd)) speakReply('已为您打开往期连续监测档案');
      else if (/报告/.test(cmd)) speakReply('正在为您打开巡检报告');
      else if (/手势/.test(cmd)) speakReply('已为您开启隔空手势控制');
      else speakReply('收到，已为您生成智能研判与建议');
    }
  }

  function startWakeLoop() {
    if (!SpeechRec) {
      showToastMsg('当前浏览器不支持语音唤醒，请使用电脑 Chrome 或 Edge');
      return;
    }
    wakeActive = true;
    wakeBtn.classList.add('active');
    wakeBtn.textContent = '🔴 唤醒监听中（喊“慧听”）';
    fab?.classList.add('wake-on');
    if (bubble) bubble.textContent = '👂 喊“慧听”指挥我!';
    showToastMsg('已开启语音唤醒！直接说：“慧听，跑通演示 / 打开档案 / 诊断一下”');

    const launch = () => {
      if (!wakeActive) return;
      try {
        wakeRec = new SpeechRec();
        wakeRec.lang = 'zh-CN';
        wakeRec.continuous = true;
        wakeRec.interimResults = true;
        let lastExecAt = 0;

        wakeRec.onresult = (ev) => {
          const last = ev.results[ev.results.length - 1];
          if (!last) return;
          const raw = (last[0]?.transcript || '').trim();
          if (!raw) return;

          // 严格唤醒词模式：只有喊出“慧听”才唤醒响应，平时讲PPT绝不乱蹦！
          const wakeRegex = /(?:你好|嗨|喂)?\s*(?:慧听|会听|汇听|惠听)[，,。、\s]*(.*)/i;
          const m = raw.match(wakeRegex);
          const inFollowup = Date.now() < awaitFollowupUntil;

          // 仅在检测到“慧听”或已处于唤醒追问窗口时，才在气泡实时显示字幕
          if ((m || inFollowup) && bubble) {
            bubble.textContent = `🎤 ${raw.slice(-10)}`;
          }

          if (!last.isFinal) return;
          if (Date.now() - lastExecAt < 1200) return;

          if (m) {
            lastExecAt = Date.now();
            const cmd = (m[1] || '').trim();
            if (cmd.length >= 2) {
              if (bubble) bubble.textContent = `⚡ 收到：${cmd.slice(0, 8)}`;
              dispatchVoiceCommand(cmd);
              awaitFollowupUntil = 0;
            } else {
              awaitFollowupUntil = Date.now() + 8000;
              if (panel && panel.classList.contains('hidden')) fab?.click();
              if (bubble) bubble.textContent = '🐥 我在！请说需求~';
              speakReply('我在呢，请说您的需求');
            }
          } else if (inFollowup) {
            lastExecAt = Date.now();
            awaitFollowupUntil = 0;
            if (bubble) bubble.textContent = `⚡ 执行：${raw.slice(0, 8)}`;
            dispatchVoiceCommand(raw);
          }
        };

        wakeRec.onerror = (e) => {
          if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
            stopWakeLoop();
            showToastMsg('❌ 麦克风权限被拦截：请点击浏览器地址栏左侧图标允许麦克风');
          } else if (e.error === 'audio-capture') {
            stopWakeLoop();
            showToastMsg('❌ 未检测到电脑麦克风，请检查系统声音输入设备');
          } else if (e.error === 'network') {
            stopWakeLoop();
            if (bubble) bubble.textContent = '🌐 语音服务连不上';
            showToastMsg('⚠️ 当前浏览器语音云服务不可达（Chrome 需科学上网，建议换用微软 Edge 浏览器）');
          }
        };
        wakeRec.onend = () => {
          if (wakeActive) setTimeout(launch, 350);
        };
        wakeRec.start();
      } catch {
        if (wakeActive) setTimeout(launch, 800);
      }
    };
    launch();
  }

  function stopWakeLoop() {
    wakeActive = false;
    wakeBtn.classList.remove('active');
    wakeBtn.textContent = '🗣️ 喊“慧听”唤醒';
    fab?.classList.remove('wake-on');
    try { wakeRec?.stop(); } catch {}
    wakeRec = null;
  }

  wakeBtn.addEventListener('click', () => {
    if (wakeActive) stopWakeLoop();
    else startWakeLoop();
  });
})();
