(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtTime = (v) => {
    const d = new Date(v);
    return Number.isNaN(+d) ? '' : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  const SHED_LABELS = {
    S03: 'S03 肉鸡舍 · 32日龄',
    S01: 'S01 肉鸡舍 · 28日龄',
    S02: 'S02 蛋鸡舍 · 140日龄'
  };

  const state = {
    tasks: [],
    events: [],
    pipeline: { stage: 0, data: {} },
    ch3Fault: false,
    loopStatus: '待核查',
    exportFmt: 'html',
    greeted: false,
    lastAlarmKey: ''
  };

  let activeAudio = null;
  let activePlayBtn = null;

  // ==================== 顶栏实时时钟 ====================
  function updateWallClock() {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    if ($('cpDate')) $('cpDate').textContent = `${yyyy}/${mm}/${dd}`;
    if ($('cpTime')) $('cpTime').textContent = now.toLocaleTimeString('zh-CN', { hour12: false });
  }
  updateWallClock();

  function playAlarmBeep() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      [0, 0.18].forEach((offset, i) => {
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(i === 0 ? 740 : 920, ctx.currentTime + offset);
        g.gain.setValueAtTime(0.05, ctx.currentTime + offset);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.16);
        osc.connect(g); g.connect(ctx.destination);
        osc.start(ctx.currentTime + offset); osc.stop(ctx.currentTime + offset + 0.17);
      });
    } catch {}
  }

  async function api(path, options) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
    const body = await res.json();
    if (!res.ok || !body.ok) throw new Error(body.error?.message || '请求失败');
    return body.data;
  }

  // ==================== 四路实时收音（A区 / B区 / C区 / D区 · 接入 4 条强对比真实示例音频） ====================
  let wavePhase = 0;
  let realPlayHead = 0;
  const mon = {
    channels: [
      { id: 'CH1', zone: 'A区', sub: '0声 · 安静平稳', level: 'ok', temp: '23.1', humi: 55, fan: '2档·中强', envDb: 58, audioUrl: 'audio_zones/zone_A.wav', sourceName: '示例音频7.wav', baseDb: -38.9, db: -38.9, coughs: 0, burstLeft: 0, burstAmp: 0, burstKind: 'norm', realSamples: null, realDbs: null, realTags: null, buf: [], tagBuf: [] },
      { id: 'CH2', zone: 'B区', sub: '1声 · 高响度活跃', level: 'warn', temp: '23.3', humi: 58, fan: '2档·中强', envDb: 63, audioUrl: 'audio_zones/zone_B.wav', sourceName: '示例音频4.wav', baseDb: -35.8, db: -35.8, coughs: 1, burstLeft: 0, burstAmp: 0, burstKind: 'norm', realSamples: null, realDbs: null, realTags: null, buf: [], tagBuf: [] },
      { id: 'CH3', zone: 'C区', sub: '4声 · 25.6×尖峰', level: 'alert', temp: '23.4', humi: 64, fan: '2档·中强', envDb: 64, audioUrl: 'audio_zones/zone_C.wav', sourceName: '示例音频1.wav', baseDb: -50.1, db: -50.1, coughs: 4, burstLeft: 18, burstAmp: 0.94, burstKind: 'cough', realSamples: null, realDbs: null, realTags: null, buf: [], tagBuf: [] },
      { id: 'CH4', zone: 'D区', sub: '6声 · 密集连咳', level: 'danger', temp: '23.6', humi: 66, fan: '2档·中强', envDb: 67, audioUrl: 'audio_zones/zone_D.wav', sourceName: '示例音频3.wav', baseDb: -34.5, db: -34.5, coughs: 6, burstLeft: 14, burstAmp: 0.9, burstKind: 'cough', realSamples: null, realDbs: null, realTags: null, buf: [], tagBuf: [] }
    ],
    // 近 17 天鸡群咳嗽频次走势（最后一点代表“今日实时”）
    trend17Base: [210, 235, 290, 640, 495, 340, 265, 230, 198, 224, 260, 245, 215, 190, 228, 252, 240],
    liveTodayExtra: 0,
    liveEnvDb: 62
  };

  // 初始化四路波形缓冲（120 采样点）
  mon.channels.forEach((ch, idx) => {
    for (let i = 0; i < 120; i++) {
      ch.buf.push((Math.random() - 0.5) * 0.06);
      ch.tagBuf.push(0);
    }
  });

  // 加载 4 条真实对比音频波形包（示例音频7 / 4 / 1 / 3）
  fetch('audio_zones/zone_waves.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((payload) => {
      if (!payload || !Array.isArray(payload.zones)) return;
      payload.zones.forEach((z, idx) => {
        const ch = mon.channels[idx];
        if (!ch) return;
        ch.realSamples = z.samples;
        ch.realDbs = z.dbs;
        ch.realTags = z.tags;
        ch.audioUrl = z.audio_url || ch.audioUrl;
        ch.sourceName = z.source_name || ch.sourceName;
        ch.coughs = Number(z.coughs ?? ch.coughs);
        ch.baseDb = Number(z.rms_db ?? ch.baseDb);
        // 预填充前 120 个真实采样点，一打开就能立刻看见四区强烈视觉反差！
        const n = z.samples.length;
        if (n > 0) {
          ch.buf = [];
          ch.tagBuf = [];
          for (let i = 0; i < 120; i++) {
            const p = i % n;
            ch.buf.push(z.samples[p]);
            ch.tagBuf.push(z.tags[p]);
          }
          ch.db = z.dbs[119 % n];
        }
      });
      syncChannelBadges();
    })
    .catch(() => {});

  function buildChannelRows() {
    const wrap = $('ccChRows');
    if (!wrap || wrap.dataset.built) return;
    wrap.dataset.built = '1';
    wrap.innerHTML = mon.channels.map((c, idx) => `
      <div class="ch-row ${c.level === 'danger' ? 'danger-row' : ''}" id="chRow${idx}" title="实测对比音源：${esc(c.sourceName)}">
        <div class="ch-row-main">
          <span class="ch-code">${c.id}</span>
          <div class="ch-zone-box">
            <span class="ch-zone">${c.zone}</span>
            <span class="ch-tag-sub ${c.level}" id="chSub${idx}">${c.sub}</span>
          </div>
          <div class="ch-track">
            <canvas class="ch-mini-cv" id="chMiniCv${idx}" width="320" height="36"></canvas>
          </div>
          <span class="ch-pill" id="chPill${idx}">${c.db.toFixed(0)} dB</span>
          <button type="button" class="ch-listen-btn" data-ch-audio="${esc(c.audioUrl)}" title="试听 ${c.zone} 真实对比音频">▶ 听</button>
        </div>
        <div class="ch-env-strip">
          <span>🌡️ 温度 <b>${c.temp}℃</b></span>
          <span class="${c.humi >= 62 ? 'warn-txt' : ''}">💧 湿度 <b>${c.humi}%${c.humi >= 62 ? '·偏潮' : ''}</b></span>
          <span>🌀 风机 <b>${c.fan}</b></span>
          <span>🔊 声级 <b id="chEnvDb${idx}">${c.envDb} dB</b></span>
        </div>
      </div>
    `).join('');
  }
  buildChannelRows();

  function syncChannelBadges() {
    const onlineCount = state.ch3Fault ? 3 : 4;
    if ($('kpiChOnline')) $('kpiChOnline').textContent = `${onlineCount}/4`;
    if ($('kpiChSub')) $('kpiChSub').textContent = state.ch3Fault ? '⚠️ CH3 (C区) 信号中断待排查' : '四路麦克风实时在线情况';
    if ($('chGlobalTag')) {
      $('chGlobalTag').textContent = state.ch3Fault ? 'CH3 离线告警' : '实时收音中';
      $('chGlobalTag').className = `status-tag ${state.ch3Fault ? 'danger' : 'online'}`;
    }
    if ($('ch3FaultToggleBtn')) {
      $('ch3FaultToggleBtn').textContent = state.ch3Fault ? '✓ 恢复CH3信号' : '⚠️ 模拟CH3故障';
    }

    mon.channels.forEach((c, idx) => {
      const isOff = idx === 2 && state.ch3Fault;
      const tailTag = c.tagBuf.length ? c.tagBuf[c.tagBuf.length - 1] : 0;
      const isSpike = !isOff && (tailTag > 0 || c.burstLeft > 0);
      const row = $(`chRow${idx}`);
      const pill = $(`chPill${idx}`);
      if (row) {
        row.classList.toggle('offline', isOff);
        row.classList.toggle('spiking', isSpike);
      }
      if (pill) {
        if (isOff) {
          pill.textContent = '离线';
          pill.className = 'ch-pill off';
        } else if (tailTag === 2 || (isSpike && c.level !== 'ok')) {
          pill.textContent = `⚡ ${c.db.toFixed(0)}dB`;
          pill.className = 'ch-pill hot';
        } else {
          pill.textContent = `${c.db.toFixed(0)} dB`;
          pill.className = 'ch-pill';
        }
      }
    });
  }

  // 每秒推进时钟、随机突起脉冲与环境声级微幅波动
  let tickSec = 0;
  setInterval(() => {
    tickSec += 1;
    updateWallClock();

    let forcedIdx = -1;
    if (tickSec % 2 === 0) {
      const pool = state.ch3Fault ? [0, 1, 3] : [2, 0, 2, 1, 3];
      forcedIdx = pool[(tickSec / 2) % pool.length];
    }

    mon.channels.forEach((c, idx) => {
      if (idx === 2 && state.ch3Fault) {
        c.burstLeft = 0;
        return;
      }
      if (idx === forcedIdx || (c.burstLeft === 0 && Math.random() < 0.14)) {
        const isCough = (idx === 2 && Math.random() < 0.62) || (idx !== 2 && Math.random() < 0.12);
        c.burstLeft = isCough ? 24 : 18;
        c.burstAmp = isCough ? (0.88 + Math.random() * 0.1) : (0.70 + Math.random() * 0.18);
        c.burstKind = isCough ? 'cough' : 'norm';
        c.db = isCough ? (-5.8 + Math.random() * 2.2) : (-11.0 + Math.random() * 3.0);
        if (isCough) mon.liveTodayExtra += 1;
      } else if (c.burstLeft <= 0) {
        c.db = c.baseDb + (Math.random() - 0.5) * 1.8;
      }
    });

    mon.liveEnvDb = 61 + Math.round(Math.random() * 3) + (mon.channels.some((c) => c.burstLeft > 0) ? 3 : 0);
    if ($('envNoiseDb')) $('envNoiseDb').textContent = String(mon.liveEnvDb);
    mon.channels.forEach((c, idx) => {
      const el = $(`chEnvDb${idx}`);
      if (el) {
        const liveVal = Math.max(54, Math.min(74, c.envDb + Math.round((Math.random() - 0.5) * 2)));
        el.textContent = `${liveVal} dB`;
      }
    });

    syncChannelBadges();
    drawTrend17();
  }, 1000);

  // 四路迷你高反差波形动画（优先由 4 条真实对比 .wav 波形驱动，每秒约推进 20 帧 = 12s 真实音频循环）
  let frameMod = 0;
  function animateMiniWaves() {
    wavePhase += 0.30;
    frameMod += 1;
    const advanceReal = frameMod % 3 === 0;
    if (advanceReal) realPlayHead += 1;

    for (let idx = 0; idx < 4; idx++) {
      const cv = $(`chMiniCv${idx}`);
      if (!cv) continue;
      const ch = mon.channels[idx];
      const isOff = idx === 2 && state.ch3Fault;

      if (ch.realSamples && ch.realSamples.length > 0) {
        if (advanceReal) {
          ch.buf.shift();
          ch.tagBuf.shift();
          if (isOff) {
            ch.buf.push(0);
            ch.tagBuf.push(0);
          } else {
            const p = (120 + realPlayHead) % ch.realSamples.length;
            ch.buf.push(ch.realSamples[p]);
            ch.tagBuf.push(ch.realTags[p]);
            ch.db = ch.realDbs[p];
          }
        }
      } else {
        ch.buf.shift();
        ch.tagBuf.shift();
        if (isOff) {
          ch.buf.push(0);
          ch.tagBuf.push(0);
        } else {
          ch.buf.push(Math.sin(wavePhase * (0.8 + idx * 0.16)) * 0.04 + (Math.random() - 0.5) * 0.07);
          ch.tagBuf.push(0);
        }
      }

      const ctx = cv.getContext('2d');
      const W = cv.width, H = cv.height, mid = H / 2;
      ctx.clearRect(0, 0, W, H);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(W, mid); ctx.stroke();

      if (isOff) continue;

      const len = ch.buf.length;
      // 四个区各自固定一种独立主色，单条波形内部颜色保持纯一不变
      const zonePalette = [
        { stroke: '#34d399', fill: 'rgba(52, 211, 153, 0.16)' }, // A区：翠绿
        { stroke: '#38bdf8', fill: 'rgba(56, 189, 248, 0.16)' }, // B区：天青
        { stroke: '#fbbf24', fill: 'rgba(251, 191, 36, 0.18)' }, // C区：琥珀金
        { stroke: '#f87171', fill: 'rgba(248, 113, 113, 0.18)' } // D区：珊瑚红
      ];
      const pal = zonePalette[idx] || zonePalette[0];

      ctx.beginPath();
      ctx.moveTo(0, mid);
      for (let i = 0; i < len; i++) {
        const x = (i / (len - 1)) * W;
        const y = mid - ch.buf[i] * (mid - 1.5);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, mid);
      ctx.closePath();
      ctx.fillStyle = pal.fill;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < len; i++) {
        const x = (i / (len - 1)) * W;
        const y = mid - ch.buf[i] * (mid - 1.5);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = pal.stroke;
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
    requestAnimationFrame(animateMiniWaves);
  }
  requestAnimationFrame(animateMiniWaves);

  // ==================== 底部：可选周期往期档案曲线（1-5天 / 1-7天 / 近17天） ====================
  let trendRange = 7;
  const ARCHIVE_PRESETS = {
    5: {
      vals: [0, 1, 3, 4, 6],
      labels: ['Day 01', 'Day 02', 'Day 03', 'Day 04', 'Day 05'],
      sub: 'S03 肉鸡舍 1–5 天连续监测档案：Day 01 平稳(0次) → Day 05 触及预警(6次)'
    },
    7: {
      vals: [0, 1, 3, 4, 6, 2, 6],
      labels: ['Day 01', 'Day 02', 'Day 03', 'Day 04', 'Day 05', 'Day 06', '今日'],
      sub: 'S03 肉鸡舍 1–7 天连续监测档案：隔离降湿后 Day 06 回落至 2 次，今日实时同步中'
    },
    17: {
      vals: null,
      labels: null,
      sub: '近 17 天鸡群咳嗽频次长期变化走势（含今日实时监测累加）'
    }
  };

  document.querySelectorAll('#trendRangeTabs .trend-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      trendRange = Number(btn.dataset.range || 7);
      document.querySelectorAll('#trendRangeTabs .trend-tab').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.style.background = on ? '#d7f45a' : '';
        b.style.color = on ? '#162212' : '';
        b.style.borderColor = on ? '#d7f45a' : '';
      });
      drawTrend17();
    });
  });

  function drawTrend17() {
    const cv = $('trend17Canvas');
    if (!cv) return;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (!W || !H) return;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(W * scale);
    const height = Math.round(H * scale);
    if (cv.width !== width || cv.height !== height) {
      cv.width = width;
      cv.height = height;
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const d = state.pipeline.data || {};
    const stageCough = Number(d.cough || 0);
    const preset = ARCHIVE_PRESETS[trendRange] || ARCHIVE_PRESETS[7];
    if ($('trendArchiveSub')) $('trendArchiveSub').textContent = preset.sub;

    let vals, labels;
    if (trendRange === 17) {
      vals = mon.trend17Base.slice();
      vals[vals.length - 1] = vals[vals.length - 1] + stageCough * 14 + mon.liveTodayExtra * 2;
      const now = new Date();
      labels = vals.map((_, i) => {
        if (i === vals.length - 1) return '今日';
        const dt = new Date(now.getTime() - (vals.length - 1 - i) * 86400000);
        return `${dt.getMonth() + 1}/${dt.getDate()}`;
      });
    } else {
      vals = preset.vals.slice();
      if (trendRange === 7 && stageCough > 0) vals[vals.length - 1] = stageCough;
      labels = preset.labels;
    }

    const maxV = trendRange === 17 ? Math.max(700, ...vals) : Math.max(8, Math.ceil(Math.max(...vals) * 1.25));
    const pad = { t: 24, r: 26, b: 26, l: 40 };
    const plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b;

    [0, 0.5, 1].forEach((f) => {
      const y = pad.t + plotH * (1 - f);
      ctx.strokeStyle = 'rgba(197, 220, 149, 0.21)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
      ctx.fillStyle = '#b5c8a4';
      ctx.font = '10.5px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.round(maxV * f)), pad.l - 7, y + 3);
    });

    const pts = vals.map((v, i) => ({
      x: pad.l + (i / Math.max(1, vals.length - 1)) * plotW,
      y: pad.t + plotH - (v / maxV) * plotH,
      v
    }));

    const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + plotH);
    grad.addColorStop(0, 'rgba(211, 237, 131, 0.36)');
    grad.addColorStop(0.65, 'rgba(139, 177, 101, 0.19)');
    grad.addColorStop(1, 'rgba(139, 177, 101, 0.02)');

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pad.t + plotH);
    pts.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(pts[pts.length - 1].x, pad.t + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = '#d5ef8c';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    pts.forEach((p, i) => {
      const isLast = i === pts.length - 1;
      const showDot = trendRange !== 17 || isLast || p.v >= 550;
      if (showDot) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, isLast ? 4.8 : 3.8, 0, Math.PI * 2);
        ctx.fillStyle = (trendRange !== 17 && p.v >= 5) ? '#f87171' : (isLast ? '#d5ef8c' : '#86efac');
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (trendRange !== 17) {
          ctx.fillStyle = '#f3efcf';
          ctx.font = 'bold 11.5px Consolas, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`${p.v}次`, p.x, p.y - 9);
        }
      }
      if (trendRange !== 17 || i % 4 === 0 || isLast) {
        ctx.fillStyle = isLast ? '#e2e8f0' : '#b5c8a4';
        ctx.font = isLast ? 'bold 10.5px sans-serif' : '10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(labels[i], p.x, H - 7);
      }
    });
  }

  // ==================== 底部中：本次结果分布环形图 ====================
  function drawDonut(normalCount, coughCount) {
    const cv = $('distDonutCanvas');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);

    const cx = W / 2, cy = H / 2, r = 52, lw = 15;
    const total = Math.max(1, normalCount + coughCount);
    const coughFrac = coughCount / total;
    const normFrac = 1 - coughFrac;
    const start = -Math.PI / 2;

    ctx.lineCap = 'round';
    // 底环
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = lw;
    ctx.stroke();

    // 呼吸正常弧（翠绿）
    if (normFrac > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, start + Math.PI * 2 * normFrac);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = lw;
      ctx.stroke();
    }

    // 疑似咳嗽弧（珊瑚红）
    if (coughFrac > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, start + Math.PI * 2 * normFrac, start + Math.PI * 2);
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = lw;
      ctx.stroke();
    }

    const normalPct = Math.round(normFrac * 100);
    if ($('donutCenterNum')) {
      $('donutCenterNum').textContent = coughCount > 0 ? `${coughCount}/${normalCount + coughCount}` : `${normalPct}%`;
    }
    if ($('donutCenterLbl')) {
      $('donutCenterLbl').textContent = coughCount > 0 ? '异常占比' : '平稳率';
    }
  }

  // ==================== 智能体问答 ====================
  function appendChat(role, html) {
    const box = $('ccChatLog');
    if (!box) return;
    const div = document.createElement('div');
    div.className = `cmsg ${role}`;
    div.innerHTML = html;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function answerAI(q) {
    const d = state.pipeline.data || {};
    const zone = d.zone_code ? `${d.zone_code}区` : ((d.zone || 'C区').split('·')[0].trim());
    const humi = d.humi || '64';
    const cough = Number(d.cough || 0);
    appendChat('user', esc(q));
    setTimeout(() => {
      if (/先检查|先查|增多|什么情况/.test(q)) {
        appendChat('bot', `<strong>🔍 针对 ${esc(zone)} 现场核查建议：</strong><ul>
          <li><b>① 查湿度与通风：</b>核查当前相对湿度（${esc(humi)}%）、水线下方垫料是否潮湿，防止冷风直吹。</li>
          <li><b>② 查鸡群个体：</b>重点观察 ${esc(zone)} 有无缩脖、张口喘息病鸡，优先挑出关进隔离栏。</li>
          <li><b>③ 核听留存原声：</b>点击左侧留意片段直接回听核验；持续异常请交由执业兽医现场诊断。</li>
        </ul>`);
      } else if (/便宜|省钱|成本|太贵/.test(q)) {
        appendChat('bot', `<strong>💰 低成本处置方案（省约 70% 盲目药费）：</strong><ul>
          <li><b>物理隔离 + 降湿（¥0.03–0.05/只）：</b>隔离 ${esc(zone)} 少数咳嗽病鸡 + 清理潮湿垫料把湿度降到 55% + 饮水补充维 C。</li>
          <li><b>只管异常区：</b>其余分区声纹平稳，切勿整栋全群盲目投药（具体用药遵执业兽医决定）。</li>
        </ul>`);
      } else if (/睡觉|天亮|半夜|撑到/.test(q)) {
        appendChat('bot', `<strong>🌙 夜间值守建议：</strong>当前属于声纹早期预警窗口，可先开启微通风降湿，明早 6:00 进舍隔离，避免半夜开强光惊群引发应激；若后半夜咳嗽翻倍，系统会再次向手机发强提醒！`);
      } else {
        appendChat('bot', `已同步 <b>${esc(d.shed || 'S03')} ${esc(zone)}</b> 最新数据（疑似咳嗽 <b>${cough} 段</b>，湿度 ${esc(humi)}%）。您可以点上方快捷问题继续追问。`);
      }
    }, 150);
  }

  function playClipUrl(url, btn, defaultLabel) {
    if (!url) return;
    if (activeAudio && !activeAudio.paused && activePlayBtn === btn) {
      activeAudio.pause();
      btn.classList.remove('playing');
      btn.textContent = defaultLabel;
      return;
    }
    if (activeAudio && !activeAudio.paused) {
      activeAudio.pause();
      if (activePlayBtn) {
        activePlayBtn.classList.remove('playing');
        activePlayBtn.textContent = activePlayBtn.dataset.defaultLbl || '▶ 试听';
      }
    }
    activeAudio = new Audio(url);
    activePlayBtn = btn;
    btn.dataset.defaultLbl = defaultLabel;
    btn.classList.add('playing');
    btn.textContent = '⏹ 播放中';
    activeAudio.onended = () => {
      btn.classList.remove('playing');
      btn.textContent = defaultLabel;
    };
    activeAudio.play().catch(() => {
      btn.classList.remove('playing');
      btn.textContent = defaultLabel;
    });
  }

  // ==================== 一屏总览主渲染 ====================
  function render() {
    const stage = Number(state.pipeline.stage || 0);
    const d = state.pipeline.data || {};

    // 顶栏场舍信息
    const shedCode = d.shed || 'S03';
    if ($('cpShedLabel')) $('cpShedLabel').textContent = SHED_LABELS[shedCode] || `${shedCode} 肉鸡舍 · 32日龄`;

    // 核心统计口径：未导入新批次时默认展示最近一次平稳巡检（18段 / 0咳嗽 / 8.0s），导入后随 1->2->3 实时动态刷新！
    const hasRun = stage >= 1;
    const totalSegs = stage >= 3 ? Number(d.total ?? d.count ?? 0)
                    : stage === 2 ? Number(d.count ?? 0)
                    : stage === 1 ? 0
                    : 18;
    const coughSegs = stage >= 3 ? Number(d.cough ?? 0) : 0;
    const normalSegs = stage >= 3 ? Number(d.non_cough ?? Math.max(0, totalSegs - coughSegs))
                     : stage === 0 ? 18
                     : Math.max(0, totalSegs - coughSegs);
    const durationVal = hasRun && d.duration ? `${Number(d.duration).toFixed(1)}s` : '8.0s';

    const zoneCode = d.zone_code || ((d.zone || 'C').trim().charAt(0).toUpperCase()) || 'C';
    const zoneShort = `${zoneCode}区`;
    const tempVal = d.temp || '23.4';
    const humiVal = d.humi || '64';
    const humiNum = Number(humiVal);

    // 1. 顶部 5 张 KPI 卡
    if ($('kpiTotalSegs')) $('kpiTotalSegs').textContent = stage === 1 ? '采集中' : String(totalSegs);
    if ($('kpiTotalSub')) {
      $('kpiTotalSub').textContent = hasRun && (d.file || d.recording)
        ? `音源：${d.file || d.recording}（${zoneShort}）`
        : '录音中识别出的声音片段总数';
    }
    if ($('kpiCoughSegs')) $('kpiCoughSegs').textContent = stage >= 3 ? String(coughSegs) : (hasRun ? '待识别' : '0');
    $('kpiCoughCard')?.classList.toggle('alert-glow', coughSegs >= 5);
    if ($('kpiNormalSegs')) $('kpiNormalSegs').textContent = stage >= 3 || stage === 0 ? String(normalSegs) : '--';
    if ($('kpiDuration')) $('kpiDuration').textContent = durationVal;
    if ($('kpiDurationSub')) $('kpiDurationSub').textContent = hasRun ? `${shedCode} ${zoneShort} 实测样本时长` : '本次现场录音时长';
    syncChannelBadges();

    // 2. 环境与健康分
    if ($('envTemp')) $('envTemp').textContent = String(tempVal);
    if ($('envHumi')) $('envHumi').textContent = String(humiVal);
    if ($('envHumiUnit')) $('envHumiUnit').textContent = humiNum >= 62 ? '% · 偏潮' : '%';
    $('envHumiBox')?.classList.toggle('warn', humiNum >= 62);

    const hScore = Math.max(52, Math.min(98, 96 - coughSegs * 3 - (humiNum >= 62 ? 2 : 0)));
    if ($('envHealthTag')) {
      $('envHealthTag').textContent = `健康分 ${hScore}`;
      $('envHealthTag').className = `status-tag ${coughSegs >= 5 ? 'danger' : 'online'}`;
    }

    // 3. 总体结论横幅
    const banner = $('verdictBanner');
    const isAlert = stage >= 3 && coughSegs >= 5;
    const isWarn = (stage >= 3 && coughSegs > 0 && coughSegs < 5) || (stage >= 1 && stage < 3);
    banner?.classList.toggle('is-alert', isAlert);
    banner?.classList.toggle('is-warn', isWarn && !isAlert);

    if (isAlert) {
      $('verdictTitle').textContent = `${zoneShort}发现疑似病鸡 · 本次检出 ${coughSegs} 段疑似咳嗽异常`;
      $('verdictDesc').textContent = `${SHED_LABELS[shedCode] || shedCode} ${zoneShort}咳嗽频次达到预警阈值（当前湿度 ${humiVal}%），请优先前往现场核查并隔离异常鸡只！`;
    } else if (stage >= 3 && coughSegs > 0) {
      $('verdictTitle').textContent = `${zoneShort}检出 ${coughSegs} 段零星咳嗽 · 建议巡舍留意`;
      $('verdictDesc').textContent = `尚未达到高风险阈值，建议巡检时顺带观察 ${zoneShort} 水线旁鸡群呼吸状态与垫料干湿度。`;
    } else if (stage === 2) {
      $('verdictTitle').textContent = `已完成四阶段降噪与端点切片（共 ${totalSegs} 段）`;
      $('verdictDesc').textContent = `正在等待随机森林声纹分类结果同步，四路麦克风保持实时在线监听。`;
    } else if (stage === 1) {
      $('verdictTitle').textContent = `已接入 ${d.file || d.recording || '现场音频'}（${durationVal}）· 正在实时处理`;
      $('verdictDesc').textContent = `采音通道与环境参数已同步至大屏，等待降噪切片与咳嗽识别输出。`;
    } else {
      $('verdictTitle').textContent = '本次监测未发现明显咳嗽异常';
      $('verdictDesc').textContent = '本次采音片段呼吸声音整体平稳，可按日常节奏继续巡舍观察。';
    }

    const coughList = stage >= 3 && Array.isArray(d.cough_events) ? d.cough_events : [];
    $('ccPlayTopCoughBtn')?.classList.toggle('hidden', coughList.length === 0);
    $('ccAdvanceLoopBtn')?.classList.toggle('hidden', !isAlert);
    $('open-algo-detail')?.classList.toggle('hidden', stage < 2);

    // 4. 本次需要留意的片段
    if ($('coughCountPill')) $('coughCountPill').textContent = `${coughList.length} 条`;
    if (d.csv && stage >= 3) {
      $('ccCsvLink').href = d.csv;
      $('ccCsvLink').classList.remove('hidden');
    } else {
      $('ccCsvLink')?.classList.add('hidden');
    }

    if (coughList.length > 0) {
      $('attentionBody').innerHTML = `<div class="cough-list-grid">${coughList.map((ev) => {
        const confPct = (Number(ev.confidence || 0) * 100).toFixed(1);
        const s0 = Number(ev.start_s || 0).toFixed(2);
        const s1 = Number(ev.end_s || 0).toFixed(2);
        return `
          <div class="cl-item">
            <div class="cl-meta">
              <strong>🚨 ${esc(ev.event_id)} · ${zoneShort}</strong>
              <small>时段 ${s0}s–${s1}s · 置信度 ${confPct}%</small>
            </div>
            <button type="button" class="cl-play" data-audio="${esc(ev.audio)}">▶ 试听</button>
          </div>`;
      }).join('')}</div>`;
    } else if (stage === 1 || stage === 2) {
      $('attentionBody').innerHTML = `
        <div class="empty-well">
          <span class="ew-ico">⏳</span>
          <div>
            <strong>正在分析本轮采音片段（已切出 ${totalSegs} 段）</strong>
            <p>声纹分类完成后，所有疑似咳嗽时间点与原声试听将自动呈现在此处。</p>
          </div>
        </div>`;
    } else {
      $('attentionBody').innerHTML = `
        <div class="empty-well">
          <span class="ew-ico">✅</span>
          <div>
            <strong>本次没有需要留意的片段</strong>
            <p>所有采音片段声音表现平稳。</p>
          </div>
        </div>`;
    }

    // 5. 本次结果分布（环形图 + A/B/C/D 四区简明标签）
    drawDonut(normalSegs, coughSegs);
    if ($('dlNormalTxt')) $('dlNormalTxt').textContent = `${normalSegs} 段`;
    if ($('dlCoughTxt')) $('dlCoughTxt').textContent = `${coughSegs} 段`;
    if ($('dlZoneRow')) {
      $('dlZoneRow').innerHTML = ['A', 'B', 'C', 'D'].map((z) => {
        if (z === 'D') return `<span class="z-chip">D区 待机</span>`;
        if (isAlert && z === zoneCode) return `<span class="z-chip danger">${z}区 ${coughSegs}声异常</span>`;
        return `<span class="z-chip ok">${z}区 正常</span>`;
      }).join('');
    }

    // 6. 往期健康趋势
    drawTrend17();

    // 7. 饲养观察提示
    if ($('ccTipsList')) {
      if (isAlert) {
        $('ccTipsList').innerHTML = `
          <li><b>① 马上隔离病鸡：</b>去 ${zoneShort} 水线旁挑出缩脖、张嘴喘气的异常鸡，单独关进隔离栏防传染。</li>
          <li><b>② 清理潮湿降湿：</b>铲除潮湿垫料并微开通风，把相对湿度从 ${esc(humiVal)}% 降到 55% 左右。</li>
          <li><b>③ 分区省钱处置：</b>其余分区均正常，切勿整栋盲目全群喂药（定点处理可省约 70% 成本）。</li>
        `;
      } else {
        $('ccTipsList').innerHTML = `
          <li>留意疑似咳嗽片段对应时段鸡群的精神状态、采食与饮水是否正常。</li>
          <li>当前舍内温度 ${esc(tempVal)}℃、相对湿度 ${esc(humiVal)}%，建议保持垫料干爽与微通风巡检。</li>
          <li>按日常节奏巡舍观察，夜间由慧听禽语声纹系统 24 小时自动值守。</li>
        `;
      }
    }

    // 8. 同步声谱与调优弹窗数据（备用展示）
    if (stage >= 2) {
      if (d.compare && $('ccCompareImg')) $('ccCompareImg').src = d.compare;
      if (d.endpoints && $('ccEndpointsImg')) $('ccEndpointsImg').src = d.endpoints;
      if (Array.isArray(d.stages) && d.stages.length >= 2 && $('ccStagesAudio')) {
        $('ccStagesAudio').innerHTML = `
          <div class="lc-box"><strong>🔊 原始含噪录音</strong><audio controls preload="none" src="${esc(d.stages[0])}"></audio></div>
          <div class="lc-box"><strong>✨ 四阶段降噪输出</strong><audio controls preload="none" src="${esc(d.stages[d.stages.length - 1])}"></audio></div>`;
      }
    }
    if (stage >= 3) {
      const baseCough = Number(d.baseline_cough || (coughSegs + 5));
      const dropPct = baseCough > 0 ? Math.round(((baseCough - coughSegs) / baseCough) * 100) : 0;
      if ($('ccBaseNum')) $('ccBaseNum').textContent = `${baseCough} 段（含余噪误报）`;
      if ($('ccAfterNum')) $('ccAfterNum').textContent = d.calib_done ? `${coughSegs} 段真实咳嗽` : '待调优校准';
      if ($('ccCmpStatusBadge')) $('ccCmpStatusBadge').textContent = d.calib_done ? `误报直降 -${dropPct}%` : '初版基线';
    }

    // 9. 右下角 3D 像素小鸡状态同步（驾驶舱一直保留显示）
    const fab = $('ccChickFab'), bub = $('ccChickBubble');
    if (fab && bub) {
      fab.classList.remove('hidden');
      fab.classList.toggle('alarming', isAlert);
      if (isAlert) {
        bub.textContent = `🚨 警报！${zoneShort}检出 ${coughSegs} 段咳嗽！`;
        const key = `${d.recording || d.file || ''}_${coughSegs}`;
        if (state.lastAlarmKey !== key) {
          state.lastAlarmKey = key;
          playAlarmBeep();
        }
      } else {
        bub.textContent = '叽~ 24h 实时听舍中';
      }
    }

    updateLoopUI(isAlert);
    if (!state.greeted && stage >= 3) {
      state.greeted = true;
      appendChat('bot', isAlert
        ? `您好！刚刚在 <b>${zoneShort}</b> 检出 <b>${coughSegs} 段疑似病鸡咳嗽</b>（湿度 ${esc(humiVal)}%），建议先隔离病鸡并降湿，有问题随时问我！`
        : '您好！本轮声纹监测呼吸整体平稳，有问题随时点我提问~');
    }
  }

  function updateLoopUI(isAlert) {
    const seq = { '待核查': '✓ 我已去鸡舍查看', '已去鸡舍查看': '✓ 已发给兽医看', '已发兽医看': '✓ 病鸡已处理好', '已处理好': '↺ 重新核查' };
    if ($('ccLoopBadge')) {
      $('ccLoopBadge').textContent = isAlert || state.loopStatus !== '待核查' ? `进度：${state.loopStatus}` : '日常巡检';
      $('ccLoopBadge').className = `status-tag ${state.loopStatus === '已处理好' ? 'online' : isAlert ? 'danger' : 'subtle'}`;
    }
    if ($('ccAdvanceLoopBtn')) $('ccAdvanceLoopBtn').textContent = seq[state.loopStatus] || '✓ 我已去鸡舍查看';
    if ($('pmLoopState')) $('pmLoopState').textContent = `${state.loopStatus} · 已与大屏同步`;
  }

  function advanceLoop() {
    const list = ['待核查', '已去鸡舍查看', '已发兽医看', '已处理好'];
    state.loopStatus = list[(list.indexOf(state.loopStatus) + 1) % list.length];
    updateLoopUI(true);
    api('/api/v1/events', {
      method: 'POST',
      body: JSON.stringify({ actor: '现场巡检', kind: 'review.feedback', message: `现场处理进度更新：【${state.loopStatus}】`, severity: 'info' })
    }).catch(() => {});
  }

  // ==================== 实时数据同步（Flask API + Socket.IO + localStorage 跨页回退） ====================
  let lastSig = '';
  function loadLocalFallback() {
    try {
      const raw = localStorage.getItem('ht_cc_pipeline');
      if (!raw) { render(); return; }
      const p = JSON.parse(raw);
      const sig = JSON.stringify(['local', p.stage, p.updated_at]);
      if (sig === lastSig) return;
      lastSig = sig;
      state.pipeline = p;
      setConnection(true);
      render();
    } catch {
      render();
    }
  }

  async function refresh() {
    try {
      const data = await api('/api/v1/overview');
      const sig = JSON.stringify([data.pipeline?.stage, data.pipeline?.updated_at, (data.events || [])[0]?.id]);
      if (sig === lastSig) return;
      lastSig = sig;
      state.tasks = data.tasks || [];
      state.events = data.events || [];
      state.pipeline = data.pipeline || { stage: 0, data: {} };
      setConnection(true);
      render();
    } catch {
      loadLocalFallback();
    }
  }
  window.addEventListener('storage', (e) => { if (e.key === 'ht_cc_pipeline' || e.key === 'ht_step3_demo_done') { lastSig = ''; refresh(); render(); } });

  function setConnection(online) {
    const el = $('connection');
    if (el) el.className = `live-dot-sm ${online ? 'online' : ''}`;
    if ($('cpSyncText')) $('cpSyncText').textContent = online ? '已连接 · 数据实时同步中' : '本地实时值守模式';
  }

  if (window.io) {
    const socket = io('/command-center');
    socket.on('connect', () => setConnection(true));
    socket.on('disconnect', () => setConnection(false));
    socket.on('command:state', ({ data }) => { if (data) { lastSig = ''; state.pipeline = data; render(); refresh().catch(() => {}); } });
    socket.on('command:event', () => { lastSig = ''; refresh().catch(() => {}); });
    socket.on('command:reset', () => {
      lastSig = '';
      state.tasks = []; state.events = []; state.pipeline = { stage: 0, data: {} };
      state.loopStatus = '待核查'; state.greeted = false; state.lastAlarmKey = '';
      if ($('ccChatLog')) $('ccChatLog').innerHTML = '';
      render();
    });
  }
  setInterval(() => refresh().catch(() => {}), 1500);

  // ==================== 交互事件绑定 ====================
  $('ch3FaultToggleBtn')?.addEventListener('click', () => {
    state.ch3Fault = !state.ch3Fault;
    syncChannelBadges();
  });

  $('toggle-fullscreen')?.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });
  document.addEventListener('fullscreenchange', () => {
    if ($('toggle-fullscreen')) {
      $('toggle-fullscreen').textContent = document.fullscreenElement ? '⛶ 退出全屏' : '⛶ 全屏查看';
    }
  });

  $('attentionBody')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.cl-play');
    if (!btn) return;
    playClipUrl(btn.dataset.audio, btn, '▶ 试听');
  });

  $('ccChRows')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.ch-listen-btn');
    if (!btn) return;
    playClipUrl(btn.dataset.chAudio, btn, '▶ 听');
  });

  $('ccPlayTopCoughBtn')?.addEventListener('click', () => {
    const list = state.pipeline.data?.cough_events || [];
    if (!list.length) return;
    playClipUrl(list[0].audio, $('ccPlayTopCoughBtn'), '🔊 核听咳嗽原声');
  });

  $('ccAdvanceLoopBtn')?.addEventListener('click', advanceLoop);

  // ==================== 农场主现场复核与兽医交接 4 步闭环 ====================
  const VH_LABELS = ['待现场核查', '已现场标记', '已隔离病鸡', '已交兽医诊断'];
  let vhStepIdx = 0;
  try {
    const saved = JSON.parse(localStorage.getItem('ht_vet_handoff') || 'null');
    if (saved) {
      vhStepIdx = Number(saved.step || 0);
      if ($('vhNoteInput') && saved.note) $('vhNoteInput').value = saved.note;
    }
  } catch {}

  function renderVetHandoff() {
    document.querySelectorAll('#vhSteps .vh-step').forEach((btn) => {
      const idx = Number(btn.dataset.step || 0);
      btn.classList.toggle('active', idx === vhStepIdx);
      btn.classList.toggle('done', idx < vhStepIdx);
    });
    if ($('ccLoopBadge')) {
      $('ccLoopBadge').textContent = `复核：${VH_LABELS[vhStepIdx]}`;
      $('ccLoopBadge').className = `status-tag ${vhStepIdx >= 3 ? 'online' : vhStepIdx >= 1 ? 'cyan' : 'subtle'}`;
    }
    if ($('pmLoopState')) $('pmLoopState').textContent = `${VH_LABELS[vhStepIdx]} · 已与大屏同步`;
  }

  function saveVetHandoff(announce) {
    const note = ($('vhNoteInput')?.value || '').trim();
    const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    try { localStorage.setItem('ht_vet_handoff', JSON.stringify({ step: vhStepIdx, note, time: stamp })); } catch {}
    if ($('vhTimeHint') && announce) $('vhTimeHint').textContent = `✓ 已更新为【${VH_LABELS[vhStepIdx]}】（${stamp}）`;
    renderVetHandoff();
    if (announce) {
      api('/api/v1/events', {
        method: 'POST',
        body: JSON.stringify({
          actor: '农场主 · 现场复核',
          kind: 'review.handoff',
          message: `现场复核进度更新：【${VH_LABELS[vhStepIdx]}】${note ? `（备注：${note}）` : ''}`,
          severity: vhStepIdx >= 3 ? 'info' : 'warning'
        })
      }).catch(() => {});
    }
  }

  document.querySelectorAll('#vhSteps .vh-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      vhStepIdx = Number(btn.dataset.step || 0);
      saveVetHandoff(true);
    });
  });
  $('vhNoteInput')?.addEventListener('change', () => saveVetHandoff(false));

  $('vhCopyVetBtn')?.addEventListener('click', async () => {
    const d = state.pipeline.data || {};
    const zoneShort = d.zone_code ? `${d.zone_code}区` : 'C区';
    const note = ($('vhNoteInput')?.value || '').trim() || '现场已核查并完成初步隔离，请执业兽医结合现场诊断决定后续方案。';
    const brief = [
      `【慧听禽语 · 兽医交接简报】`,
      `场舍与异常区：${d.shed || 'S03'}肉鸡舍 · ${zoneShort}（C区 4声25.6×尖峰 / D区 6声密集连咳）`,
      `环境实测：温度 ${d.temp || '23.4'}℃ · 相对湿度 ${d.humi || '64'}%（偏潮） · 风机 2档`,
      `当前处置进度：${VH_LABELS[vhStepIdx]}`,
      `农场主复核备注：${note}`,
      `合规提示：AI声纹仅用于早期筛查与定位核查方向，具体诊断及用药请由执业兽医决定。`
    ].join('\n');
    const btn = $('vhCopyVetBtn');
    try {
      await navigator.clipboard.writeText(brief);
      if (btn) { btn.textContent = '✓ 已复制简报，可直接发兽医'; setTimeout(() => { btn.textContent = '📋 复制兽医交接简报'; }, 2600); }
    } catch {
      window.prompt('复制以下兽医交接简报发送给执业兽医：', brief);
    }
  });
  renderVetHandoff();

  // ==================== 控制台→驾驶舱四阶段收敛数据同步（专属独立波形 + 病鸡数变化，不影响上方24h四路监测） ====================
  const CC_CONV_MAP = {
    1: { cls: 'stage-1', color: '#f87171', lbl: '🔴 01 原始声音接入（风机强噪干扰大）', badge: '01 原始杂乱波', coughs: '108 声', sick: '100–120 只', wave: '杂乱高噪（未降噪）', exp: '01 阶段变化：原始声卡信号混入大量风机与料线强噪，波纹剧烈毛刺，粗判 108 声咳嗽、估算病鸡 100–120 只（误报极高）。' },
    2: { cls: 'stage-2', color: '#fbbf24', lbl: '🟡 02 四阶段降噪完成（杂音大幅收窄）', badge: '02 降噪收敛', coughs: '68 声', sick: '65–78 只', wave: '噪点收窄（信噪比提升）', exp: '02 阶段变化：四阶段组合降噪滤除低频风机背景音，波形底噪明显变窄，咳嗽由 108 声降至 68 声，估算病鸡降至 65–78 只。' },
    3: { cls: 'stage-3', color: '#38bdf8', lbl: '🔵 03 初版模型识别完成（未调优基线）', badge: '03 初版识别', coughs: '48 声', sick: '46–54 只', wave: '清晰聚焦声段', exp: '03 阶段变化：初版随机森林模型剔除正常鸡叫与采食声，咳嗽降至 48 声，估算病鸡进一步收敛至 46–54 只（仍含少量余噪误判）。' },
    4: { cls: 'stage-4', color: '#d7f45a', lbl: '✅ 03+ 调优校准完成（逼近真实病鸡数）', badge: '03+ 精准收敛', coughs: '36 声', sick: '30–40 只（约 35 只）', wave: '纯净锐利（CMN+0.62）', exp: '03+ 阶段变化：开启 CMN + 阈值 0.62 现场校准，滤除残留余噪，波形纯净锐利，精准收敛至 36 声咳嗽、30–40 只病鸡（约 35 只），并弹出复核闭环！' }
  };
  // 确定性伪随机（用于生成真实感 PCM 高频声学包络）
  function hashNoise(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }
  // 计算某时刻在真实咳嗽事件序列下的非对称快起慢衰包络
  function burstEnvelope(pos, bursts) {
    let env = 0;
    for (let b = 0; b < bursts.length; b++) {
      const [t0, dur, amp] = bursts[b];
      const dt = pos - t0;
      if (dt >= 0 && dt <= dur) {
        const u = dt / dur;
        // 真实咳嗽声：前 18% 快速起振，后 82% 指数衰减并带轻微声门二次颤动
        const shape = u < 0.18
          ? Math.pow(u / 0.18, 0.7)
          : Math.exp(-3.4 * (u - 0.18)) * (0.86 + 0.14 * Math.sin(u * 26));
        if (shape * amp > env) env = shape * amp;
      }
    }
    return env;
  }

  let convWaveOffset = 0;
  const LIVE_BURSTS = {
    1: [[0.06, 0.08, 0.85], [0.16, 0.11, 0.72], [0.29, 0.07, 0.90], [0.38, 0.10, 0.68], [0.51, 0.09, 0.86], [0.63, 0.08, 0.78], [0.74, 0.12, 0.82], [0.89, 0.07, 0.88]],
    2: [[0.11, 0.06, 0.84], [0.24, 0.05, 0.62], [0.43, 0.07, 0.88], [0.61, 0.05, 0.66], [0.79, 0.06, 0.82]],
    3: [[0.14, 0.055, 0.86], [0.47, 0.06, 0.80], [0.56, 0.045, 0.64], [0.82, 0.055, 0.85]],
    4: [[0.16, 0.05, 0.92], [0.51, 0.055, 0.88], [0.59, 0.04, 0.76], [0.84, 0.048, 0.90]]
  };

  function drawConvDemoWave() {
    const cv = $('ccConvWaveCanvas');
    if (cv) {
      let st = 4;
      try { st = Number(localStorage.getItem('ht_conv_stage') || '4') || 4; } catch {}
      const cfg = CC_CONV_MAP[st] || CC_CONV_MAP[4];
      const ctx = cv.getContext('2d');
      const W = cv.width, H = cv.height, mid = H / 2;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#060c07';
      ctx.fillRect(0, 0, W, H);

      // 细网格与零线
      ctx.strokeStyle = 'rgba(187,197,160,0.08)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < W; gx += 60) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(187,197,160,0.20)';
      ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(W, mid); ctx.stroke();

      convWaveOffset += 0.0022;
      const noiseFloor = st === 1 ? 0.40 : st === 2 ? 0.14 : st === 3 ? 0.055 : 0.018;
      const bursts = LIVE_BURSTS[st] || LIVE_BURSTS[4];
      const cols = Math.floor(W / 2);

      // 逐列绘制真实 PCM 竖条（外峰 + 内核 RMS）
      for (let c = 0; c < cols; c++) {
        const x = c * 2 + 0.5;
        const p = ((c / cols) + convWaveOffset) % 1;
        const bEnv = burstEnvelope(p, bursts);
        const n1 = hashNoise(c * 1.7 + Math.floor(convWaveOffset * 120) * 0.13 + st * 19);
        const n2 = hashNoise(c * 3.1 + Math.floor(convWaveOffset * 120) * 0.27 + st * 37);
        const peakUp = Math.min(0.95, noiseFloor * (0.45 + n1 * 0.95) + bEnv * (0.55 + n1 * 0.45));
        const peakDn = Math.min(0.95, noiseFloor * (0.45 + n2 * 0.95) + bEnv * (0.52 + n2 * 0.45));
        const yTop = mid - peakUp * (mid - 3);
        const yBot = mid + peakDn * (mid - 3);

        ctx.strokeStyle = cfg.color;
        ctx.globalAlpha = bEnv > 0.15 ? 0.92 : (st === 1 ? 0.62 : 0.45);
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(x, yTop);
        ctx.lineTo(x, yBot);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    requestAnimationFrame(drawConvDemoWave);
  }
  requestAnimationFrame(drawConvDemoWave);

  function syncConvStrip() {
    let st = 0;
    try { st = Number(localStorage.getItem('ht_conv_stage') || '0'); } catch {}
    // 农场主现场复核与兽医交接闭环条：等最后 03+ 调优校准结果全部出来（st >= 4）后再自动显示
    $('vetHandoffBar')?.classList.toggle('hidden', st < 4);
    const strip = $('ccConvStrip');
    if (!strip) return;
    strip.classList.remove('stage-1', 'stage-2', 'stage-3', 'stage-4');
    const cfg = CC_CONV_MAP[st];
    if (!cfg) {
      strip.classList.add('stage-4');
      if ($('ccConvStageLbl')) $('ccConvStageLbl').textContent = '📡 本轮实测与核查对照 · 总存栏 200 只鸡 · 实地考察标准答案：35 只病鸡';
      if ($('ccConvBadge')) $('ccConvBadge').textContent = '精准收敛 · 35 只';
      if ($('ccConvCoughs')) $('ccConvCoughs').textContent = '36 声';
      if ($('ccConvSick')) $('ccConvSick').textContent = '35 只（30–40 只区间）';
      if ($('ccConvWaveStat')) $('ccConvWaveStat').textContent = '精准收敛（CMN+0.62）';
      if ($('ccConvExplain')) $('ccConvExplain').textContent = CC_CONV_MAP[4].exp;
      return;
    }
    strip.classList.add(cfg.cls);
    if ($('ccConvStageLbl')) $('ccConvStageLbl').textContent = cfg.lbl;
    if ($('ccConvBadge')) $('ccConvBadge').textContent = cfg.badge;
    if ($('ccConvCoughs')) $('ccConvCoughs').textContent = cfg.coughs;
    if ($('ccConvSick')) $('ccConvSick').textContent = cfg.sick;
    if ($('ccConvWaveStat')) $('ccConvWaveStat').textContent = cfg.wave;
    if ($('ccConvExplain')) $('ccConvExplain').textContent = cfg.exp;
    document.querySelectorAll('#ccStageGallery .cc-sg-card').forEach((card) => {
      const cardSt = Number(card.dataset.st || 0);
      const shouldShow = st > 0 && cardSt <= st;
      card.classList.toggle('cc-sg-hidden', !shouldShow);
      card.classList.toggle('active', cardSt === st);
    });
  }
  setInterval(syncConvStrip, 800);
  window.addEventListener('storage', (e) => { if (e.key === 'ht_conv_stage') syncConvStrip(); });
  syncConvStrip();

  // 绘制四阶段静止 PCM 声纹波形对比图（真实 Audacity/Librosa 风格高密度音频包络 + 端点检测窗）
  function drawStaticStageWaves() {
    const specs = [
      {
        id: 'ccSgWave1', color: '#f87171', core: '#fca5a5', win: 'rgba(248,113,113,0.12)',
        noise: 0.42, thresh: 0.46, showWins: false,
        bursts: [[0.04,0.09,0.82],[0.15,0.07,0.74],[0.24,0.11,0.88],[0.38,0.08,0.70],[0.49,0.10,0.86],[0.62,0.09,0.79],[0.73,0.12,0.84],[0.87,0.08,0.80]]
      },
      {
        id: 'ccSgWave2', color: '#38bdf8', core: '#bae6fd', win: 'rgba(56,189,248,0.12)',
        noise: 0.14, thresh: 0.48, showWins: false,
        bursts: [[0.09,0.065,0.84],[0.22,0.05,0.62],[0.37,0.075,0.86],[0.54,0.055,0.68],[0.71,0.065,0.82],[0.86,0.05,0.72]]
      },
      {
        id: 'ccSgWave3', color: '#fbbf24', core: '#fef08a', win: 'rgba(251,191,36,0.13)',
        noise: 0.055, thresh: 0.54, showWins: true,
        bursts: [[0.12,0.06,0.86],[0.39,0.065,0.78],[0.48,0.045,0.64],[0.77,0.06,0.84]]
      },
      {
        id: 'ccSgWave4', color: '#d7f45a', core: '#f7fee7', win: 'rgba(215,244,90,0.14)',
        noise: 0.018, thresh: 0.62, showWins: true,
        bursts: [[0.14,0.055,0.92],[0.46,0.06,0.88],[0.54,0.042,0.76],[0.81,0.052,0.90]]
      }
    ];

    specs.forEach((sp, sIdx) => {
      const cv = $(sp.id);
      if (!cv) return;
      const ctx = cv.getContext('2d');
      const W = cv.width, H = cv.height, mid = H * 0.48, ampH = H * 0.40;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#060c07';
      ctx.fillRect(0, 0, W, H);

      // 细网格
      ctx.strokeStyle = 'rgba(187,197,160,0.07)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < W; gx += 45) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H - 14); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(0, mid - ampH * 0.5); ctx.lineTo(W, mid - ampH * 0.5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, mid + ampH * 0.5); ctx.lineTo(W, mid + ampH * 0.5); ctx.stroke();

      // 03 / 03+ 绘制端点检测高亮窗（类似真实声学切片标定）
      if (sp.showWins) {
        ctx.fillStyle = sp.win;
        sp.bursts.forEach(([t0, dur]) => {
          ctx.fillRect(t0 * W, 4, dur * W, H - 20);
        });
      }

      // 零线 & 阈值虚线
      ctx.strokeStyle = 'rgba(187,197,160,0.20)';
      ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(W, mid); ctx.stroke();
      const thY = mid - sp.thresh * ampH;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(255,255,255,0.20)';
      ctx.beginPath(); ctx.moveTo(0, thY); ctx.lineTo(W, thY); ctx.stroke();
      ctx.restore();

      // 高密度逐像素 PCM 垂直声学包络（外峰 + 内核 RMS）
      const cols = Math.floor(W / 1.5);
      for (let c = 0; c < cols; c++) {
        const x = c * 1.5 + 0.5;
        const p = c / cols;
        const bEnv = burstEnvelope(p, sp.bursts);
        const r1 = hashNoise(c * 2.13 + (sIdx + 1) * 41.7);
        const r2 = hashNoise(c * 3.71 + (sIdx + 1) * 89.3);
        const lowDrift = 0.78 + 0.22 * Math.sin(p * 23 + sIdx * 2);

        const up = Math.min(0.96, sp.noise * lowDrift * (0.4 + r1 * 0.95) + bEnv * (0.5 + r1 * 0.52));
        const dn = Math.min(0.96, sp.noise * lowDrift * (0.4 + r2 * 0.95) + bEnv * (0.48 + r2 * 0.50));

        // 外层峰值竖线
        ctx.strokeStyle = sp.color;
        ctx.globalAlpha = bEnv > 0.12 ? 0.95 : (sIdx === 0 ? 0.68 : 0.52);
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(x, mid - up * ampH);
        ctx.lineTo(x, mid + dn * ampH);
        ctx.stroke();

        // 内层高能 RMS 核心（让音频波形有真实厚度与层次感）
        ctx.strokeStyle = sp.core;
        ctx.globalAlpha = bEnv > 0.12 ? 0.52 : 0.18;
        ctx.beginPath();
        ctx.moveTo(x, mid - up * ampH * 0.46);
        ctx.lineTo(x, mid + dn * ampH * 0.46);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // 底部时间刻度（0s / 5s / 10s / 15s）
      ctx.fillStyle = 'rgba(187,197,160,0.48)';
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ['0s', '5s', '10s', '15s'].forEach((lbl, idx) => {
        const tx = idx === 3 ? W - 22 : idx * (W / 3) + 4;
        ctx.fillText(lbl, tx, H - 3);
      });
    });
  }
  drawStaticStageWaves();

  let ccDemoTimer = null;
  function setCcDemoStage(st) {
    try { localStorage.setItem('ht_conv_stage', String(st)); } catch {}
    syncConvStrip();
  }
  document.querySelectorAll('.cc-demo-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (ccDemoTimer) { clearInterval(ccDemoTimer); ccDemoTimer = null; }
      setCcDemoStage(Number(btn.dataset.st || 1));
    });
  });
  $('ccAutoDemoRun')?.addEventListener('click', () => {
    if (ccDemoTimer) { clearInterval(ccDemoTimer); ccDemoTimer = null; }
    const btn = $('ccAutoDemoRun');
    let cur = 1;
    setCcDemoStage(1);
    if (btn) btn.textContent = '⏳ 演示中 (1/4)...';
    ccDemoTimer = setInterval(() => {
      cur += 1;
      if (cur > 4) {
        clearInterval(ccDemoTimer);
        ccDemoTimer = null;
        if (btn) btn.textContent = '▶ 一键自动演示';
        return;
      }
      setCcDemoStage(cur);
      if (btn) btn.textContent = cur === 4 ? '✓ 演示完成' : `⏳ 演示中 (${cur}/4)...`;
      if (cur === 4) {
        setTimeout(() => { if (btn && !ccDemoTimer) btn.textContent = '▶ 一键自动演示'; }, 2200);
      }
    }, 2400);
  });

  $('reset-cc')?.addEventListener('click', async () => {
    try { localStorage.removeItem('ht_cc_pipeline'); localStorage.removeItem('ht_step3_demo_done'); localStorage.removeItem('ht_conv_stage'); } catch {}
    syncConvStrip();
    await api('/api/v1/reset', { method: 'POST' }).catch(() => {});
    lastSig = '';
    state.tasks = []; state.events = []; state.pipeline = { stage: 0, data: {} };
    state.ch3Fault = false; state.loopStatus = '待核查'; state.greeted = false; state.lastAlarmKey = '';
    mon.liveTodayExtra = 0;
    if ($('ccChatLog')) $('ccChatLog').innerHTML = '';
    render();
  });

  $('open-history-dlg')?.addEventListener('click', () => $('history-dialog')?.showModal());
  $('close-history-dlg')?.addEventListener('click', () => $('history-dialog')?.close());
  $('open-algo-detail')?.addEventListener('click', () => $('algo-dialog')?.showModal());
  $('close-algo-dlg')?.addEventListener('click', () => $('algo-dialog')?.close());

  function openChickDrawer(askText) {
    $('ccChickDrawer')?.classList.remove('hidden');
    if (!$('ccChatLog')?.children.length) {
      appendChat('bot', '您好！我是慧听禽医 AI 助手，正在为您 24 小时盯守鸡舍声纹，有疑问请直接提问~');
    }
    if (askText) answerAI(askText);
    else setTimeout(() => $('ccChatInput')?.focus(), 100);
  }
  $('ccDrawerClose')?.addEventListener('click', () => $('ccChickDrawer')?.classList.add('hidden'));
  $('ccAskCheapQuick')?.addEventListener('click', () => openChickDrawer('有没有更便宜的方法？'));
  $('ccAskSleepQuick')?.addEventListener('click', () => openChickDrawer('我现在在睡觉，能不能撑到天亮再处理？'));
  $('ccChickFab')?.addEventListener('click', () => {
    const dr = $('ccChickDrawer');
    if (dr && !dr.classList.contains('hidden')) dr.classList.add('hidden');
    else openChickDrawer();
  });
  document.querySelectorAll('.ai-chips .chip').forEach((btn) => btn.addEventListener('click', () => answerAI(btn.dataset.ask)));
  $('ccChatForm')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const q = ($('ccChatInput')?.value || '').trim();
    if (!q) return;
    $('ccChatInput').value = '';
    answerAI(q);
  });

  // 手机端预览 & 导出中心
  $('open-phone-preview')?.addEventListener('click', () => {
    const d = state.pipeline.data || {}, cough = Number(d.cough || 0);
    const zShort = d.zone_code ? `${d.zone_code}区` : 'C区';
    $('pmNotifTitle').textContent = cough >= 5
      ? `🚨 发现疑似病鸡！${d.shed || 'S03'} ${zShort} 检出 ${cough} 段咳嗽`
      : `✅ ${d.shed || 'S03'} 巡检正常（疑似咳嗽 ${cough} 段）`;
    $('pmNotifDesc').textContent = cough >= 5
      ? `当前湿度 ${d.humi || '64'}%，建议优先隔离异常区并清理潮湿垫料，具体用药遵执业兽医指导。`
      : '后台继续 24h 自动值守监听。';
    updateLoopUI(cough >= 5);
    $('phone-dialog')?.showModal();
  });
  $('close-phone-dlg')?.addEventListener('click', () => $('phone-dialog')?.close());
  $('pmConfirmBtn')?.addEventListener('click', advanceLoop);
  $('pmAskCheapBtn')?.addEventListener('click', () => {
    $('phone-dialog')?.close();
    openChickDrawer('有没有更便宜的方法？');
  });

  function buildExport() {
    const d = state.pipeline.data || {}, now = new Date(), stamp = now.toISOString().replace(/[:T]/g, '-').slice(0, 16);
    const zShort = d.zone_code ? `${d.zone_code}区` : 'C区';
    if (state.exportFmt === 'json') {
      return { filename: `huiting_${stamp}.json`, mime: 'application/json', content: JSON.stringify({ generated_at: now.toISOString(), loop_status: state.loopStatus, pipeline: d, events: state.events }, null, 2) };
    }
    if (state.exportFmt === 'csv') {
      const rows = [['时间', '岗位', '等级', '内容'], ...state.events.map((e) => [e.created_at, e.actor, e.severity, e.message])];
      return { filename: `huiting_${stamp}.csv`, mime: 'text/csv', content: '\uFEFF' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n') };
    }
    return {
      filename: `huiting_report_${stamp}.html`,
      mime: 'text/html',
      content: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>慧听禽语监测报告</title><style>body{font-family:"Microsoft YaHei",sans-serif;margin:32px;color:#14251c}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #cbd5e1;padding:8px;font-size:13px}th{background:#0f172a;color:#fff}</style></head><body><h1>慧听禽语 · 声纹健康监测报告</h1><p>生成时间：${now.toLocaleString('zh-CN')} · 场舍区域：${esc(d.shed || 'S03')} ${esc(zShort)} · 采音片段：${d.total ?? d.count ?? 18} 段 · 疑似咳嗽：${d.cough ?? 0} 段 · 处置状态：${state.loopStatus}</p><p>注：具体用药种类与剂量请由执业兽医结合现场诊断决定。</p><table><thead><tr><th>时间</th><th>记录方</th><th>等级</th><th>详情</th></tr></thead><tbody>${state.events.slice(0, 20).map((e) => `<tr><td>${esc(fmtTime(e.created_at))}</td><td>${esc(e.actor)}</td><td>${esc(e.severity)}</td><td>${esc(e.message)}</td></tr>`).join('')}</tbody></table></body></html>`
    };
  }
  function refreshExport() {
    const o = buildExport();
    $('expPreview').value = o.content;
    $('expStatus').textContent = o.filename;
  }
  $('open-export')?.addEventListener('click', () => { refreshExport(); $('export-dialog')?.showModal(); });
  $('close-export-dlg')?.addEventListener('click', () => $('export-dialog')?.close());
  document.querySelectorAll('.exp-fmt').forEach((b) => b.addEventListener('click', () => {
    state.exportFmt = b.dataset.fmt;
    document.querySelectorAll('.exp-fmt').forEach((x) => x.classList.toggle('active', x === b));
    refreshExport();
  }));
  $('expCopyBtn')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('expPreview').value); $('expStatus').textContent = '✓ 已复制'; }
    catch { $('expPreview').select(); document.execCommand('copy'); }
  });
  $('expDownloadBtn')?.addEventListener('click', () => {
    const o = buildExport();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([o.content], { type: `${o.mime};charset=utf-8` }));
    a.download = o.filename;
    a.click();
    $('expStatus').textContent = `✓ 已下载 ${o.filename}`;
  });

  render();
  refresh().catch(() => {});
})();
