(() => {
  const cv = document.getElementById('barn3dCanvas');
  if (!cv) return;
  const ctx = cv.getContext('2d');

  const ZONES = [
    { id: 0, code: 'A区', ch: 'CH1', health: '99.2%', status: '安静平稳', coughs: 0, temp: '23.1℃', humi: '55%', db: '57 dB', color: '#34d399', glow: 'rgba(52,211,153,0.35)', fill: 'rgba(52,211,153,0.16)', level: 'ok' },
    { id: 1, code: 'B区', ch: 'CH2', health: '97.4%', status: '高响度活跃', coughs: 1, temp: '23.3℃', humi: '58%', db: '63 dB', color: '#38bdf8', glow: 'rgba(56,189,248,0.35)', fill: 'rgba(56,189,248,0.16)', level: 'ok' },
    { id: 2, code: 'C区', ch: 'CH3', health: '91.6%', status: '偏潮预警', coughs: 4, temp: '23.4℃', humi: '64%', db: '64 dB', color: '#fbbf24', glow: 'rgba(251,191,36,0.42)', fill: 'rgba(251,191,36,0.18)', level: 'warn' },
    { id: 3, code: 'D区', ch: 'CH4', health: '84.8%', status: '密集连咳告警', coughs: 6, temp: '23.6℃', humi: '66%', db: '67 dB', color: '#f87171', glow: 'rgba(248,113,113,0.48)', fill: 'rgba(248,113,113,0.22)', level: 'danger' }
  ];

  let viewMode = '3d'; // '3d' | '2d'
  let activeZone = 3;  // 默认高亮 D区（或跟随用户点击）
  let hoverZone = -1;
  let t = 0;

  // 粒子气流（模拟大仓通风）
  const particles = Array.from({ length: 34 }, (_, i) => ({
    u: (i / 34) + Math.random() * 0.05,
    v: 0.1 + Math.random() * 0.8,
    z: 0.15 + Math.random() * 0.55,
    spd: 0.0022 + Math.random() * 0.0018
  }));

  // 3D 等轴测投影（u: 0..1 沿大仓长度方向 A->B->C->D，v: 0..1 沿大仓宽度方向，z: 0..1 高度）
  function proj3D(u, v, z, W, H) {
    const cx = W * 0.50;
    const cy = H * 0.63;
    const L = W * 0.56;
    const D = W * 0.25;
    const Z = H * 0.30;
    const x = cx + (u - 0.5) * L * 0.84 - (v - 0.5) * D * 0.88;
    const y = cy + (u - 0.5) * L * 0.27 + (v - 0.5) * D * 0.44 - z * Z;
    return { x, y };
  }

  function proj2D(u, v, W, H) {
    const padX = W * 0.09, padY = H * 0.22;
    const bw = W - padX * 2, bh = H - padY * 1.9;
    return { x: padX + u * bw, y: padY + v * bh };
  }

  function poly(pts) {
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
  }

  // 记录每帧 4 个区域的屏幕多边形用于点击/悬停检测
  let zonePolys = [];

  function pointInPoly(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
      const intersect = ((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi + 1e-6) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function syncSelection(idx, triggerBelow) {
    activeZone = idx;
    document.querySelectorAll('#barnZoneList .bz-item').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.zone) === idx);
    });
    if (triggerBelow) {
      const btn = document.querySelector(`.zone-focus button[data-zone-index="${idx}"]`);
      if (btn) btn.click();
    }
  }

  function draw3D(W, H) {
    // 1. 外部全息地板网格
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.09)';
    ctx.lineWidth = 1;
    for (let i = -2; i <= 10; i++) {
      const u = i / 8;
      const a = proj3D(u, -0.35, 0, W, H), b = proj3D(u, 1.35, 0, W, H);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (let j = -1; j <= 5; j++) {
      const v = j / 4;
      const a = proj3D(-0.18, v, 0, W, H), b = proj3D(1.18, v, 0, W, H);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }

    // 2. 大仓底座外发光边框
    const basePts = [
      proj3D(0, 0, 0, W, H), proj3D(1, 0, 0, W, H),
      proj3D(1, 1, 0, W, H), proj3D(0, 1, 0, W, H)
    ];
    poly(basePts);
    ctx.fillStyle = 'rgba(8, 22, 18, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // 3. 大仓内部 4 个区域（沿大仓长度均匀分为 A / B / C / D 四区）
    zonePolys = [];
    ZONES.forEach((z, idx) => {
      const u0 = idx * 0.25 + 0.008;
      const u1 = (idx + 1) * 0.25 - 0.008;
      const pts = [
        proj3D(u0, 0.04, 0.01, W, H),
        proj3D(u1, 0.04, 0.01, W, H),
        proj3D(u1, 0.96, 0.01, W, H),
        proj3D(u0, 0.96, 0.01, W, H)
      ];
      zonePolys.push(pts);

      const isSel = activeZone === idx;
      const isHov = hoverZone === idx;
      poly(pts);
      ctx.fillStyle = z.fill;
      ctx.globalAlpha = isSel ? 1 : (isHov ? 0.85 : 0.58);
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.strokeStyle = z.color;
      ctx.lineWidth = isSel ? 2.2 : 1.1;
      ctx.stroke();

      // 水线/料线细轨
      [0.32, 0.68].forEach((vr) => {
        const r1 = proj3D(u0 + 0.01, vr, 0.02, W, H);
        const r2 = proj3D(u1 - 0.01, vr, 0.02, W, H);
        ctx.strokeStyle = 'rgba(226,240,230,0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(r1.x, r1.y); ctx.lineTo(r2.x, r2.y); ctx.stroke();
      });

      // 区域中心点 + 声纹雷达脉冲圈（C区/D区强烈脉冲，A/B柔和）
      const uc = (u0 + u1) / 2;
      const center = proj3D(uc, 0.5, 0.04, W, H);
      const pulse = (t * (z.level === 'danger' ? 1.8 : z.level === 'warn' ? 1.3 : 0.7) + idx * 0.35) % 1;
      const rad = 10 + pulse * (z.level === 'danger' ? 38 : z.level === 'warn' ? 30 : 20);
      ctx.save();
      ctx.strokeStyle = z.color;
      ctx.globalAlpha = (1 - pulse) * (z.level === 'ok' ? 0.45 : 0.85);
      ctx.lineWidth = z.level === 'ok' ? 1.2 : 2;
      ctx.beginPath();
      ctx.ellipse(center.x, center.y, rad, rad * 0.46, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 悬挂声纹麦克风探头（从屋顶垂下到区域上方）
      const micTop = proj3D(uc, 0.5, 0.82, W, H);
      const micBot = proj3D(uc, 0.5, 0.44, W, H);
      ctx.strokeStyle = 'rgba(215, 244, 90, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(micTop.x, micTop.y); ctx.lineTo(micBot.x, micBot.y); ctx.stroke();
      ctx.fillStyle = z.color;
      ctx.beginPath(); ctx.arc(micBot.x, micBot.y, isSel ? 4.5 : 3.2, 0, Math.PI * 2); ctx.fill();
    });

    // 4. 流动气流粒子（模拟风机纵向通风）
    particles.forEach((pt) => {
      pt.u = (pt.u + pt.spd) % 1;
      const p1 = proj3D(pt.u, pt.v, pt.z, W, H);
      const p2 = proj3D(Math.max(0, pt.u - 0.03), pt.v, pt.z, W, H);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.28)';
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(p2.x, p2.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    });

    // 5. 半透明 3D 大仓玻璃钢架外壳（屋脊 + 5 榀人字桁架 + 前后山墙）
    const wallH = 0.56, ridgeH = 0.92;
    const ribs = [0, 0.25, 0.5, 0.75, 1];
    ribs.forEach((u, idx) => {
      const fl = proj3D(u, 0, 0, W, H), fr = proj3D(u, 1, 0, W, H);
      const el = proj3D(u, 0, wallH, W, H), er = proj3D(u, 1, wallH, W, H);
      const rg = proj3D(u, 0.5, ridgeH, W, H);

      ctx.strokeStyle = (idx === 0 || idx === 4) ? 'rgba(56, 189, 248, 0.62)' : 'rgba(56, 189, 248, 0.24)';
      ctx.lineWidth = (idx === 0 || idx === 4) ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(fl.x, fl.y); ctx.lineTo(el.x, el.y);
      ctx.lineTo(rg.x, rg.y); ctx.lineTo(er.x, er.y);
      ctx.lineTo(fr.x, fr.y);
      ctx.stroke();
    });

    // 屋脊线与两侧檐口纵梁
    const beams = [
      [proj3D(0, 0, wallH, W, H), proj3D(1, 0, wallH, W, H)],
      [proj3D(0, 1, wallH, W, H), proj3D(1, 1, wallH, W, H)],
      [proj3D(0, 0.5, ridgeH, W, H), proj3D(1, 0.5, ridgeH, W, H)]
    ];
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
    ctx.lineWidth = 1.4;
    beams.forEach(([a, b]) => {
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    });

    // 半透明屋面玻璃光泽
    const roofBack = [proj3D(0, 0, wallH, W, H), proj3D(1, 0, wallH, W, H), proj3D(1, 0.5, ridgeH, W, H), proj3D(0, 0.5, ridgeH, W, H)];
    poly(roofBack);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
    ctx.fill();
    const roofFront = [proj3D(0, 0.5, ridgeH, W, H), proj3D(1, 0.5, ridgeH, W, H), proj3D(1, 1, wallH, W, H), proj3D(0, 1, wallH, W, H)];
    poly(roofFront);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.05)';
    ctx.fill();

    // 左侧山墙 3 台旋转风机图标
    [0.25, 0.5, 0.75].forEach((fv) => {
      const fp = proj3D(0, fv, 0.28, W, H);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(fp.x, fp.y, 7, 0, Math.PI * 2); ctx.stroke();
      for (let b = 0; b < 3; b++) {
        const ang = t * 5 + (b * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.moveTo(fp.x, fp.y);
        ctx.lineTo(fp.x + Math.cos(ang) * 5.5, fp.y + Math.sin(ang) * 5.5);
        ctx.stroke();
      }
    });

    // 6. 悬浮 3D HUD 标签（类似 SmartEars 悬浮气泡标牌）
    ZONES.forEach((z, idx) => {
      const uc = idx * 0.25 + 0.125;
      const anchor = proj3D(uc, 0.5, 0.96, W, H);
      const bx = anchor.x - 48, by = anchor.y - 44, bw = 96, bh = 36;
      const isSel = activeZone === idx;

      // 引线
      ctx.strokeStyle = z.color;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(anchor.x, anchor.y - 8); ctx.lineTo(anchor.x, anchor.y + 8); ctx.stroke();
      ctx.globalAlpha = 1;

      // 标签卡片
      ctx.fillStyle = isSel ? 'rgba(12, 28, 22, 0.96)' : 'rgba(8, 18, 14, 0.86)';
      ctx.strokeStyle = isSel ? z.color : 'rgba(187, 197, 160, 0.28)';
      ctx.lineWidth = isSel ? 1.8 : 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f3f9e9';
      ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
      ctx.fillText(`${z.code} · ${z.coughs}声`, bx + 8, by + 15);
      ctx.fillStyle = z.color;
      ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.fillText(`${z.health} ${z.humi}`, bx + 8, by + 30);
    });
  }

  function draw2D(W, H) {
    zonePolys = [];
    const outer = [proj2D(0, 0, W, H), proj2D(1, 0, W, H), proj2D(1, 1, W, H), proj2D(0, 1, W, H)];
    poly(outer);
    ctx.fillStyle = 'rgba(8, 20, 15, 0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ZONES.forEach((z, idx) => {
      const u0 = idx * 0.25 + 0.012, u1 = (idx + 1) * 0.25 - 0.012;
      const pts = [proj2D(u0, 0.06, W, H), proj2D(u1, 0.06, W, H), proj2D(u1, 0.94, W, H), proj2D(u0, 0.94, W, H)];
      zonePolys.push(pts);
      const isSel = activeZone === idx;

      poly(pts);
      ctx.fillStyle = z.fill;
      ctx.globalAlpha = isSel ? 1 : 0.65;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = z.color;
      ctx.lineWidth = isSel ? 2.4 : 1.2;
      ctx.stroke();

      const c = proj2D((u0 + u1) / 2, 0.5, W, H);
      ctx.fillStyle = '#f3f9e9';
      ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(z.code, c.x, c.y - 16);
      ctx.fillStyle = z.color;
      ctx.font = 'bold 13px "Microsoft YaHei", sans-serif';
      ctx.fillText(`${z.coughs} 声 · ${z.status}`, c.x, c.y + 8);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '12px ui-monospace, monospace';
      ctx.fillText(`${z.temp} | ${z.humi} | ${z.db}`, c.x, c.y + 30);
      ctx.textAlign = 'left';
    });
  }

  function render() {
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.45, 20, W * 0.5, H * 0.5, W * 0.6);
    bg.addColorStop(0, 'rgba(14, 38, 32, 0.92)');
    bg.addColorStop(1, 'rgba(5, 11, 9, 0.98)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    t += 0.016;
    if (viewMode === '3d') draw3D(W, H);
    else draw2D(W, H);
    requestAnimationFrame(render);
  }
  requestAnimationFrame(render);

  function getCanvasCoords(ev) {
    const rect = cv.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / rect.width) * cv.width,
      y: ((ev.clientY - rect.top) / rect.height) * cv.height
    };
  }

  cv.addEventListener('mousemove', (ev) => {
    const { x, y } = getCanvasCoords(ev);
    let found = -1;
    for (let i = 0; i < zonePolys.length; i++) {
      if (pointInPoly(x, y, zonePolys[i])) { found = i; break; }
    }
    hoverZone = found;
    cv.style.cursor = found >= 0 ? 'pointer' : 'default';
  });

  cv.addEventListener('click', (ev) => {
    const { x, y } = getCanvasCoords(ev);
    for (let i = 0; i < zonePolys.length; i++) {
      if (pointInPoly(x, y, zonePolys[i])) {
        syncSelection(i, true);
        break;
      }
    }
  });

  document.querySelectorAll('#barnViewToggle button').forEach((btn) => {
    btn.addEventListener('click', () => {
      viewMode = btn.dataset.mode || '3d';
      document.querySelectorAll('#barnViewToggle button').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('#barnZoneList .bz-item').forEach((el) => {
    el.addEventListener('click', () => syncSelection(Number(el.dataset.zone || 0), true));
  });
})();
