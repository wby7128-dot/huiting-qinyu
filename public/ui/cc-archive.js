(() => {
const COHORT_DAYS = [
  { day: 1,  detected: 198, actual: 222, human: 196, note: 'Day 1 初始健康基线：三方读数接近（约 200 次），鸡群整体平稳。' },
  { day: 2,  detected: 382, actual: 324, human: 260, note: 'Day 2 偶发波动：系统敏感捕捉到短暂咳嗽抬头，人工判断仍偏低。' },
  { day: 3,  detected: 298, actual: 336, human: 260, note: 'Day 3 持续监测：真实咳嗽维持在 330 左右，人工仍停留在 260 档位。' },
  { day: 4,  detected: 430, actual: 430, human: 390, note: 'Day 4 精准重合：系统检出 430 与真实 430 完全一致，异常趋势开始显现。' },
  { day: 5,  detected: 472, actual: 476, human: 390, milestone: 'star', note: '★ 系统提前预警节点：AI 检出 472（真实 476，误差仅 0.8%），率先触发预警；此时人工判断仍停留在 390，AI 提前整整 3 天预警！' },
  { day: 6,  detected: 465, actual: 432, human: 390, note: 'Day 6 持续高位：咳嗽频次维持在 430–465 区间，人工仍未察觉升级。' },
  { day: 7,  detected: 492, actual: 528, human: 390, note: 'Day 7 爆发前夜：真实咳嗽已突破 528，系统同步跟涨至 492，人工仍滞后在 390。' },
  { day: 8,  detected: 574, actual: 612, human: 780, milestone: 'tri', note: '▲ 人工滞后察觉节点：直到第 8 天人工才主观发现爆发并将估测跃升至 780，比系统预警足足晚了 3 天！' },
  { day: 9,  detected: 692, actual: 686, human: 780, note: 'Day 9 疫情峰值日：系统检出 692 与真实峰值 686 误差仅 0.9%，而人工粗估偏高至 780。' },
  { day: 10, detected: 652, actual: 642, human: 780, note: 'Day 10 峰值高位：系统检出 652 紧贴真实 642，干预措施开始介入。' },
  { day: 11, detected: 498, actual: 536, human: 780, note: 'Day 11 干预初见成效：真实与系统曲线同步明显回落，人工仍僵持在 780 高位。' },
  { day: 12, detected: 520, actual: 550, human: 780, note: 'Day 12 恢复震荡期：系统如实反映 520 次小幅反复，精准指导后续防控。' },
  { day: 13, detected: 472, actual: 446, human: 780, note: 'Day 13 明显好转：实际咳嗽已降至 446，人工判断依然严重滞后停留在 780。' },
  { day: 14, detected: 342, actual: 376, human: 390, note: 'Day 14 恢复阶段：人工此时才下调判断档位，系统已连续 4 天精准追踪下降轨迹。' },
  { day: 15, detected: 360, actual: 346, human: 390, note: 'Day 15 趋于稳定：系统 360 与真实 346 高度吻合，呼吸道症状大幅缓解。' },
  { day: 16, detected: 298, actual: 292, human: 390, note: 'Day 16 回归安全区：系统检出 298 与真实 292 仅差 6 次（误差 2.1%）。' },
  { day: 17, detected: 148, actual: 152, human: 196, note: 'Day 17 完全康复：鸡群咳嗽回落至 150 左右健康水平，完成全周期闭环追踪。' }
];

const archivePhases = {
  d3: {
    title: '第 1–3 天连续监测 · 初期平稳基线',
    days: [1, 2, 3],
    defaultDay: 3,
    caption: '前 3 天鸡群处于初始基线期（200–340 次），AI 曲线紧随真实咳嗽波动，记录早期健康参考值。',
    kpis: [
      { lbl: '监测跨度', val: '1–3 天', cls: '' },
      { lbl: '日均系统检出', val: '293 次', cls: 'ok' },
      { lbl: '阶段状态', val: '基线平稳', cls: 'ok' }
    ],
    customImg: null
  },
  d5: {
    title: '第 1–5 天连续监测 · Day 5 ★ 系统率先预警',
    days: [1, 2, 3, 4, 5],
    defaultDay: 5,
    caption: '第 5 天（红星 ★）系统检出 472 次（真实 476，误差仅 0.8%），率先触发预警；此时人工判断仍停留在 390 平缓线。',
    kpis: [
      { lbl: '系统预警日', val: 'Day 5 ★', cls: 'danger' },
      { lbl: 'Day 5 误差', val: '0.8%', cls: 'ok' },
      { lbl: '预警领先', val: '提前 3 天', cls: 'ok' }
    ],
    customImg: null
  },
  d7: {
    title: '第 1–7 天连续监测 · 爆发前夜持续爬升',
    days: [1, 2, 3, 4, 5, 6, 7],
    defaultDay: 7,
    caption: '第 6–7 天真实咳嗽突破 528，系统同步持续告警；人工经验判断连续 4 天仍停滞在 390 未察觉升级。',
    kpis: [
      { lbl: '第7天真实', val: '528 次', cls: 'danger' },
      { lbl: '系统检出', val: '492 次', cls: 'danger' },
      { lbl: '人工判断', val: '仍停 390', cls: '' }
    ],
    customImg: null
  },
  d10: {
    title: '第 1–10 天连续监测 · 爆发峰值与人工滞后',
    days: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    defaultDay: 8,
    caption: '第 8 天（黄三角 ▲）人工才主观察觉爆发并粗估跳至 780；Day 9 峰值系统检出 692 vs 真实 686（贴合度 99.1%）。',
    kpis: [
      { lbl: '人工察觉日', val: 'Day 8 ▲', cls: 'danger' },
      { lbl: '峰值检出', val: '692 次', cls: 'danger' },
      { lbl: '峰值贴合度', val: '99.1%', cls: 'ok' }
    ],
    customImg: null
  },
  d14: {
    title: '第 1–14 天连续监测 · 干预后显著回落',
    days: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
    defaultDay: 14,
    caption: '干预介入后 Day 11–14 咳嗽数从 692 持续降至 342，系统实时量化好转趋势，而人工直到第 14 天才下调判断。',
    kpis: [
      { lbl: '监测跨度', val: '1–14 天', cls: '' },
      { lbl: '峰值→第14天', val: '692→342', cls: 'ok' },
      { lbl: '回落幅度', val: '-50.6%', cls: 'ok' }
    ],
    customImg: null
  },
  d17: {
    title: '第 1–17 天全景对比 · 完整闭环康复追踪',
    days: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
    defaultDay: 5,
    caption: '完整 17 天全景：红星（Day 5）系统提前预警 vs 黄三角（Day 8）人工滞后察觉，全程紧贴真实曲线直至 Day 17 康复。',
    kpis: [
      { lbl: '连续监测', val: '17 天', cls: '' },
      { lbl: '提前预警', val: '3 天 ★', cls: 'ok' },
      { lbl: '平均贴合度', val: '94.3%', cls: 'ok' }
    ],
    customImg: null
  }
};

let currentArchKey = 'd5';
let selectedArchDay = 5;
let archSeriesVisible = { detected: true, actual: true, human: true };
let archHitPoints = [];

function drawStar(ctx, cx, cy, spikes, outerR, innerR, color) {
  let rot = (Math.PI / 2) * 3;
  const step = Math.PI / spikes;
  ctx.beginPath();
  ctx.moveTo(cx, cy - outerR);
  for (let i = 0; i < spikes; i++) {
    ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
    rot += step;
    ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
    rot += step;
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawSmoothPath(ctx, pts) {
  if (!pts.length) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
  }
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

let archAnimRaf = 0;
function startArchiveLoop() {
  if (archAnimRaf) return;
  const tick = () => {
    const drawer = document.getElementById('historyDrawer');
    if (drawer && drawer.classList.contains('open') && !document.hidden) {
      drawArchiveChart();
      archAnimRaf = requestAnimationFrame(tick);
    } else {
      archAnimRaf = 0;
    }
  };
  archAnimRaf = requestAnimationFrame(tick);
}

// 沿着分段平滑曲线插值任意进度 u ∈ [0, 1] 的坐标，用于实时光束彗星动画
function sampleCurvePoint(pts, u) {
  if (!pts.length) return { x: 0, y: 0 };
  if (pts.length === 1) return pts[0];
  const scaled = Math.max(0, Math.min(1, u)) * (pts.length - 1);
  const i = Math.min(pts.length - 2, Math.floor(scaled));
  const f = scaled - i;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[i + 1];
  const p3 = pts[Math.min(pts.length - 1, i + 2)];
  const f2 = f * f, f3 = f2 * f;
  const x = 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * f + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * f2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * f3);
  const y = 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * f + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * f2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * f3);
  return { x, y };
}

function drawArchiveChart() {
  const c = document.getElementById('archDemoCanvas');
  if (!c) return;
  const ctx = c.getContext('2d');
  const rect = c.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(760, Math.round(rect.width || 1120));
  const H = Math.max(380, Math.round(rect.height || 460));
  if (c.width !== W * dpr || c.height !== H * dpr) {
    c.width = W * dpr;
    c.height = H * dpr;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const nowSec = performance.now() * 0.001;

  // 0. 深海蓝指挥屏渐变底色
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#09182c');
  bg.addColorStop(1, '#040b16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const phase = archivePhases[currentArchKey];
  const rows = phase.days.map(d => COHORT_DAYS[d - 1]);
  const pad = { t: 74, r: 64, b: 50, l: 64 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const allVals = rows.flatMap(r => [r.detected, r.actual, r.human]);
  const rawMax = Math.max(...allVals);
  const rawMin = Math.min(...allVals);
  const minY = Math.max(0, Math.floor((rawMin - 60) / 50) * 50);
  const maxY = Math.ceil((rawMax * 1.24) / 50) * 50;

  const yOf = v => pad.t + plotH - ((v - minY) / (maxY - minY)) * plotH;
  const xOfIdx = i => rows.length === 1 ? pad.l + plotW / 2 : pad.l + (i / (rows.length - 1)) * plotW;

  // 1. 精密遥测水平网格 + 等宽刻度
  ctx.lineWidth = 1;
  ctx.font = '600 12px "Fira Code", Consolas, monospace';
  const tickCount = 5;
  for (let k = 0; k <= tickCount; k++) {
    const yv = Math.round(minY + ((maxY - minY) * k) / tickCount);
    const y = Math.round(yOf(yv)) + 0.5;
    ctx.strokeStyle = k === 0 ? 'rgba(56, 189, 248, 0.34)' : 'rgba(56, 189, 248, 0.10)';
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillStyle = '#8fb3d9';
    ctx.textAlign = 'right';
    ctx.fillText(String(yv), pad.l - 12, y + 4);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#7dd3fc';
  ctx.font = '600 12px "Fira Sans", sans-serif';
  ctx.fillText('咳嗽次数 / 天', 14, pad.t - 34);

  c._logicalW = W;
  archHitPoints = rows.map((r, i) => ({ x: xOfIdx(i), row: r }));

  // 垂直辅助线
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.06)';
  ctx.lineWidth = 1;
  archHitPoints.forEach(p => {
    const x = Math.round(p.x) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + plotH); ctx.stroke();
  });

  // 2. 「AI 提前 3 天盲区差值带」斜纹填充（直观高亮 AI 曲线高于人工判断的提前预警差值！）
  const p5 = archHitPoints.find(p => p.row.day === 5);
  const p8 = archHitPoints.find(p => p.row.day === 8);
  if (p5 && archSeriesVisible.detected && archSeriesVisible.human) {
    const startIdx = archHitPoints.findIndex(p => p.row.day === 5);
    const endIdx = p8 ? archHitPoints.findIndex(p => p.row.day === 8) : archHitPoints.length - 1;
    if (startIdx >= 0 && endIdx >= startIdx) {
      ctx.save();
      ctx.beginPath();
      for (let i = startIdx; i <= endIdx; i++) {
        const pt = archHitPoints[i];
        const y = yOf(pt.row.detected);
        if (i === startIdx) ctx.moveTo(pt.x, y);
        else ctx.lineTo(pt.x, y);
      }
      for (let i = endIdx; i >= startIdx; i--) {
        const pt = archHitPoints[i];
        ctx.lineTo(pt.x, yOf(pt.row.human));
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
      ctx.fill();
      ctx.clip();
      // 45° 精密警示斜纹线
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.28)';
      ctx.lineWidth = 1.2;
      for (let sx = pad.l - plotH; sx < W; sx += 12) {
        ctx.beginPath();
        ctx.moveTo(sx, pad.t);
        ctx.lineTo(sx + plotH, pad.t + plotH);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  if (p5 && p8) {
    const gx1 = p5.x, gx2 = p8.x;
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.62)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(gx1, pad.t); ctx.lineTo(gx1, pad.t + plotH); ctx.stroke();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.62)';
    ctx.beginPath(); ctx.moveTo(gx2, pad.t); ctx.lineTo(gx2, pad.t + plotH); ctx.stroke();

    const midX = (gx1 + gx2) / 2;
    const bw = 224, bh = 26;
    const bx = Math.max(pad.l + 6, Math.min(W - pad.r - bw - 6, midX - bw / 2));
    const by = 16;
    roundRectPath(ctx, bx, by, bw, bh, 13);
    ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.75)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#ffe4e6';
    ctx.font = '700 12px "Fira Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('⚡ AI 提前 3 天黄金预警盲区带', bx + bw / 2, by + 17);
    ctx.textAlign = 'left';
  }

  // 3. 选中天光柱
  const selHit = archHitPoints.find(p => p.row.day === selectedArchDay);
  if (selHit) {
    const beam = ctx.createLinearGradient(0, pad.t, 0, pad.t + plotH);
    beam.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
    beam.addColorStop(1, 'rgba(56, 189, 248, 0.01)');
    ctx.fillStyle = beam;
    ctx.fillRect(selHit.x - 16, pad.t, 32, plotH);
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(selHit.x, pad.t); ctx.lineTo(selHit.x, pad.t + plotH); ctx.stroke();
    ctx.restore();
  }

  // 4. 频谱律动竖条底幕（沿着 AI 曲线底部排列精密声学柱，彻底告别普通折线图！）
  const aiPts = archHitPoints.map(p => ({ x: p.x, y: yOf(p.row.detected) }));
  if (archSeriesVisible.detected && aiPts.length >= 2) {
    const barCount = Math.min(72, Math.max(28, Math.floor(plotW / 12)));
    for (let b = 0; b <= barCount; b++) {
      const u = b / barCount;
      const pt = sampleCurvePoint(aiPts, u);
      const barH = Math.max(2, (pad.t + plotH) - pt.y);
      const ratio = 1 - (pt.y - pad.t) / plotH; // 越高越偏警示色
      const colTop = ratio > 0.62 ? 'rgba(244, 63, 94, 0.45)' : ratio > 0.42 ? 'rgba(245, 158, 11, 0.36)' : 'rgba(56, 189, 248, 0.36)';
      const bgBar = ctx.createLinearGradient(0, pt.y, 0, pad.t + plotH);
      bgBar.addColorStop(0, colTop);
      bgBar.addColorStop(1, 'rgba(14, 165, 233, 0.02)');
      ctx.fillStyle = bgBar;
      ctx.fillRect(pt.x - 2, pt.y + 3, 4, barH - 3);
    }
  }

  // 5. 人工判断（Human）-> 生态翠绿精致阶梯虚线
  if (archSeriesVisible.human) {
    ctx.save();
    ctx.strokeStyle = '#34d399';
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    archHitPoints.forEach((p, i) => {
      const y = yOf(p.row.human);
      if (i === 0) ctx.moveTo(p.x, y);
      else {
        const prevY = yOf(archHitPoints[i - 1].row.human);
        ctx.lineTo(p.x, prevY);
        ctx.lineTo(p.x, y);
      }
    });
    ctx.stroke();
    ctx.restore();
  }

  // 6. 真实咳嗽（Actual）-> 暖琥珀精密曲线
  if (archSeriesVisible.actual) {
    const pts = archHitPoints.map(p => ({ x: p.x, y: yOf(p.row.actual) }));
    ctx.save();
    ctx.shadowColor = 'rgba(245, 158, 11, 0.45)';
    ctx.shadowBlur = 7;
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.5;
    drawSmoothPath(ctx, pts);
    ctx.stroke();
    ctx.restore();
  }

  // 7. AI 系统检出（Detected）-> 随风险高度变色（天青 → 翠绿 → 琥珀红）+ 实时流动能量光束！
  if (archSeriesVisible.detected) {
    const sevGrad = ctx.createLinearGradient(0, pad.t + plotH, 0, pad.t);
    sevGrad.addColorStop(0, '#38bdf8');
    sevGrad.addColorStop(0.45, '#2dd4bf');
    sevGrad.addColorStop(0.75, '#fbbf24');
    sevGrad.addColorStop(1, '#fb7185');

    ctx.save();
    ctx.shadowColor = 'rgba(56, 189, 248, 0.65)';
    ctx.shadowBlur = 12;
    ctx.strokeStyle = sevGrad;
    ctx.lineWidth = 3.6;
    drawSmoothPath(ctx, aiPts);
    ctx.stroke();
    ctx.restore();

    // 实时沿曲线奔跑的高能光束彗星
    if (aiPts.length >= 2) {
      const headU = (nowSec * 0.24) % 1;
      for (let tStep = 14; tStep >= 0; tStep--) {
        const su = headU - tStep * 0.008;
        if (su < 0) continue;
        const sp = sampleCurvePoint(aiPts, su);
        const alpha = (1 - tStep / 15) * 0.92;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, tStep === 0 ? 5.2 : 3.2 * (1 - tStep / 18), 0, Math.PI * 2);
        ctx.fillStyle = tStep === 0 ? '#ffffff' : `rgba(125, 211, 252, ${alpha})`;
        if (tStep === 0) {
          ctx.shadowColor = '#38bdf8';
          ctx.shadowBlur = 16;
        } else {
          ctx.shadowBlur = 0;
        }
        ctx.fill();
      }
      ctx.shadowBlur = 0;
    }
  }

  // 8. 精致数据节点圆点 + Day 5 脉冲雷达环 + 智能防重叠数值胶囊
  const dotSeries = [
    { key: 'human', color: '#34d399', r: 4.0 },
    { key: 'actual', color: '#f59e0b', r: 4.5 },
    { key: 'detected', color: '#38bdf8', r: 5.2 }
  ];
  dotSeries.forEach(s => {
    if (!archSeriesVisible[s.key]) return;
    archHitPoints.forEach(p => {
      const y = yOf(p.row[s.key]);
      const isSel = p.row.day === selectedArchDay;

      // Day 5 AI 预警脉冲雷达波环
      if (s.key === 'detected' && p.row.day === 5) {
        const pulse = (nowSec * 0.9) % 1;
        ctx.beginPath();
        ctx.arc(p.x, y, 8 + pulse * 22, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(244, 63, 94, ${(1 - pulse) * 0.85})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (isSel) {
        ctx.beginPath();
        ctx.arc(p.x, y, 13, 0, Math.PI * 2);
        ctx.fillStyle = s.color + '2e';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(p.x, y, isSel ? 7.2 : s.r, 0, Math.PI * 2);
      ctx.fillStyle = (s.key === 'detected' && p.row.day === 5) ? '#fb7185' : s.color;
      ctx.fill();
      ctx.strokeStyle = '#071426';
      ctx.lineWidth = 2;
      ctx.stroke();

      if (s.key === 'detected' && (isSel || rows.length <= 10 || p.row.milestone)) {
        const txt = String(p.row.detected);
        const bw = isSel ? 44 : 38, bh = isSel ? 21 : 19;
        const actualY = yOf(p.row.actual);
        const placeBelow = (actualY < y && (y - actualY) < 34) || p.row.day === 5;
        const bx = Math.max(pad.l, Math.min(W - pad.r - bw, p.x - bw / 2));
        const by = placeBelow ? (y + 13) : (y - bh - 12);

        ctx.fillStyle = isSel ? '#38bdf8' : 'rgba(7, 19, 36, 0.90)';
        ctx.strokeStyle = isSel ? '#bae6fd' : 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 1;
        roundRectPath(ctx, bx, by, bw, bh, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isSel ? '#041220' : '#e0f2fe';
        ctx.font = '700 11.5px "Fira Code", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(txt, bx + bw / 2, by + bh - 5.5);
        ctx.textAlign = 'left';
      }
    });
  });

  // 9. 里程碑标注（Day 5 & Day 8）
  if (p5) {
    const py = yOf(p5.row.detected);
    const lw = 132, lh = 24;
    const lx = Math.max(pad.l + 4, Math.min(W - lw - 14, p5.x - lw / 2));
    const ly = Math.max(18, py - 46);
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.78)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(p5.x, ly + lh); ctx.lineTo(p5.x, py - 8); ctx.stroke();

    ctx.save();
    ctx.shadowColor = 'rgba(244, 63, 94, 0.52)';
    ctx.shadowBlur = 12;
    roundRectPath(ctx, lx, ly, lw, lh, 12);
    ctx.fillStyle = '#e11d48';
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 11.5px "Fira Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('★ Day 5 AI 提前预警', lx + lw / 2, ly + 16);
    ctx.textAlign = 'left';
  }
  if (p8) {
    const py = yOf(p8.row.human);
    const lw = 136, lh = 24;
    const lx = Math.max(pad.l + 4, Math.min(W - lw - 14, p8.x - lw / 2));
    const ly = Math.min(pad.t + plotH - lh - 6, py + 20);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.78)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(p8.x, py + 7); ctx.lineTo(p8.x, ly); ctx.stroke();

    roundRectPath(ctx, lx, ly, lw, lh, 12);
    ctx.fillStyle = '#d97706';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 11.5px "Fira Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('▲ Day 8 人工滞后察觉', lx + lw / 2, ly + 16);
    ctx.textAlign = 'left';
  }

  // 10. X 轴等宽日期刻度
  archHitPoints.forEach(p => {
    const isSel = p.row.day === selectedArchDay;
    ctx.fillStyle = isSel ? '#38bdf8' : '#8fb3d9';
    ctx.font = isSel ? '700 13px "Fira Code", Consolas, monospace' : '500 12px "Fira Code", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`Day ${p.row.day}`, p.x, H - 16);
  });
  ctx.textAlign = 'left';
}

function renderArchInspector() {
  const row = COHORT_DAYS[selectedArchDay - 1];
  if (!row) return;
  const errPct = ((Math.abs(row.detected - row.actual) / row.actual) * 100).toFixed(1);
  const badgeCls = row.milestone === 'star' ? 'star' : row.milestone === 'tri' ? 'tri' : '';
  const badgeTxt = row.milestone === 'star' ? '★ AI 提前 3 天预警' : row.milestone === 'tri' ? '▲ 人工滞后察觉' : `系统误差仅 ${errPct}%`;

  document.getElementById('archInspector').innerHTML = `
    <div class="insp-head">
      <strong>📍 第 ${row.day} 天（Day ${row.day}）实时点选详情</strong>
      <span class="insp-badge ${badgeCls}">${badgeTxt}</span>
    </div>
    <div class="insp-nums">
      <div class="insp-box"><span>系统检出 (Detected)</span><b style="color:#1f77b4">${row.detected}</b></div>
      <div class="insp-box"><span>真实咳嗽 (Actual)</span><b style="color:#ff7f0e">${row.actual}</b></div>
      <div class="insp-box"><span>人工判断 (Human)</span><b style="color:#2ca02c">${row.human}</b></div>
    </div>
    <div class="insp-note">${row.note}</div>
  `;

  document.querySelectorAll('#archDayChips .day-chip').forEach(b => {
    b.classList.toggle('active', Number(b.dataset.day) === selectedArchDay);
  });
  document.querySelectorAll('#archTableBody tr').forEach(tr => {
    tr.classList.toggle('active-row', Number(tr.dataset.day) === selectedArchDay);
  });
}

function selectArchiveDay(dayNum) {
  selectedArchDay = Number(dayNum);
  drawArchiveChart();
  renderArchInspector();
}

function renderArchiveTab(key) {
  currentArchKey = key;
  const phase = archivePhases[key];
  if (!phase.days.includes(selectedArchDay)) selectedArchDay = phase.defaultDay;

  document.querySelectorAll('#archiveTabs .d-tab').forEach(b => b.classList.toggle('active', b.dataset.arch === key));
  document.getElementById('archChartTitle').textContent = phase.title;
  document.getElementById('archCaption').textContent = phase.caption;
  document.getElementById('archKpis').innerHTML = phase.kpis.map(k =>
    `<span class="arch-kpi-chip ${k.cls}"><span>${k.lbl}</span><b>${k.val}</b></span>`
  ).join('');

  // 快捷日期点选条
  document.getElementById('archDayChips').innerHTML = phase.days.map(d => {
    const r = COHORT_DAYS[d - 1];
    const markCls = r.milestone === 'star' ? 'mark-star' : r.milestone === 'tri' ? 'mark-tri' : '';
    const suffix = r.milestone === 'star' ? ' ★' : r.milestone === 'tri' ? ' ▲' : '';
    return `<button class="day-chip ${markCls} ${d === selectedArchDay ? 'active' : ''}" data-day="${d}">D${d}${suffix}</button>`;
  }).join('');
  document.querySelectorAll('#archDayChips .day-chip').forEach(b => {
    b.addEventListener('click', () => selectArchiveDay(b.dataset.day));
  });

  // 可点击表格
  document.getElementById('archTableBody').innerHTML = phase.days.map(d => {
    const r = COHORT_DAYS[d - 1];
    const err = ((Math.abs(r.detected - r.actual) / r.actual) * 100).toFixed(1);
    const tag = r.milestone === 'star' ? ' ★' : r.milestone === 'tri' ? ' ▲' : '';
    return `<tr data-day="${d}" class="${d === selectedArchDay ? 'active-row' : ''}">
      <td><strong>Day ${d}${tag}</strong></td>
      <td style="color:#1f77b4;font-weight:700">${r.detected}</td>
      <td style="color:#d97706;font-weight:700">${r.actual}</td>
      <td style="color:#15803d;font-weight:700">${r.human}</td>
      <td>${err}%</td>
    </tr>`;
  }).join('');
  document.querySelectorAll('#archTableBody tr').forEach(tr => {
    tr.addEventListener('click', () => selectArchiveDay(tr.dataset.day));
  });

  const canvas = document.getElementById('archDemoCanvas');
  const img = document.getElementById('archCustomImg');
  if (phase.customImg) {
    canvas.classList.add('hidden');
    img.src = phase.customImg;
    img.classList.remove('hidden');
  } else {
    img.classList.add('hidden');
    canvas.classList.remove('hidden');
    drawArchiveChart();
  }
  renderArchInspector();
}


  document.querySelectorAll('#archiveTabs .d-tab').forEach(b => b.addEventListener('click', () => renderArchiveTab(b.dataset.arch)));
  document.querySelectorAll('#archLegendBar .leg-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      const s = btn.dataset.series;
      archSeriesVisible[s] = !archSeriesVisible[s];
      btn.classList.toggle('active', archSeriesVisible[s]);
      drawArchiveChart();
    });
  });
  const archCv = document.getElementById('archDemoCanvas');
  if (archCv) {
    archCv.addEventListener('click', e => {
      if (!archHitPoints.length) return;
      const rect = e.target.getBoundingClientRect();
      const logicalW = e.target._logicalW || rect.width || 1280;
      const cx = ((e.clientX - rect.left) / rect.width) * logicalW;
      let nearest = archHitPoints[0], minDist = Infinity;
      archHitPoints.forEach(p => {
        const d = Math.abs(p.x - cx);
        if (d < minDist) { minDist = d; nearest = p; }
      });
      selectArchiveDay(nearest.row.day);
    });
  }
  if (document.getElementById('archDemoCanvas')) {
    renderArchiveTab('d7');
    if (typeof startArchiveLoop === 'function') startArchiveLoop();
    window.addEventListener('resize', () => drawArchiveChart());
  }
})();
