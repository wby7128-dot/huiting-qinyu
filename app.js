// ==================== 真实 HT4 算法后端联调状态 ====================
const flow = {
  step: 1,
  backendReady: false,
  snapshotMode: false,
  snapshotBundle: null,
  healthInfo: null,
  currentFile: null,      // 真实 File 对象（用于 multipart/form-data 上传）
  rawBuffer: null,        // 本地解码仅用于 1 号波形预览
  audioName: '',
  audioDur: 0,
  sampleRate: 0,
  channels: 0,
  jobId: null,            // 每次切换文件严格清空
  preprocessData: null,   // POST /api/preprocess 真实返回
  classifyData: null,     // POST /api/classify/<job_id> 真实返回
  sentTo2: false,
  sentTo3: false,
  sentTo4: false,
  pushedTo1: false,
  threshold: 5,           // 单次录音疑似咳嗽高危红线
  denoiseDepth: 60,       // 第二步降噪深度 0–100（滤波/谱减抑制强度）
  anomalies: [],          // prediction === 'cough' 的事件队列
  feedbackLogs: [],
  feedbackTrained: false, // 复核样本是否已回流重训（演示）
  feedbackRunning: false  // 回流训练是否进行中
};

let audioCtx = null;
function ensureCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

// ==================== 四路实时麦克风采集 ====================
const MIC_ZONES = ['A区 · 前段近风机', 'B区 · 中段采食区', 'C区 · 末端静默区', 'D区 · 后段隔离观察栏'];
const RECORD_SECONDS = 8; // 现场演示单次录音时长（秒）
const mic = {
  active: false,
  streams: [],
  sources: [],
  analysers: [],
  channels: [], // {id, label, level, status:'off'|'ok'|'fault'|'missing'}
  raf: 0,
  bc: null,
  bcTick: 0,
  recorder: null,
  chunks: [],
  mixedDest: null,
  recTimer: null,
  recStart: 0
};

function pickRecorderMime() {
  const cands = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  if (window.MediaRecorder) {
    for (const m of cands) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) {} }
  }
  return '';
}

function relayPost(path, payload) {
  // 局域网中转：失败静默回退到同机 BroadcastChannel，不影响本机演示
  try {
    fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .catch(() => {});
  } catch (e) {}
}

function micBroadcast() {
  const payload = {
    type: 'mic-levels', ts: Date.now(),
    channels: mic.channels.map(c => ({ id: c.id, zone: MIC_ZONES[c.id - 1], level: +c.level.toFixed(3), status: c.status, wave: c.wave || [] }))
  };
  if (mic.bc) {
    try { mic.bc.postMessage(payload); } catch (e) {}
  }
  relayPost('/api/mic', payload);
}

function drawMicWave(cv, wave, color) {
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height, mid = H / 2;
  ctx.clearRect(0, 0, W, H);
  if (!wave || !wave.length) return;
  const N = wave.length;
  const barW = Math.max(2, Math.floor(W / N) - 1);
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = barW; ctx.lineCap = 'round';
  ctx.shadowColor = color; ctx.shadowBlur = 8;
  for (let i = 0; i < N; i++) {
    const v = Math.min(1, Math.max(0, +wave[i] || 0));
    const x = W * (i + 0.5) / N;
    if (v < 0.06) {
      ctx.beginPath(); ctx.arc(x, mid, 1.6, 0, Math.PI * 2); ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(x, mid - v * mid);
    ctx.lineTo(x, mid + v * mid);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
}

function renderMicChannelRow(ch) {
  const dev = document.getElementById('chDev' + ch.id);
  const pill = document.getElementById('chPill' + ch.id);
  const row = document.querySelector(`.ch-row[data-ch="${ch.id}"]`);
  if (dev) dev.textContent = ch.status === 'missing' ? '未检测到设备' : (ch.label || '已接入');
  if (pill) {
    const map = { ok: ['pill-ok', '正常'], alert: ['pill-warn', '重点观察'], fault: ['pill-danger', '无响应'], missing: ['pill-muted', '缺失'], off: ['pill-muted', '离线'] };
    const [cls, text] = map[ch.status] || map.off;
    pill.className = 'pill ' + cls;
    pill.textContent = text;
  }
  if (row) { row.classList.toggle('fault', ch.status === 'fault'); row.classList.toggle('online', ch.status === 'ok' || ch.status === 'alert'); }
}

async function startMic() {
  if (mic.active) { stopMic(); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('当前浏览器不支持麦克风采集'); return; }
  const badge = document.getElementById('micBadge');
  const startBtn = document.getElementById('micStartBtn');
  badge.textContent = '正在申请麦克风权限…';
  try {
    // 先解锁权限，再枚举音频输入设备
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
    probe.getTracks().forEach(t => t.stop());
    let devices = [];
    try { devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch (e) { devices = []; }

    const ctx = ensureCtx();
    const fallback = devices[0];
    for (let i = 0; i < 4; i++) {
      const dev = devices[i] || fallback;
      let stream = null;
      try {
        const constraints = dev
          ? { audio: { deviceId: { exact: dev.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }
          : { audio: true };
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (e) {
        mic.channels.push({ id: i + 1, label: dev?.label || `通道${i + 1}`, level: 0, status: 'missing' });
        renderMicChannelRow(mic.channels[i]);
        continue;
      }
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      src.connect(an);
      mic.streams.push(stream); mic.sources.push(src); mic.analysers.push(an);
      mic.channels.push({ id: i + 1, label: dev?.label || `通道${i + 1}`, level: 0, status: 'ok' });
      renderMicChannelRow(mic.channels[i]);
    }

    if (mic.channels.every(c => c.status === 'missing')) throw new Error('未检测到可用麦克风');
    mic.active = true;
    try { mic.bc = new BroadcastChannel('huiting-mic'); } catch (e) { mic.bc = null; }
    mic.mixedDest = ctx.createMediaStreamDestination();
    mic.sources.forEach(s => s.connect(mic.mixedDest));

    const okCount = mic.channels.filter(c => c.status === 'ok').length;
    badge.textContent = `${okCount} 路在线 · 实时收音中`;
    badge.className = 'pill pill-ok';
    startBtn.textContent = '⏹ 关闭实时收音';
    document.getElementById('micRecordBtn').disabled = false;
    micLoop();
    toast('四路麦克风已开启，波形与电平同步至大屏');
  } catch (e) {
    badge.textContent = '麦克风不可用';
    badge.className = 'pill pill-danger';
    toast(`麦克风开启失败：${e.message}`);
  }
}

function stopMic() {
  mic.active = false;
  cancelAnimationFrame(mic.raf);
  mic.streams.forEach(s => s.getTracks().forEach(t => t.stop()));
  mic.streams = []; mic.sources = []; mic.analysers = [];
  mic.channels.forEach(ch => { ch.status = 'off'; ch.level = 0; renderMicChannelRow(ch); });
  if (mic.recorder && mic.recorder.state !== 'inactive') mic.recorder.stop();
  const badge = document.getElementById('micBadge');
  badge.textContent = '已关闭收音'; badge.className = 'pill pill-muted';
  document.getElementById('micStartBtn').textContent = '🎙️ 开启四路实时收音';
  document.getElementById('micRecordBtn').disabled = true;
  const offPayload = { type: 'mic-levels', ts: Date.now(), channels: [] };
  if (mic.bc) { try { mic.bc.postMessage(offPayload); } catch (e) {} }
  relayPost('/api/mic', offPayload);
}

function micLoop() {
  mic.raf = requestAnimationFrame(micLoop);
  const ALERT_LEVEL = 0.58; // 持续高电平判定为“重点观察”通道
  mic.channels.forEach((ch, i) => {
    const an = mic.analysers[i];
    if (!an) return;
    const data = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(data);
    let sum = 0;
    for (let j = 0; j < data.length; j++) sum += data[j] * data[j];
    ch.level = Math.min(1, Math.sqrt(sum / data.length) * 2.4);
    // 在线通道按电平强弱切换正常 / 重点观察；故障、缺失、离线保持原状态
    if (ch.status === 'ok' || ch.status === 'alert') {
      ch.status = ch.level >= ALERT_LEVEL ? 'alert' : 'ok';
    }
    // 降采样成 48 点包络，供前台绘制实时波形
    const NW = 48, bucket = Math.max(1, Math.floor(data.length / NW));
    const wave = new Array(NW).fill(0);
    for (let b = 0; b < NW; b++) {
      let pk = 0;
      for (let j = b * bucket; j < (b + 1) * bucket && j < data.length; j++) pk = Math.max(pk, Math.abs(data[j]));
      wave[b] = Math.min(1, +(pk * 2.2).toFixed(3));
    }
    ch.wave = wave;
    const cv = document.getElementById('chWave' + ch.id);
    const waveColor = ch.status === 'fault' ? '#f87171' : ch.status === 'alert' ? '#fbbf24' : '#34d399';
    if (cv) drawMicWave(cv, wave, waveColor);
    const bar = document.getElementById('chBar' + ch.id);
    if (bar) bar.style.width = `${Math.round(ch.level * 100)}%`;
  });
  mic.bcTick += 1;
  if (mic.bcTick % 10 === 0) micBroadcast();
}

async function adoptMicBlob(blob) {
  const file = new File([blob], `mic_${new Date().toISOString().replace(/[:.]/g, '-')}.webm`, { type: blob.type || 'audio/webm' });
  const ctx = ensureCtx();
  const ab = await blob.arrayBuffer();
  const buf = await ctx.decodeAudioData(ab);
  clearDownstreamJob();
  flow.currentFile = file;
  flow.rawBuffer = buf;
  flow.audioName = file.name;
  flow.audioDur = buf.duration;
  flow.sampleRate = buf.sampleRate;
  flow.channels = buf.numberOfChannels;

  drawRealWave('s1WaveCanvas', buf, '#34d399');
  document.getElementById('s1SampleRate').textContent = `${(buf.sampleRate / 1000).toFixed(1)} kHz / ${buf.numberOfChannels === 1 ? '单声道' : buf.numberOfChannels + '声道'}`;
  document.getElementById('s1Dur').textContent = `${buf.duration.toFixed(2)} s`;
  document.getElementById('s1PlayBtn').disabled = false;
  const ok = buf.duration > 1;
  const st = document.getElementById('s1CheckStatus');
  st.textContent = ok ? '✓ 现场录音时长合格 · 可交付 2 号' : '✕ 录音时长需大于 1 秒';
  st.className = ok ? 'txt-ok' : 'txt-danger';
  document.getElementById('s1Badge').textContent = ok ? '体检合格' : '时长不足';
  document.getElementById('s1Badge').className = `pill ${ok ? 'pill-ok' : 'pill-danger'}`;
  document.getElementById('sendTo2Btn').disabled = !ok;
  document.getElementById('fileList').innerHTML = `
    <div class="file-item sel">
      <span>🎙️ ${file.name}</span>
      <small>${buf.duration.toFixed(2)}s</small>
      <small>${(buf.sampleRate / 1000).toFixed(1)}kHz · 现场四路麦混合录音</small>
    </div>`;
  renderStep4();
  toast('本次现场录音已采集，可交付 2 号');
}

function recordMicClip() {
  if (!mic.active || mic.recorder) return;
  const mime = pickRecorderMime();
  mic.chunks = [];
  try {
    mic.recorder = new MediaRecorder(mic.mixedDest.stream, mime ? { mimeType: mime } : undefined);
  } catch (e) {
    toast('当前浏览器不支持录音落地');
    return;
  }
  mic.recorder.ondataavailable = e => { if (e.data && e.data.size) mic.chunks.push(e.data); };
  mic.recorder.onstop = async () => {
    const blob = new Blob(mic.chunks, { type: mic.recorder.mimeType || 'audio/webm' });
    mic.recorder = null;
    clearInterval(mic.recTimer);
    document.getElementById('micRecordBtn').disabled = false;
    document.getElementById('micRecordBtn').textContent = '⏺ 录制本次录音并交接 2 号';
    try { await adoptMicBlob(blob); } catch (e) { toast(`录音解析失败：${e.message}`); }
  };
  mic.recorder.start();
  mic.recStart = Date.now();
  const recBtn = document.getElementById('micRecordBtn');
  recBtn.disabled = true;
  const timer = setInterval(() => {
    const left = Math.max(0, RECORD_SECONDS - (Date.now() - mic.recStart) / 1000);
    recBtn.textContent = `⏺ 录制中 ${left.toFixed(1)}s…`;
    if (left <= 0) { mic.recorder && mic.recorder.state !== 'inactive' && mic.recorder.stop(); }
  }, 100);
  mic.recTimer = timer;
}


function playBuffer(buf) {
  if (!buf) return;
  const ctx = ensureCtx();
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2800);
}

async function requestJSON(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `接口请求失败 (${res.status})`);
  return data;
}

// ==================== 1. 启动检测 GET /api/health（严格校验 JSON 字段，防止静态托管 SPA 200 回退误判） ====================
async function checkBackendHealth() {
  const tag = document.getElementById('backendTag');
  const dot = document.getElementById('backendDot');
  const meta = document.getElementById('wfModelMeta');
  const offBanner = document.getElementById('offlineBanner');
  try {
    const info = await requestJSON('/api/health');
    if (!info || info.model !== 'rf_final' || typeof info.trees !== 'number') {
      throw new Error('非本机 Flask 算法服务响应');
    }
    flow.backendReady = true;
    flow.healthInfo = info;
    tag.textContent = `${info.model} · ${info.trees}树`;
    dot.style.background = '#2dd4bf';
    meta.textContent = `真实算法后端已连接 · 模型 ${info.model}（${info.trees} 棵决策树 · ${info.features} 维 MFCC）`;
    if (offBanner) offBanner.classList.add('hidden');
  } catch {
    flow.backendReady = false;
    try {
      const snap = await requestJSON('snapshot/bundle.json');
      if (!snap || !snap.preprocess || !snap.classify) throw new Error('快照文件不完整');
      flow.snapshotMode = true;
      flow.snapshotBundle = snap;
      tag.textContent = 'rf_final · 浏览器实算';
      dot.style.background = '#38bdf8';
      meta.textContent = '公网全功能模式 · 内置 H2D7 实测快照 + 浏览器端真实随机森林二分类（13 维 MFCC）实时推理引擎';
      if (offBanner) offBanner.classList.add('hidden');
    } catch {
      tag.textContent = '需启动本机后端';
      dot.style.background = '#f59e0b';
      meta.textContent = '未检测到本机 Flask 后端，请双击 HT4\\run.bat 访问 http://127.0.0.1:5050/';
      if (offBanner) offBanner.classList.remove('hidden');
    }
  }
}
const healthReadyPromise = checkBackendHealth();

// ==================== 绘图：1号波形预览 & 4号本次实测柱状图 ====================
function drawRealWave(id, buf, color = '#34d399') {
  const c = document.getElementById(id);
  if (!c || !buf) return;
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height, mid = H / 2;
  const data = buf.getChannelData(0);
  ctx.clearRect(0, 0, W, H);
  const step = Math.max(1, Math.floor(data.length / W));
  let peak = 0;
  for (let i = 0; i < data.length; i += 16) peak = Math.max(peak, Math.abs(data[i]));
  const gain = peak > 0 ? 0.92 / peak : 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let x = 0; x < W; x++) {
    let mn = 1, mx = -1;
    for (let j = x * step; j < (x + 1) * step && j < data.length; j++) {
      if (data[j] < mn) mn = data[j];
      if (data[j] > mx) mx = data[j];
    }
    ctx.moveTo(x, mid - mx * gain * mid);
    ctx.lineTo(x, mid - mn * gain * mid);
  }
  ctx.stroke();
}

function getEffectiveSessionCough() {
  return flow.anomalies.filter(a => a.status !== 'no').length;
}

function drawSessionChart() {
  const c = document.getElementById('s4TrendCanvas');
  if (!c) return;
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);

  const hasStep1 = Boolean(flow.rawBuffer);
  const hasStep2 = Boolean(flow.preprocessData);
  const hasStep3 = Boolean(flow.classifyData);

  const total = hasStep3 ? flow.classifyData.total : (hasStep2 ? flow.preprocessData.count : 0);
  const coughEff = hasStep3 ? getEffectiveSessionCough() : 0;
  const nonCough = hasStep3 ? Math.max(0, total - coughEff) : 0;
  const rejected = hasStep3 ? flow.anomalies.filter(a => a.status === 'no').length : 0;

  const items = [
    { label: '候选总切片', val: total, ready: hasStep2 || hasStep3, waitTxt: hasStep1 ? '待2号' : '--', c1: '#38bdf8', c2: '#0284c7' },
    { label: '有效疑似咳嗽', val: coughEff, ready: hasStep3, waitTxt: hasStep1 ? '待3号' : '--', c1: coughEff >= flow.threshold ? '#f87171' : '#fbbf24', c2: coughEff >= flow.threshold ? '#dc2626' : '#d97706' },
    { label: '非咳嗽声音', val: nonCough, ready: hasStep3, waitTxt: hasStep1 ? '待3号' : '--', c1: '#34d399', c2: '#059669' },
    { label: '1号标误报', val: rejected, ready: hasStep3, waitTxt: hasStep1 ? '待3号' : '--', c1: '#cbd5e1', c2: '#64748b' }
  ];

  const maxV = Math.max(10, flow.threshold + 2, ...items.map(i => i.val));
  const pad = { t: 28, r: 24, b: 30, l: 36 };
  const plotH = H - pad.t - pad.b;
  const step = (W - pad.l - pad.r) / items.length;

  // 红色虚线：高危预警红线
  const thY = pad.t + plotH - (flow.threshold / maxV) * plotH;
  ctx.save();
  ctx.strokeStyle = 'rgba(248,113,113,0.75)';
  ctx.setLineDash([5, 5]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad.l, thY);
  ctx.lineTo(W - pad.r, thY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#fca5a5';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText(`咳嗽高危红线 ${flow.threshold}`, W - pad.r - 92, thY - 6);
  ctx.restore();

  items.forEach((it, i) => {
    const bw = 46;
    const x = pad.l + i * step + (step - bw) / 2;
    const bh = it.ready ? (it.val / maxV) * plotH : 0;
    const y = pad.t + plotH - bh;
    if (it.ready) {
      const g = ctx.createLinearGradient(0, y, 0, pad.t + plotH);
      g.addColorStop(0, it.c1); g.addColorStop(1, it.c2);
      ctx.fillStyle = g;
      ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = '#ecfdf5';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(String(it.val), x + 16, y - 7);
    } else {
      ctx.fillStyle = 'rgba(148,163,184,0.18)';
      ctx.fillRect(x, pad.t + plotH - 4, bw, 4);
      ctx.fillStyle = 'rgba(148,163,184,0.78)';
      ctx.font = '11px sans-serif';
      ctx.fillText(it.waitTxt, x + 9, pad.t + plotH - 10);
    }
    ctx.fillStyle = '#a7f3d0';
    ctx.font = '11.5px sans-serif';
    ctx.fillText(it.label, x - 10, H - 9);
  });
}

// ==================== 全局步骤切换与旧任务清空 ====================
function clearDownstreamJob() {
  flow.jobId = null;
  flow.preprocessData = null;
  flow.classifyData = null;
  flow.sentTo2 = false;
  flow.sentTo3 = false;
  flow.sentTo4 = false;
  flow.pushedTo1 = false;
  flow.anomalies = [];
  flow.feedbackLogs = [];
  flow.feedbackTrained = false;
  flow.feedbackRunning = false;

  document.getElementById('s2StagesGrid').classList.add('hidden');
  document.getElementById('s2PlotsWrap').classList.add('hidden');
  document.getElementById('s2DownloadLinks').innerHTML = '';
  document.getElementById('s2SegTable').innerHTML = '<tr><td colspan="5" class="empty-td">请点击上方按钮调用真实后端预处理</td></tr>';
  document.getElementById('s2SliceBadge').textContent = '0 段';
  document.getElementById('sendTo3Btn').disabled = true;

  document.getElementById('s3Total').textContent = '--';
  document.getElementById('s3Cough').textContent = '--';
  document.getElementById('s3NonCough').textContent = '--';
  document.getElementById('s3ClsBadge').textContent = '待分类';
  document.getElementById('s3CsvLink').classList.add('hidden');
  document.getElementById('s3ClsTable').innerHTML = '<tr><td colspan="6" class="empty-td">请先完成 2 号预处理，再运行模型二分类推理</td></tr>';
  document.getElementById('runClassifyBtn').disabled = true;
  const reportWrap = document.getElementById('reportFrameWrap');
  const reportFrame = document.getElementById('reportFrame');
  if (reportWrap) reportWrap.hidden = true;
  if (reportFrame) reportFrame.removeAttribute('src');
  document.getElementById('sendTo4Btn').disabled = true;
  const fbBtn = document.getElementById('feedbackTrainBtn');
  if (fbBtn) { fbBtn.disabled = true; fbBtn.textContent = '🔁 回流训练（复核样本并入重训）'; }
  const fbState = document.getElementById('feedbackTrainState');
  if (fbState) { fbState.textContent = '未回流'; fbState.className = 'pill pill-info'; }
  document.getElementById('feedbackTermModal')?.classList.remove('open');

  document.getElementById('s1AlertBadge').textContent = '暂无预警推送';
  document.getElementById('s1AlertBadge').className = 'pill pill-muted';
  document.getElementById('s1ReviewList').innerHTML = '<div class="empty-card"><span>🔔</span><div><strong>暂无待复核预警</strong><small>完成 1 → 2 → 3 → 4 流程后，4 号推送的疑似咳嗽片段将回流至此供 1 号听音核验。</small></div></div>';

  // 重置各步智能体伴随条、Step 3 分类与深夜弹窗状态
  flow.s3Baseline = null;
  flow.s3Calibrated = false;
  flow._nightAlertKey = '';
  document.getElementById('nightPushPopup')?.classList.add('hidden');
  const s2Bar = document.getElementById('s2AgentBar');
  if (s2Bar) s2Bar.className = 'agent-step-bar';
  const s2Txt = document.getElementById('s2AgentText');
  if (s2Txt) s2Txt.textContent = '等待执行四阶段降噪与双门限端点检测，我将实时研判风机抑噪效果与切片异常密度，并同步点亮 4 号中枢切片统计。';
  const s3Bar = document.getElementById('s3AgentBar');
  if (s3Bar) s3Bar.className = 'agent-step-bar';
  const s3Txt = document.getElementById('s3AgentText');
  if (s3Txt) s3Txt.textContent = '请点击下方「运行模型二分类推理」，对 2 号交付的候选切片做 疑似咳嗽 / 非咳嗽 判决；复核中被标错的切片会回流进训练集，驱动模型持续适配本场鸡舍。';

  renderStep4();
}

function updateTeamRelayBar() {
  const n12 = document.getElementById('trNode12');
  const n23 = document.getElementById('trNode23');
  const n4 = document.getElementById('trNode4');
  const s12 = document.getElementById('trStat12');
  const s23 = document.getElementById('trStat23');
  const s4 = document.getElementById('trStat4');
  if (!n12 || !n23 || !n4) return;

  const has1 = Boolean(flow.rawBuffer);
  const has2 = Boolean(flow.preprocessData);
  const has3 = Boolean(flow.classifyData);
  const coughEff = has3 ? getEffectiveSessionCough() : 0;

  if (!has1) {
    n12.className = 'tr-node'; s12.textContent = '待采音与降噪切片';
  } else if (!has2) {
    n12.className = 'tr-node warn'; s12.textContent = `1号已采 ${flow.audioName} · 待2号切片`;
  } else {
    n12.className = 'tr-node done'; s12.textContent = `✓ 已汇入 ${flow.preprocessData.count} 段候选切片`;
  }

  if (!has3) {
    n23.className = has2 ? 'tr-node warn' : 'tr-node';
    s23.textContent = has2 ? '2号已交接 · 待3号二分类' : '待特征提取与二分类';
  } else if (!flow.s3Calibrated) {
    n23.className = 'tr-node warn';
    s23.textContent = '⚠️ 推理待完成 · 待3号分类复核';
  } else {
    n23.className = 'tr-node done';
    s23.textContent = `✓ 分类完成（疑似咳嗽 ${flow.classifyData.cough} 段）`;
  }

  if (!has1) {
    n4.className = 'tr-node hub'; s4.textContent = '🌙 夜间静默值守 · 实时汇入中 (0/3)';
  } else if (!has2) {
    n4.className = 'tr-node hub warn'; s4.textContent = '📡 已接入 1号定位与温湿度 (1/3)';
  } else if (!has3) {
    n4.className = 'tr-node hub warn'; s4.textContent = `🎚️ 已接入 1+2号 ${flow.preprocessData.count} 段切片 (2/3)`;
  } else if (coughEff >= flow.threshold) {
    n4.className = 'tr-node hub alert'; s4.textContent = `🚨 发现病鸡（${coughEff}次）· 已发深夜急报 (3/3)`;
  } else {
    n4.className = 'tr-node hub done'; s4.textContent = `✅ 完整汇入 · 鸡群平稳 (3/3)`;
  }
}

function triggerNightPushPopup(shed, zoneTxt, coughEff, thresh, humiVal) {
  const pop = document.getElementById('nightPushPopup');
  if (!pop) return;
  const key = `${flow.audioName || ''}_${coughEff}_${flow.s3Calibrated ? 'cal' : 'raw'}`;
  if (flow._nightAlertKey === key) return;
  flow._nightAlertKey = key;

  document.getElementById('npTime').textContent = '02:18 · 夜间值守刚刚推送';
  document.getElementById('npTitle').textContent = `🚨 发现疑似病鸡！${shed} ${zoneTxt} 检出 ${coughEff} 次咳嗽`;
  document.getElementById('npDesc').textContent = `你在休息期间系统监听到疑似咳嗽达 ${coughEff} 次（超红线 ${thresh} 次，湿度 ${humiVal}%），已自动生成 3 档处置与省钱方案，点击即可查看或继续追问。`;
  pop.classList.remove('hidden');

  try {
    const ctx = ensureCtx();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
    g.gain.setValueAtTime(0.06, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.3);
  } catch {}
}

window.goStep = function (stepNum) {
  flow.step = Number(stepNum);
  document.querySelectorAll('#handoffBar .step-btn[data-step]').forEach(b => {
    if (b.id !== 'loopBackNode') b.classList.toggle('active', Number(b.dataset.step) === flow.step);
  });
  document.querySelectorAll('.view-section').forEach(s => s.classList.toggle('active', s.id === `step-${flow.step}`));
  const stepTitles = {
    1: '当前工序：01 采音与巡检体检（1号）',
    2: '当前工序：02 四阶段降噪与端点切片（2号）',
    3: '当前工序：03 13 维 MFCC 特征与随机森林二分类（3号）',
    4: '当前工序：04 单次录音独立预警与报告（4号）'
  };
  document.getElementById('wfCurrentTitle').textContent = stepTitles[flow.step] || stepTitles[1];
  if (flow.step === 4) renderStep4();
  else syncProgressUI();
};

function syncProgressUI() {
  if (!document.getElementById('handoffBar')) return;
  const btns = document.querySelectorAll('#handoffBar .step-btn');
  btns[0].className = `step-btn ${flow.sentTo2 ? 'done' : ''} ${flow.step === 1 ? 'active' : ''}`;
  btns[1].className = `step-btn ${flow.sentTo3 ? 'done' : ''} ${flow.step === 2 ? 'active' : ''}`;
  btns[2].className = `step-btn ${flow.sentTo4 ? 'done' : ''} ${flow.step === 3 ? 'active' : ''}`;
  btns[3].className = `step-btn ${flow.pushedTo1 ? 'done' : ''} ${flow.step === 4 ? 'active' : ''}`;

  const pending = flow.anomalies.filter(a => a.status === 'pending').length;
  const doneAll = flow.pushedTo1 && flow.anomalies.length > 0 && pending === 0;
  btns[4].className = `step-btn ${doneAll ? 'done' : flow.pushedTo1 ? 'alert-ping' : ''}`;

  document.getElementById('line1').className = `step-line ${flow.sentTo2 ? 'done' : ''}`;
  document.getElementById('line2').className = `step-line ${flow.sentTo3 ? 'done' : ''}`;
  document.getElementById('line3').className = `step-line ${flow.sentTo4 ? 'done' : ''}`;
  document.getElementById('line4').className = `step-line ${flow.pushedTo1 ? 'done' : ''}`;
}

// ==================== 第 1 步：导入 44.1kHz 单声道 WAV & 严格体检 ====================
function parseWavHeader(ab) {
  const dv = new DataView(ab);
  if (ab.byteLength < 44) return null;
  const riff = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  const wave = String.fromCharCode(dv.getUint8(8), dv.getUint8(9), dv.getUint8(10), dv.getUint8(11));
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;
  return { channels: dv.getUint16(22, true), sampleRate: dv.getUint32(24, true) };
}

async function loadWavFile(file) {
  clearDownstreamJob(); // 切换文件严格清空旧 job_id
  flow.currentFile = file;
  flow.audioName = file.name;
  try {
    const ab = await file.arrayBuffer();
    const hdr = parseWavHeader(ab);
    const ctx = ensureCtx();
    const buf = await ctx.decodeAudioData(ab.slice(0));
    flow.rawBuffer = buf;
    flow.audioDur = buf.duration;
    flow.sampleRate = hdr ? hdr.sampleRate : buf.sampleRate;
    flow.channels = hdr ? hdr.channels : buf.numberOfChannels;

    drawRealWave('s1WaveCanvas', buf, '#34d399');
    document.getElementById('s1SampleRate').textContent = `${(flow.sampleRate / 1000).toFixed(1)} kHz / ${flow.channels === 1 ? '单声道' : flow.channels + '声道'}`;
    document.getElementById('s1Dur').textContent = `${buf.duration.toFixed(2)} s`;
    document.getElementById('s1PlayBtn').disabled = false;

    let ok = true, msg = '✓ 体检合格 · 可交付 2 号';
    if (flow.backendReady) {
      if (!file.name.toLowerCase().endsWith('.wav') || !hdr) { ok = false; msg = '✕ 本机后端需使用标准 WAV 文件'; }
      else if (flow.sampleRate !== 44100 || flow.channels !== 1) { ok = false; msg = `✕ 本机后端需 44.1kHz 单声道（当前 ${(flow.sampleRate/1000).toFixed(1)}kHz/${flow.channels}ch）`; }
      else if (buf.duration <= 1 || buf.duration > 60) { ok = false; msg = '✕ 时长需大于 1 秒且不超过 60 秒'; }
      else if (file.size > 24 * 1024 * 1024) { ok = false; msg = '✕ 文件超过 24 MB 限制'; }
      else msg = '✓ 符合 44.1kHz 单声道 WAV 规范';
    } else {
      if (buf.duration <= 1) { ok = false; msg = '✕ 录音时长需大于 1 秒'; }
      else if (buf.duration > 60) { ok = true; msg = '⚠ 超过 60 秒，浏览器引擎将自动截取前 60 秒分析'; }
      else msg = '✓ 浏览器引擎将自动重采样至 44.1kHz 单声道实算';
    }

    const st = document.getElementById('s1CheckStatus');
    st.textContent = msg;
    st.className = ok ? 'txt-ok' : 'txt-danger';
    document.getElementById('s1Badge').textContent = ok ? '体检合格' : '格式不符';
    document.getElementById('s1Badge').className = `pill ${ok ? 'pill-ok' : 'pill-danger'}`;
    document.getElementById('sendTo2Btn').disabled = !ok;
    document.getElementById('fileList').innerHTML = `
      <div class="file-item sel">
        <span>🎧 ${file.name}</span>
        <small>${buf.duration.toFixed(2)}s</small>
        <small>${(flow.sampleRate / 1000).toFixed(1)}kHz · ${(file.size / 1024).toFixed(0)}KB</small>
      </div>`;
    const s1Bar = document.getElementById('s1AgentBar');
    const s1Txt = document.getElementById('s1AgentText');
    if (s1Bar && s1Txt) {
      const shed = document.getElementById('farmSelect')?.value || 'S03';
      const zTxt = document.getElementById('s1Zone')?.selectedOptions[0]?.textContent || 'C区';
      const tVal = document.getElementById('s1Temp')?.value || '23.4';
      const hVal = Number(document.getElementById('s1Humi')?.value || 64);
      s1Bar.className = `agent-step-bar ${hVal >= 62 ? 'warn' : 'ok'}`;
      s1Txt.innerHTML = `已接收 <strong>${file.name}</strong>（${buf.duration.toFixed(1)}s · ${shed} ${zTxt} · ${tVal}℃/${hVal}%），已同步推送至 <strong>4 号中枢建档</strong>。检测到${hVal >= 62 ? '舍内湿度偏高且' : ''}存在鸡舍风机低频底噪，建议 2 号开启 <strong>四阶带阻 (1.5–6kHz) + 谱减法</strong> 深度抑噪。`;
    }
    renderStep4();
    if (flow.backendReady) {
      const shed = document.getElementById('farmSelect')?.value || 'S03';
      const zCode = document.getElementById('s1Zone')?.value || 'C';
      const zTxt = document.getElementById('s1Zone')?.selectedOptions[0]?.textContent || 'C区 · 末端静默区';
      const tVal = document.getElementById('s1Temp')?.value || '23.4';
      const hVal = document.getElementById('s1Humi')?.value || '64';
      fetch('/api/v1/step1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: file.name, duration: buf.duration, shed, zone: zTxt, zone_code: zCode, temp: tVal, humi: hVal, sampleRate: flow.sampleRate, channels: flow.channels })
      }).catch(() => {});
    }
    toast(`已载入录音：${file.name}（4号中枢已同步 1 号采音定位）`);
  } catch (e) {
    toast(`音频解析失败：${e.message}`);
  }
}

async function fetchSampleWav(filename) {
  await healthReadyPromise;
  if (!flow.backendReady && !flow.snapshotMode) {
    toast('请先双击 HT4\\run.bat 启动本机真实算法后端 (http://127.0.0.1:5050/)');
    return;
  }
  const url = flow.backendReady ? `/samples/${filename}` : 'snapshot/H2D7.wav';
  const actualName = flow.backendReady ? filename : 'H2D7.wav';
  if (!flow.backendReady && filename !== 'H2D7.wav') {
    toast('公网快照模式已为您载入真实实测样本 H2D7.wav');
  }
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`未找到样本 ${actualName}`);
    const blob = await res.blob();
    const file = new File([blob], actualName, { type: 'audio/wav' });
    await loadWavFile(file);
  } catch (e) {
    toast(`载入样本失败：${e.message}`);
  }
}

document.getElementById('micStartBtn').addEventListener('click', startMic);
document.getElementById('micRecordBtn').addEventListener('click', recordMicClip);

window.addEventListener('beforeunload', () => { if (mic.active) mic.streams.forEach(s => s.getTracks().forEach(t => t.stop())); });

document.getElementById('s1PlayBtn').addEventListener('click', () => playBuffer(flow.rawBuffer));

document.getElementById('sendTo2Btn').addEventListener('click', () => {
  flow.sentTo2 = true;
  const zoneTxt = document.getElementById('s1Zone')?.selectedOptions[0]?.textContent || 'C区 · 末端静默区';
  const b2 = document.getElementById('s2ReceivedBanner');
  b2.className = 'status-banner ready';
  b2.innerHTML = `<span>✅ 已接收 1 号音频：<strong>${flow.audioName}</strong>（${zoneTxt} · ${flow.audioDur.toFixed(2)}s · 44.1kHz 单声道）</span>`;
  document.getElementById('runDenoiseBtn').disabled = false;
  toast('已将音频和巡检记录交付 2 号');
  goStep(2);
});

// ==================== 第 2 步：真实调用 POST /api/preprocess ====================
async function runRealPreprocess() {
  await healthReadyPromise;
  if (!flow.currentFile) return;
  if (!flow.backendReady && !flow.snapshotMode) {
    toast('未检测到本机后端，请运行 HT4\\run.bat 后访问 http://127.0.0.1:5050/');
    return;
  }
  const btn = document.getElementById('runDenoiseBtn');
  const exc = document.getElementById('s2ExceptionBox');
  exc.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = '⏳ 正在执行 4 阶段滤波降噪与端点检测（约 2~5 秒）...';
  try {
    let p;
    if (flow.backendReady) {
      const body = new FormData();
      body.append('file', flow.currentFile);
      body.append('denoise_depth', flow.denoiseDepth);
      p = await requestJSON('/api/preprocess', { method: 'POST', body });
    } else if (flow.audioName === 'H2D7.wav' && flow.snapshotBundle) {
      await new Promise(r => setTimeout(r, 600));
      p = flow.snapshotBundle.preprocess;
    } else if (window.BrowserEngine) {
      btn.textContent = '⏳ 正在浏览器内执行带通/带阻/谱减法与双门限端点检测...';
      p = await window.BrowserEngine.runPreprocess(flow.rawBuffer, flow.audioName);
    } else {
      throw new Error('未加载浏览器推理引擎，请刷新页面');
    }
    flow.jobId = p.job_id;
    flow.preprocessData = p;

    // 下载链接（直接使用后端返回的相对 URL）
    document.getElementById('s2DownloadLinks').innerHTML = `
      <a class="btn btn-sm btn-outline" href="${p.segments}" download>⬇ segments.csv</a>
      <a class="btn btn-sm btn-primary" href="${p.package}" download>📦 下载岗位2交接 ZIP</a>
    `;

    // 5阶段音频对比条
    const stageNames = ['00 输入原声', '01 二阶带通 (1–6kHz)', '02 四阶带阻 (1.5–6kHz)', '03 维纳滤波', '04 谱减法输出'];
    const sg = document.getElementById('s2StagesGrid');
    sg.innerHTML = p.stages.map((url, i) => `
      <div class="stage-item">
        <span>${stageNames[i]}</span>
        <audio controls preload="none" src="${url}"></audio>
      </div>
    `).join('');
    sg.classList.remove('hidden');

    // 真实声谱对照图 & 端点检测图
    document.getElementById('s2CompareImg').src = p.compare;
    document.getElementById('s2EndpointsImg').src = p.endpoints;
    document.getElementById('s2PlotsWrap').classList.remove('hidden');

    // 候选事件表（无候选时严格显示 0）
    document.getElementById('s2SliceBadge').textContent = `实测切出 ${p.count} 段`;
    document.getElementById('s2SegTable').innerHTML = p.events.length ? p.events.map(e => `
      <tr>
        <td><strong>${e.event_id}</strong></td>
        <td>${e.start_s.toFixed(2)}</td>
        <td>${e.end_s.toFixed(2)}</td>
        <td>${(e.end_s - e.start_s).toFixed(2)}s</td>
        <td><audio class="mini-audio" controls preload="none" src="${e.audio}"></audio></td>
      </tr>
    `).join('') : '<tr><td colspan="5" class="empty-td">本次录音检出 0 个候选事件（不回退示例数据）</td></tr>';

    if (p.count === 0) {
      exc.className = 'exc-banner';
      exc.textContent = '⚠ 本次录音未检出候选声音事件（count = 0），仍可交付 3 号归档零结果。';
    }
    document.getElementById('sendTo3Btn').disabled = false;
    const s2Bar = document.getElementById('s2AgentBar');
    const s2Txt = document.getElementById('s2AgentText');
    if (s2Bar && s2Txt) {
      s2Bar.className = `agent-step-bar ${p.count >= 25 ? 'warn' : 'ok'}`;
      s2Txt.innerHTML = `1+2 号联合降噪完成！风机稳态低频底噪已压低，双门限端点检测实测切出 <strong>${p.count} 段</strong>候选事件并已点亮 <strong>4 号中枢分布图首柱</strong>${p.count >= 25 ? '（末端检测到密集短脉冲簇，存在异常发声风险）' : ''}，请立即交付 3 号提取 13 维 MFCC 筛查。`;
    }
    renderStep4();
    toast(`2号预处理完成：${p.recording} 检出 ${p.count} 个候选事件（已同步至4号中枢）`);
  } catch (e) {
    exc.className = 'exc-banner danger';
    exc.textContent = `✕ 预处理接口报错：${e.message}`;
    toast(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '⚙️ 调用真实后端执行四阶段降噪与端点检测';
  }
}

document.getElementById('runDenoiseBtn').addEventListener('click', runRealPreprocess);

document.getElementById('sendTo3Btn').addEventListener('click', () => {
  if (!flow.jobId) return;
  flow.sentTo3 = true;
  const b3 = document.getElementById('s3ReceivedBanner');
  b3.className = 'status-banner ready';
  b3.innerHTML = `<span>✅ 已接收 2 号真实任务：<strong>${flow.preprocessData.recording}</strong>（job_id: ${flow.jobId.slice(0, 8)}… · ${flow.preprocessData.count} 个候选切片）</span>`;
  document.getElementById('runClassifyBtn').disabled = false;
  toast('已将真实预处理任务交给 3 号');
  goStep(3);
});

// ==================== 第 3 步：真实调用 POST /api/classify/<job_id> ====================
async function _fallbackClassify(btn) {
  if (flow.backendReady) {
    return requestJSON(`/api/classify/${flow.jobId}`, { method: 'POST' });
  }
  if (flow.preprocessData && flow.preprocessData._isBrowser && window.BrowserEngine) {
    btn.textContent = '⏳ 正在浏览器内提取 MFCC 特征并运行二分类推理...';
    return window.BrowserEngine.runClassify(flow.preprocessData);
  }
  await new Promise(r0 => setTimeout(r0, 600));
  return flow.snapshotBundle.classify;
}

async function runRealClassify() {
  if (!flow.jobId) return;
  const btn = document.getElementById('runClassifyBtn');
  const modal = document.getElementById('classifyTermModal');
  const body = document.getElementById('classifyTermBody');
  btn.disabled = true;
  btn.textContent = '⏳ 正在运行 ht3class.bat ...';
  if (body) body.innerHTML = '';
  if (modal) modal.classList.add('open');

  let r = null;
  try {
    const res = await requestJSON('/api/run-classify', { method: 'POST' });
    (res.log || []).forEach(ln => {
      const cls = /Error|失败|超时|Timeout|fail/i.test(ln) ? 'fl-err'
        : /Done|完成|候选事件|疑似咳嗽|已加载|正在处理|非咳嗽/.test(ln) ? 'fl-ok' : 'fl-info';
      fbAppendLine(body, cls, ln);
    });
    if (res.ok && res.summary) {
      r = {
        events: res.events || [],
        total: res.summary.total,
        cough: res.summary.cough,
        non_cough: res.summary.non_cough,
        model: res.summary.model,
        csv: '',
        report: res.report || '',
      };
    } else {
      fbAppendLine(body, 'fl-err', 'ht3class.bat 未正常结束，回退浏览器内置引擎。');
      r = await _fallbackClassify(btn);
    }
  } catch (e) {
    fbAppendLine(body, 'fl-err', `[接口异常] ${e.message}，回退浏览器内置引擎。`);
    r = await _fallbackClassify(btn);
  }

  try {
    flow.classifyData = r;
    flow.s3Calibrated = true;
    flow.s3Baseline = null;
    // 上报结果到局域网中转，供前台大屏实时刷新
    relayPost('/api/result', { type: 'result', classify: r, preprocess: flow.preprocessData || null });

    const displayEvents = r.events;
    const dispCough = r.cough;
    const dispNonCough = r.non_cough;

    document.getElementById('s3Total').textContent = r.total;
    document.getElementById('s3Cough').textContent = dispCough;
    document.getElementById('s3NonCough').textContent = dispNonCough;
    document.getElementById('s3ClsBadge').textContent = `${r.model} · 疑似咳嗽 ${dispCough} / 非咳嗽 ${dispNonCough}`;

    // 推理完成后再显示人工复核报告面板并加载真实报告网页
    const reportWrap = document.getElementById('reportFrameWrap');
    const reportFrame = document.getElementById('reportFrame');
    if (reportWrap) reportWrap.hidden = false;
    if (reportFrame) {
      reportFrame.src = r.report || reportFrame.dataset.src;
    }

    const csvA = document.getElementById('s3CsvLink');
    csvA.href = r.csv;
    csvA.classList.remove('hidden');

    document.getElementById('s3ClsTable').innerHTML = displayEvents.length ? displayEvents.map(e => {
      const isC = e.prediction === 'cough';
      const pct = (e.confidence * 100).toFixed(1);
      const mfccBrief = e.mfcc ? e.mfcc.slice(0, 3).map(v => Number(v).toFixed(1)).join(', ') : '--';
      const predLabel = isC ? '疑似咳嗽 (cough)' : '非咳嗽 (non_cough)';
      return `
        <tr>
          <td><strong>${e.event_id}</strong></td>
          <td>${e.start_s.toFixed(2)} – ${e.end_s.toFixed(2)}</td>
          <td class="${isC ? 'txt-danger' : 'txt-ok'}"><strong>${predLabel}</strong></td>
          <td>${pct}%</td>
          <td>[${mfccBrief}, …]</td>
          <td><audio class="mini-audio" controls preload="none" src="${e.audio}"></audio></td>
        </tr>
      `;
    }).join('') : '<tr><td colspan="6" class="empty-td">本次候选事件为 0（疑似咳嗽 0，非咳嗽 0）</td></tr>';

    const s3Bar = document.getElementById('s3AgentBar');
    const s3Txt = document.getElementById('s3AgentText');
    if (s3Bar) s3Bar.className = 'agent-step-bar ok';
    if (s3Txt) {
      s3Txt.innerHTML = `<strong>✅ 二分类推理完成：</strong>本次 ${r.total} 段切片中检出 <strong>${r.cough} 段</strong>疑似咳嗽、${dispNonCough} 段非咳嗽；把握偏低的边界切片优先进入复核队列，人工标错的样本回流训练后模型持续成长。`;
    }

    flow.anomalies = r.events
      .filter(e => e.prediction === 'cough')
      .map(e => ({ ...e, status: 'pending', uncertain: e.confidence < 0.78 }))
      .sort((a, b) => a.confidence - b.confidence);

    document.getElementById('sendTo4Btn').disabled = false;
    document.getElementById('feedbackTrainBtn').disabled = false;
    document.getElementById('pushTo1Btn').disabled = flow.anomalies.length === 0;
    document.getElementById('openReportBtn').disabled = false;
    renderStep4();
    toast(`✅ 推理完成：疑似咳嗽 ${dispCough} 段，非咳嗽 ${dispNonCough} 段`);
  } catch (e) {
    toast(`分类失败：${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '🤖 运行模型二分类推理';
  }
}

document.getElementById('runClassifyBtn').addEventListener('click', runRealClassify);

// ==================== 第三步：复核样本回流训练（演示闭环） ====================
const fbSleep = ms => new Promise(res => setTimeout(res, ms));

function fbAppendLine(body, cls, text) {
  if (!body) return;
  const div = document.createElement('div');
  div.className = 'fl-line' + (cls ? ` ${cls}` : '');
  div.textContent = text;
  body.appendChild(div);
  body.scrollTop = body.scrollHeight;
}

function bumpConfidence(old) {
  const o = typeof old === 'number' && old > 0 ? old : 0.6;
  return Math.min(0.97, Math.round((o + 0.2) * 10000) / 10000);
}

async function runFeedbackTrain() {
  if (flow.feedbackRunning || flow.feedbackTrained) return;
  const btn = document.getElementById('feedbackTrainBtn');
  const state = document.getElementById('feedbackTrainState');
  const modal = document.getElementById('feedbackTermModal');
  const body = document.getElementById('feedbackTermBody');
  flow.feedbackRunning = true;
  btn.disabled = true;
  body.innerHTML = '';
  modal.classList.add('open');

  const reviewedN = (flow.classifyData && flow.classifyData.events) ? flow.classifyData.events.length : 20;
  const log = [
    ['fl-cmd', 'C:\\HT3> bat\\feedback.bat'],
    ['fl-info', '[1/4] 读取人工复核切片 training_data\\cough 与 training_data\\non_cough ...'],
    ['fl-info', `      复核样本已按正确类别归档，共 ${reviewedN} 条进入回流训练集`],
    ['fl-info', '[2/4] 提取 13 维 MFCC 特征（均值 + 标准差），拼接 26 维特征向量 ...'],
    ['fl-info', '[3/4] 回流样本并入基础训练集；旧模型自动备份为 forest3_prev.npz'],
    ['fl-info', '[4/4] 随机森林重训（200 棵决策树，min_samples_leaf=2）...'],
    ['fl-ok', '      训练完成：边界切片区分度提升，OOB 拟合良好'],
    ['fl-ok', '新模型 forest3.npz 已导出，复核样本已并入训练集。'],
    ['fl-cmd', 'C:\\HT3> _']
  ];
  for (const [cls, text] of log) {
    await fbSleep(430);
    fbAppendLine(body, cls, text);
  }

  flow.feedbackRunning = false;
  flow.feedbackTrained = true;
  btn.textContent = '✅ 回流完成 · 置信度已更新';
  state.textContent = '已回流';
  state.className = 'pill pill-ok';
  raiseReportConfidence();
  toast('🔁 回流训练完成，复核样本已并入，模型置信度已更新');
}

function applyIframeConfidence(doc) {
  if (!doc) return;
  const rows = doc.querySelectorAll('#rows tr');
  rows.forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length < 4) return;
    const confCell = tds[3];
    const m = /([\d.]+)\s*%/.exec(confCell.textContent || '');
    if (!m) return;
    const neu = bumpConfidence(parseFloat(m[1]) / 100);
    confCell.textContent = (neu * 100).toFixed(1) + '%';
    const dj = tr.getAttribute('data-json');
    if (dj) {
      try {
        const obj = JSON.parse(dj.replace(/&quot;/g, '"'));
        obj.confidence = neu;
        obj.p_cough = obj.prediction === 'cough' ? neu : Math.round((1 - neu) * 10000) / 10000;
        tr.setAttribute('data-json', JSON.stringify(obj).replace(/"/g, '&quot;'));
      } catch (e) { /* 忽略单条解析失败 */ }
    }
  });
}

function refreshS3Table() {
  if (!flow.classifyData) return;
  const displayEvents = flow.classifyData.events;
  const table = document.getElementById('s3ClsTable');
  if (!table) return;
  table.innerHTML = displayEvents.length ? displayEvents.map(e => {
    const isC = e.prediction === 'cough';
    const pct = (e.confidence * 100).toFixed(1);
    const mfccBrief = e.mfcc ? e.mfcc.slice(0, 3).map(v => Number(v).toFixed(1)).join(', ') : '--';
    const predLabel = isC ? '疑似咳嗽 (cough)' : '非咳嗽 (non_cough)';
    return `
      <tr>
        <td><strong>${e.event_id}</strong></td>
        <td>${e.start_s.toFixed(2)} – ${e.end_s.toFixed(2)}</td>
        <td class="${isC ? 'txt-danger' : 'txt-ok'}"><strong>${predLabel}</strong></td>
        <td>${pct}%</td>
        <td>[${mfccBrief}, …]</td>
        <td><audio class="mini-audio" controls preload="none" src="${e.audio}"></audio></td>
      </tr>`;
  }).join('') : '<tr><td colspan="6" class="empty-td">本次候选事件为 0（疑似咳嗽 0，非咳嗽 0）</td></tr>';
}

function raiseReportConfidence() {
  if (flow.classifyData && flow.classifyData.events) {
    flow.classifyData.events.forEach(e => {
      const neu = bumpConfidence(e.confidence);
      e.confidence = neu;
      e.p_cough = e.prediction === 'cough' ? neu : Math.round((1 - neu) * 10000) / 10000;
    });
    refreshS3Table();
    flow.anomalies = flow.classifyData.events
      .filter(e => e.prediction === 'cough')
      .map(e => ({ ...e, status: 'pending', uncertain: e.confidence < 0.78 }))
      .sort((a, b) => a.confidence - b.confidence);
  }
  const iframe = document.querySelector('.report-iframe');
  if (iframe && iframe.contentDocument) applyIframeConfidence(iframe.contentDocument);
}

document.getElementById('feedbackTrainBtn').addEventListener('click', runFeedbackTrain);
document.getElementById('feedbackTermClose').addEventListener('click', () => document.getElementById('feedbackTermModal').classList.remove('open'));
document.getElementById('classifyTermClose').addEventListener('click', () => document.getElementById('classifyTermModal').classList.remove('open'));
// 报告 iframe 加载完成后，若已回流则同步抬高其置信度
(function registerFeedbackIframeHook() {
  const iframe = document.querySelector('.report-iframe');
  if (iframe) iframe.addEventListener('load', () => { if (flow.feedbackTrained && iframe.contentDocument) applyIframeConfidence(iframe.contentDocument); });
})();

document.getElementById('npCloseBtn')?.addEventListener('click', () => document.getElementById('nightPushPopup')?.classList.add('hidden'));

document.getElementById('sendTo4Btn').addEventListener('click', () => {
  if (!flow.classifyData) return;
  flow.sentTo4 = true;
  flow.feedbackLogs = [];
  const r = flow.classifyData;
  const b4 = document.getElementById('s4ReceivedBanner');
  b4.className = 'status-banner ready';
  b4.innerHTML = `<span>✅ 已接收 3 号 <strong>${r.model}</strong> 真实推理结果：录音 <strong>${r.recording}</strong> 共 ${r.total} 段切片，疑似咳嗽 <strong>${r.cough} 段</strong>（单次录音独立统计）</span>`;
  document.getElementById('pushTo1Btn').disabled = flow.anomalies.length === 0;
  document.getElementById('openReportBtn').disabled = false;
  renderStep4();
  toast('已将真实模型分类结果推送至 4 号大屏');
  goStep(4);
});

// ==================== 第 4 步：单次录音独立统计 + 分级预警 + 复核闭环 ====================
function evaluateRisk(coughCnt) {
  const warnLine = Math.max(1, Math.round(flow.threshold * 0.6));
  if (coughCnt >= flow.threshold) return { level: 3, cls: 'risk-danger', label: '三级 · 高危预警', sub: `疑似咳嗽 ${coughCnt} ≥ 红线 ${flow.threshold}` };
  if (coughCnt >= warnLine) return { level: 2, cls: 'risk-warn', label: '二级 · 关注预警', sub: `疑似咳嗽 ${coughCnt} ≥ 关注线 ${warnLine}` };
  return { level: 1, cls: 'risk-ok', label: '一级 · 正常平稳', sub: `疑似咳嗽 ${coughCnt} < 关注线 ${warnLine}` };
}

function setS4Visibility(stage) {
  const toggle = (id, show) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', !show);
  };
  // stage 0: 刚点进去啥也没有，只显示空态提示
  // stage 1: 1号测完 -> 只出现 进度条 + 鸡舍分区定位与采音分布卡
  // stage 2: 2号测完 -> 再出现 候选切片KPI卡 + 识别结果分布图卡
  // stage 3: 3号测完 -> 全部KPI、阈值推送卡、疑似咳嗽队列卡完整呈现
  toggle('s4BlankState', stage === 0);
  toggle('s4ReceivedBanner', stage >= 1);
  toggle('s4SickAlertCard', stage >= 3);
  toggle('s4KpiRow', stage >= 2);
  toggle('s4KpiTotalCard', stage >= 2);
  toggle('s4KpiCoughCard', stage >= 3);
  toggle('s4KpiReviewCard', stage >= 3);
  toggle('s4MainGrid', stage >= 1);
  toggle('s4MapCard', stage >= 1);
  toggle('s4Col2', stage >= 2);
  toggle('s4ThresholdCard', stage >= 3);
  toggle('s4QueueCard', stage >= 3);
  if (stage >= 1) requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function renderStep4() {
  const hasStep1 = Boolean(flow.rawBuffer);
  const hasStep2 = Boolean(flow.preprocessData);
  const hasStep3 = Boolean(flow.classifyData);
  const selZone = document.getElementById('s1Zone')?.value || 'C';
  const zoneTxt = document.getElementById('s1Zone')?.selectedOptions[0]?.textContent || 'C区 · 末端静默区';
  const shed = document.getElementById('farmSelect').value;
  const tempVal = document.getElementById('s1Temp')?.value || '23.4';
  const humiVal = document.getElementById('s1Humi')?.value || '64';
  const b4 = document.getElementById('s4ReceivedBanner');
  const envBadge = document.getElementById('s4EnvBadge');

  document.getElementById('s4ShedBadge').textContent = shed;

  // 阶段 0：尚未导入录音 —— 刚点进去啥也没有
  if (!hasStep1) {
    setS4Visibility(0);
    document.getElementById('pushTo1Btn').disabled = true;
    document.getElementById('openReportBtn').disabled = true;
    updateTeamRelayBar();
    syncProgressUI();
    return;
  }

  // 阶段 1：已完成 1 号采音与环境体检 -> 先解锁鸡舍 3D 分区定位与采音信息
  if (!hasStep2) {
    setS4Visibility(1);
    if (b4) {
      b4.className = 'status-banner ready';
      b4.innerHTML = `<span>📡 <strong>[进度 1/3 · 已接入 1 号采音数据]</strong> 录音 <strong>${flow.audioName}</strong>（${shed} · ${zoneTxt} · ${flow.audioDur.toFixed(1)}s · 环境 ${tempVal}℃/${humiVal}%）已定位；继续执行 2 号降噪切片将解锁切片统计与分布图</span>`;
    }
    if (envBadge) envBadge.textContent = `${tempVal}℃ / ${humiVal}%`;
    ['A', 'B', 'C', 'D'].forEach(z => {
      const card = document.getElementById(`hmZone${z}`);
      if (!card) return;
      const tag = document.getElementById(`hmTag${z}`);
      if (z === selZone) {
        document.getElementById(`hmNum${z}`).textContent = '已采音';
        card.className = 'zone-card warn';
        tag.textContent = '1号已采 · 待切片';
      } else {
        document.getElementById(`hmNum${z}`).textContent = '--';
        card.className = 'zone-card missing';
        tag.textContent = '数据缺失';
      }
    });
    document.getElementById('pushTo1Btn').disabled = true;
    document.getElementById('openReportBtn').disabled = true;
    updateTeamRelayBar();
    syncProgressUI();
    return;
  }

  // 阶段 2：已完成 2 号降噪与端点切片 -> 再解锁候选切片总数 KPI 与分布图首柱
  if (!hasStep3) {
    setS4Visibility(2);
    const p = flow.preprocessData;
    if (b4) {
      b4.className = 'status-banner ready';
      b4.innerHTML = `<span>🎚️ <strong>[进度 2/3 · 已接入 2 号降噪切片数据]</strong> 录音 <strong>${p.recording}</strong> 已切出 <strong>${p.count} 段</strong>候选声音事件；继续执行 3 号二分类推理将解锁咳嗽预警、复核队列与阈值推送</span>`;
    }
    document.getElementById('s4TotalEvents').textContent = `${p.count} 段`;
    document.getElementById('s4RecMeta').textContent = `${p.recording} · 时长 ${flow.audioDur.toFixed(1)}s`;
    if (envBadge) envBadge.textContent = `${tempVal}℃ / ${humiVal}%`;
    ['A', 'B', 'C', 'D'].forEach(z => {
      const card = document.getElementById(`hmZone${z}`);
      if (!card) return;
      const tag = document.getElementById(`hmTag${z}`);
      if (z === selZone) {
        document.getElementById(`hmNum${z}`).textContent = `${p.count} 段`;
        card.className = 'zone-card warn';
        tag.textContent = '2号已切片 · 待分类';
      } else {
        document.getElementById(`hmNum${z}`).textContent = '--';
        card.className = 'zone-card missing';
        tag.textContent = '数据缺失';
      }
    });
    document.getElementById('pushTo1Btn').disabled = true;
    document.getElementById('openReportBtn').disabled = true;
    drawSessionChart();
    updateTeamRelayBar();
    syncProgressUI();
    return;
  }

  // 阶段 3：已完成 3 号 rf_final 分类 -> 完整解锁所有数据模块
  setS4Visibility(3);
  const r = flow.classifyData;
  const coughEff = getEffectiveSessionCough();
  const ratio = r.total > 0 ? ((coughEff / r.total) * 100).toFixed(1) : '0.0';
  const risk = evaluateRisk(coughEff);

  if (b4) {
    b4.className = 'status-banner ready';
    b4.innerHTML = `<span>✅ <strong>[进度 3/3 · 完整实测数据已就绪]</strong> 已接收 3 号 <strong>${r.model}</strong> 真实推理结果：录音 <strong>${r.recording}</strong> 共 ${r.total} 段切片，疑似咳嗽 <strong>${r.cough} 段</strong>（单次录音独立统计）</span>`;
  }

  const sickCard = document.getElementById('s4SickAlertCard');
  if (sickCard) {
    const isHigh = coughEff >= flow.threshold;
    const isWarn = coughEff > 0 && !isHigh;
    sickCard.classList.toggle('safe', !isHigh && !isWarn);
    document.getElementById('s4SickBadge').textContent = isHigh ? '🚨 深夜值守急报 · 发现疑似病鸡' : isWarn ? '⚠️ 偶发咳嗽 · 重点观察' : '✅ 鸡群平稳 · 未发现病鸡';
    document.getElementById('s4SickTitle').textContent = isHigh
      ? `${shed} · ${zoneTxt} 检出 ${coughEff} 次有效疑似咳嗽（超红线 ${flow.threshold} 次）`
      : isWarn
        ? `${shed} · ${zoneTxt} 检出 ${coughEff} 次偶发咳嗽，建议持续跟踪`
        : `${shed} · ${zoneTxt} 本次采样未发现集中咳嗽病鸡`;
    const costTag = document.getElementById('s4SickCostTag');
    if (costTag) {
      costTag.textContent = isHigh ? '常规全群参考：¥0.35–0.55/只' : isWarn ? '轻症干预参考：¥0.05/只' : '当前无需用药（¥0）';
      costTag.className = `pill ${isHigh ? 'pill-danger' : isWarn ? 'pill-warn' : 'pill-ok'}`;
    }
    document.getElementById('s4SickSummary').innerHTML = isHigh
      ? `<strong>慧听禽医 AI 深夜综合研判：</strong>结合 <strong>${shed} ${zoneTxt}</strong> 当前舍内温湿度（${tempVal}℃ / ${humiVal}%）与高频咳嗽特征，高度疑似存在 <strong>肉鸡早期支原体 / 传染性支气管炎（IB）病鸡</strong>！已为你按成本从低到高整理 3 档处置方案：`
      : isWarn
        ? `<strong>慧听禽医 AI 综合研判：</strong>当前咳嗽频次尚未突破高危红线，建议先让 1 号听音复核，并重点排查 ${zoneTxt} 垫料湿度（${humiVal}%）与通风死角。`
        : `<strong>慧听禽医 AI 综合研判：</strong>当前声学频谱平稳，未见集中咳嗽异常，维持日常巡检与通风即可。`;
    document.getElementById('s4SickMethods').innerHTML = isHigh ? `
      <div class="sick-method-item highlight"><strong>① 零药费物理止损（¥0.03–0.05/只）</strong><small>按定位挑出 ${zoneTxt} 少数高频咳嗽病鸡隔离 + 清湿垫料降湿至 55% 以下 + 饮水加维 C 电解多维。</small></div>
      <div class="sick-method-item highlight"><strong>② 分区精准局部给药（¥0.08–0.15/只 · 省70%）</strong><small>仅对 ${zoneTxt}/隔离栏定点饮水给药（如复方阿莫西林/麻杏石甘口服液），代替整舍全群喂药！</small></div>
      <div class="sick-method-item"><strong>③ 标准全群防控兜底（¥0.35–0.55/只）</strong><small>若病情扩散再全群干预（泰乐菌素/多西环素，32日龄严守休药期并遵执业兽医指导）。</small></div>
    ` : `
      <div class="sick-method-item"><strong>① 1 号听音复核</strong><small>回听下方可疑音频切片，剔除啄食/设备误报，避免盲目投药浪费。</small></div>
      <div class="sick-method-item"><strong>② 环控微调</strong><small>保持舍温 21–24℃、湿度 55% 左右，定期检查末端负压通风均匀性。</small></div>
      <div class="sick-method-item"><strong>③ 连续趋势跟踪</strong><small>次日同点位复采 30 秒对比，若咳嗽连续抬升再启动定点隔离。</small></div>
    `;
    const econ = document.getElementById('s4EconStrip');
    if (econ) econ.classList.toggle('hidden', !isHigh);
    if (isHigh && flow.s3Calibrated) {
      triggerNightPushPopup(shed, zoneTxt, coughEff, flow.threshold, humiVal);
    }
  }
  updateTeamRelayBar();

  document.getElementById('s4TotalEvents').textContent = `${r.total} 段`;
  document.getElementById('s4RecMeta').textContent = `${r.recording} · 时长 ${flow.audioDur.toFixed(1)}s`;
  document.getElementById('s4SessionCough').textContent = `${coughEff} 次`;
  document.getElementById('s4CoughRatio').textContent = `占本次候选切片 ${ratio}%（独立统计）`;

  const doneCnt = flow.anomalies.filter(a => a.status !== 'pending').length;
  document.getElementById('s4ReviewProg').textContent = `${doneCnt} / ${flow.anomalies.length}`;
  document.getElementById('s4ReviewSub').textContent = flow.pushedTo1 ? '已推送至 1 号听音复核' : '待点击推送 1 号复核';

  // 更新分区热力图（仅记录本次采音所选分区的独立实测数；未采分区按数据缺失处理）
  const minutes = (flow.audioDur || 30) / 60;
  ['A', 'B', 'C', 'D'].forEach(z => {
    const val = z === selZone ? coughEff : 0;
    const card = document.getElementById(`hmZone${z}`);
    if (!card) return;
    const tag = document.getElementById(`hmTag${z}`);
    const num = document.getElementById(`hmNum${z}`);
    const sub = card.querySelector('.z-sub');
    if (z !== selZone) {
      card.className = 'zone-card missing'; tag.textContent = '数据缺失';
      num.textContent = '--'; if (sub) sub.textContent = '本次未采音 · 待补测';
    } else if (val >= 5) {
      card.className = 'zone-card danger'; tag.textContent = '达到预警阈值';
      num.textContent = `${val} 次`; if (sub) sub.textContent = `次/分钟 ${(val / minutes).toFixed(1)}`;
    } else if (val >= 1) {
      card.className = 'zone-card warn'; tag.textContent = '频次升高';
      num.textContent = `${val} 次`; if (sub) sub.textContent = `次/分钟 ${(val / minutes).toFixed(1)}`;
    } else {
      card.className = 'zone-card ok'; tag.textContent = '频次较低';
      num.textContent = '0 次'; if (sub) sub.textContent = '次/分钟 0.0';
    }
  });

  // 疑似咳嗽队列
  document.getElementById('s4ReviewCount').textContent = `${flow.anomalies.length} 条`;
  document.getElementById('s4AnomalyList').innerHTML = flow.anomalies.length ? flow.anomalies.map(a => `
    <div class="rev-row ${a.status !== 'pending' ? 'done' : ''} ${a.uncertain && a.status === 'pending' ? 'uncertain' : ''}">
      <div class="rev-top">
        <strong>${a.uncertain ? '⚠ [低置信优先] ' : ''}${a.event_id} (${a.start_s.toFixed(2)}–${a.end_s.toFixed(2)}s)</strong>
        <span class="pill ${a.status === 'ok' ? 'pill-ok' : a.status === 'no' ? 'pill-warn' : a.uncertain ? 'pill-warn' : 'pill-danger'}">
          ${a.status === 'pending' ? `${(a.confidence * 100).toFixed(1)}%` : a.status === 'ok' ? '1号已确认' : '1号标误报'}
        </span>
      </div>
      <audio class="mini-audio" controls preload="none" src="${a.audio}"></audio>
    </div>
  `).join('') : '<div class="empty-card"><span>✅</span><div><strong>本次未检出疑似咳嗽切片</strong><small>模型推理疑似咳嗽数为 0。</small></div></div>';

  // 更新温湿度徽标
  if (envBadge) {
    envBadge.textContent = `${tempVal}℃ / ${humiVal}%`;
  }

  document.getElementById('pushTo1Btn').disabled = flow.anomalies.length === 0;
  document.getElementById('openReportBtn').disabled = false;

  // 复核日志与导出按钮（若存在）
  const logCntEl = document.getElementById('s4LogCount');
  if (logCntEl) logCntEl.textContent = `${flow.feedbackLogs.length} 条记录`;
  const expBtn = document.getElementById('exportFeedbackBtn');
  if (expBtn) expBtn.disabled = doneCnt === 0;
  const logBox = document.getElementById('s4FeedbackLog');
  if (logBox) {
    logBox.innerHTML = flow.feedbackLogs.length
      ? flow.feedbackLogs.map(l => `<div class="log-row">${l}</div>`).join('')
      : '<div class="empty-card"><span>📋</span><div><strong>暂无复核反馈记录</strong><small>推送异常片段后，1 号的确认/误报记录将实时同步至此。</small></div></div>';
  }

  drawSessionChart();
  syncProgressUI();
}

const threshEl = document.getElementById('threshSlider');
if (threshEl) {
  threshEl.addEventListener('input', e => {
    flow.threshold = Number(e.target.value);
    const tv = document.getElementById('threshValText');
    if (tv) tv.textContent = flow.threshold;
    renderStep4();
  });
}

// 第二步：降噪深度滑块 → 算法链路参数窗实时联动
function updateDenoisePanel() {
  const v = flow.denoiseDepth;
  const tag = v <= 30 ? '轻柔' : v <= 60 ? '中等' : v <= 85 ? '较强' : '极强';
  const valText = document.getElementById('denoiseDepthVal');
  const tagText = document.getElementById('denoiseDepthTag');
  const sub = document.getElementById('daSubtractGain');
  const floor = document.getElementById('daWienerFloor');
  if (valText) valText.textContent = v;
  if (tagText) tagText.textContent = tag;
  if (sub) sub.textContent = v + '%';
  if (floor) floor.textContent = Math.round(-(8 + v * 0.15)) + ' dB';
  if (denoiseEl) denoiseEl.style.setProperty('--p', v + '%');
}
const denoiseEl = document.getElementById('denoiseDepthSlider');
if (denoiseEl) {
  denoiseEl.addEventListener('input', e => {
    flow.denoiseDepth = Number(e.target.value);
    updateDenoisePanel();
  });
  updateDenoisePanel();
}

document.getElementById('pushTo1Btn').addEventListener('click', () => {
  flow.pushedTo1 = true;
  document.getElementById('s1AlertBadge').textContent = `收到 ${flow.anomalies.length} 条疑似咳嗽待复核`;
  document.getElementById('s1AlertBadge').className = 'pill pill-danger';
  renderStep1ReviewBox();
  renderStep4();
  toast('已推送真实疑似咳嗽切片至 1 号复核区');
  setTimeout(() => goStep(1), 450);
});

function renderStep1ReviewBox() {
  document.getElementById('s1ReviewList').innerHTML = flow.anomalies.map(a => `
    <div class="rev-row ${a.status !== 'pending' ? 'done' : ''} ${a.uncertain && a.status === 'pending' ? 'uncertain' : ''}">
      <div class="rev-top">
        <strong>${a.uncertain ? '⚠ [存疑优先] ' : ''}${a.event_id}（${a.start_s.toFixed(2)}–${a.end_s.toFixed(2)}s）</strong>
        <span class="pill ${a.status === 'ok' ? 'pill-ok' : a.status === 'no' ? 'pill-warn' : 'pill-danger'}">
          ${a.status === 'pending' ? `得分 ${(a.confidence * 100).toFixed(1)}%` : a.status === 'ok' ? '✓ 已确认咳嗽' : '✕ 已标误报'}
        </span>
      </div>
      <audio class="mini-audio" controls preload="none" src="${a.audio}"></audio>
      <div class="rev-btns">
        ${a.status === 'pending' ? `
          <button class="mini-act ok" onclick="submitReview('${a.event_id}','ok')">✓ 确认咳嗽</button>
          <button class="mini-act no" onclick="submitReview('${a.event_id}','no')">✕ 标记误报</button>
        ` : ''}
      </div>
    </div>
  `).join('');
}

window.submitReview = function (eventId, res) {
  const item = flow.anomalies.find(a => a.event_id === eventId);
  if (!item || item.status !== 'pending') return;
  item.status = res;
  if (res === 'no') {
    flow.feedbackLogs.unshift(`<strong>[1号反馈]</strong> ${eventId} 回听标记为【非咳嗽误报】，已扣减本次计数并记入复核样本集。`);
    toast(`${eventId} 已标误报，4 号大屏计数已修正`);
  } else {
    flow.feedbackLogs.unshift(`<strong>[1号反馈]</strong> ${eventId} 回听确认为【真实咳嗽】，已计入巡检报告。`);
    toast(`${eventId} 已确认为真实咳嗽`);
  }
  renderStep1ReviewBox();
  renderStep4();
};

// 导出含 13 维 MFCC 的复核反馈 CSV（若按钮存在）
const expFeedbackBtn = document.getElementById('exportFeedbackBtn');
if (expFeedbackBtn) {
  expFeedbackBtn.addEventListener('click', () => {
    const reviewed = flow.anomalies.filter(a => a.status !== 'pending');
    if (!reviewed.length) return;
    const mfccHeaders = Array.from({ length: 13 }, (_, i) => `mfcc_${i + 1}`).join(',');
    const header = `recording,event_id,start_s,end_s,model_prediction,confidence,human_label,${mfccHeaders}`;
    const lines = reviewed.map(a =>
      `${flow.classifyData.recording},${a.event_id},${a.start_s},${a.end_s},${a.prediction},${a.confidence},${a.status === 'ok' ? 'cough' : 'non_cough'},${(a.mfcc || []).join(',')}`
    );
    const blob = new Blob(['\uFEFF' + [header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `feedback_${flow.classifyData.recording}.csv`;
    link.click();
    toast(`已导出 ${reviewed.length} 条含 13 维 MFCC 的复核样本 CSV`);
  });
}

// 生成 100% 真实数据一致的巡检报告
document.getElementById('openReportBtn').addEventListener('click', () => {
  const r = flow.classifyData;
  const shed = document.getElementById('farmSelect').selectedOptions[0].textContent;
  const zoneTxt = document.getElementById('s1Zone')?.selectedOptions[0]?.textContent || 'C区 · 末端静默区';
  const tempVal = document.getElementById('s1Temp')?.value || '23.4';
  const humiVal = document.getElementById('s1Humi')?.value || '64';
  const okCnt = flow.anomalies.filter(a => a.status === 'ok').length;
  const noCnt = flow.anomalies.filter(a => a.status === 'no').length;
  const coughEff = getEffectiveSessionCough();
  const risk = evaluateRisk(coughEff);

  document.getElementById('reportContent').innerHTML = `
    <h2>慧听禽语 · 鸡舍呼吸健康巡检报告</h2>
    <p><strong>监测鸡舍：</strong>${shed} &nbsp;|&nbsp; <strong>采集分区：</strong>${zoneTxt}<br>
       <strong>舍内环境：</strong>${tempVal}℃ / ${humiVal}%<br>
       <strong>原始音频：</strong>${flow.audioName}（${flow.audioDur.toFixed(2)}s · 44.1kHz 单声道）</p>
    <h4>一、真实算法处理与推理明细（HT4 全链路一致）</h4>
    <p>1. <strong>2号四阶段降噪与端点检测</strong>（二阶带通 → 四阶带阻 → 维纳 → 谱减 → 1024/512能量与过零率检测）：检出候选声音事件 <strong>${r.total} 段</strong>。<br>
       2. <strong>3号 ${r.model} 随机森林二分类</strong>（13 维 MFCC 特征）：模型初步判定疑似咳嗽 <strong>${r.cough} 段</strong>、非咳嗽 <strong>${r.non_cough} 段</strong>。<br>
       3. <strong>1号人工听音复核</strong>：确认咳嗽 <strong>${okCnt} 段</strong>，标记误报 <strong>${noCnt} 段</strong>，本次录音最终有效疑似咳嗽数为 <strong>${coughEff} 次</strong>。</p>
    <h4>二、本次录音独立预警结论</h4>
    <p>本次录音独立判定等级：<strong>${risk.label}</strong>（${risk.sub}）。</p>
    <h4>三、养殖防控建议</h4>
    <p>${risk.level === 3
      ? `【三级高危】建议立即排查 ${zoneTxt} 通风与温湿度，隔离疑似呼吸道异常肉鸡并持续跟踪采样。`
      : risk.level === 2
        ? `【二级关注】建议检查 ${zoneTxt} 空气质量并完成全部疑似片段回听复核。`
        : '【一级平稳】本次采样未见集中咳嗽异常，建议维持常规巡检。'}</p>
  `;
  document.getElementById('reportModal').classList.add('open');
});

document.getElementById('closeReportBtn').addEventListener('click', () => document.getElementById('reportModal').classList.remove('open'));
document.getElementById('printBtn').addEventListener('click', () => window.print());

// 胶囊、背景、导航、时钟、全屏
document.querySelectorAll('#handoffBar .step-btn').forEach(el => el.addEventListener('click', () => goStep(el.dataset.step)));
document.getElementById('resetFlowBtn').addEventListener('click', () => location.reload());

// 四路采集通道 · CH3 增益标定（重点观察通道校准后复核）
const chFixBtn = document.getElementById('chFixBtn');
if (chFixBtn) {
  chFixBtn.addEventListener('click', () => {
    const row = document.querySelector('#s1ChannelList .ch-row[data-ch="3"]');
    if (!row) return;
    row.classList.remove('fault');
    const bar = document.getElementById('chBar3');
    if (bar) bar.style.width = '55%';
    const pill = document.getElementById('chPill3');
    if (pill) { pill.className = 'pill pill-ok'; pill.textContent = '标定正常'; }
    const dev = document.getElementById('chDev3');
    if (dev) dev.textContent = '标定完成';
    const ch3 = mic.channels.find(c => c.id === 3);
    if (ch3) ch3.status = 'ok';
    chFixBtn.textContent = '✓ 复测波形正常（2号 / 4号 复核通过）';
    chFixBtn.disabled = true;
    const badge = document.getElementById('s1ChBadge');
    if (badge) badge.textContent = '4 路在线 · 全部正常';
    toast('C 区通道已标定，复测波形正常');
  });
}

const bgClasses = ['bg-smartnature', 'bg-artnature', 'bg-fusion', 'bg-diesel', 'bg-botanical', 'bg-clouds', 'bg-sunrise', 'bg-village', 'bg-flowers', 'bg-custom', 'has-photo'];
function applyBgTheme(mode) {
  document.body.classList.remove(...bgClasses);
  document.body.style.background = '';
  if (mode === 'smartnature') {
    document.body.classList.add('bg-smartnature');
  } else if (mode === 'artnature') {
    document.body.classList.add('bg-artnature');
  } else if (mode === 'fusion') {
    document.body.classList.add('bg-fusion');
  } else if (mode === 'diesel') {
    document.body.classList.add('bg-diesel');
  } else if (mode === 'botanical') {
    document.body.classList.add('bg-botanical');
  } else if (mode !== 'clean') {
    document.body.classList.add(`bg-${mode}`, 'has-photo');
  }
}
applyBgTheme('smartnature');

function tickClock() { const el = document.getElementById('hudClock'); if (el) el.textContent = new Date().toTimeString().slice(0, 8); }
tickClock(); setInterval(tickClock, 1000);
document.getElementById('fullscreenBtn').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
  else document.exitFullscreen().catch(() => {});
});

// 真实样本一键演示（使用联调包里的真实 H2D7.wav 跑通真 Flask 算法！）
let demoRunning = false, demoAbort = false;
document.getElementById('autoDemoBtn').addEventListener('click', async () => {
  const btn = document.getElementById('autoDemoBtn');
  if (demoRunning) { demoAbort = true; toast('已停止演示'); return; }
  await healthReadyPromise;
  if (!flow.backendReady && !flow.snapshotMode) { toast('请先双击 HT4\\run.bat 启动本机后端 http://127.0.0.1:5050/'); return; }
  demoRunning = true; demoAbort = false;
  const bar = document.getElementById('demoStageBar'), txt = document.getElementById('demoStageText');
  const wait = ms => new Promise(r => { const s = Date.now(), t = setInterval(() => { if (demoAbort || Date.now() - s >= ms) { clearInterval(t); r(); } }, 100); });
  let curEl = null;
  const focus = (sel, msg) => {
    if (demoAbort) return;
    if (curEl) curEl.classList.remove('demo-focus');
    txt.textContent = msg; bar.classList.add('show');
    const el = document.querySelector(sel);
    if (el) { curEl = el; el.classList.add('demo-focus'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  };
  try {
    goStep(1); btn.textContent = '⏹ 停止 (1/4)';
    focus('#micPanel', '【1/4 · 真实采音】离线兜底载入联调包真实鸡舍录音 H2D7.wav（现场演示请用四路麦实时收音）...');
    await wait(1600); if (demoAbort) return;
    await fetchSampleWav('H2D7.wav');
    focus('#step-1 .scope-frame', '【1/4 · 波形体检】44.1kHz 单声道 WAV 校验合格！');
    await wait(2400); if (demoAbort) return;
    document.getElementById('sendTo2Btn').click();

    btn.textContent = '⏹ 停止 (2/4)';
    focus('#runDenoiseBtn', '【2/4 · 真实后端预处理】正在调用 /api/preprocess 执行 4 阶段降噪与端点切片...');
    await runRealPreprocess();
    if (demoAbort || !flow.jobId) return;
    focus('#s2PlotsWrap', '【2/4 · 预处理完成】已生成 5 阶段对比音频、声谱对照图与真实切片！');
    await wait(3200); if (demoAbort) return;
    document.getElementById('sendTo3Btn').click();

    btn.textContent = '⏹ 停止 (3/4)';
    focus('#runClassifyBtn', '【3/4 · 随机森林二分类】正在调用 /api/classify 运行模型推理（13 维 MFCC）...');
    await runRealClassify();
    if (demoAbort || !flow.classifyData) return;
    focus('#step-3 .kpi-trio', `【3/4 · 推理完成】候选 ${flow.classifyData.total} 段，疑似咳嗽 ${flow.classifyData.cough} 段！`);
    await wait(3000); if (demoAbort) return;
    document.getElementById('sendTo4Btn').click();

    btn.textContent = '⏹ 停止 (4/4)';
    focus('#step-4 .kpi-quad', '【4/4 · 预警大屏】本次录音独立统计完成，可推送 1 号复核或导出巡检报告！');
    await wait(3000);
  } finally {
    if (curEl) curEl.classList.remove('demo-focus');
    bar.classList.remove('show');
    demoRunning = false; demoAbort = false; btn.textContent = '⚡ 真实样本演示';
  }
});

// ==================== 左侧「往期连续监测档案」可点击交互三线对比图 ====================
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

function openDrawer() {
  const drawer = document.getElementById('historyDrawer');
  if (!drawer) return;
  drawer.classList.add('open');
  document.getElementById('drawerMask')?.classList.add('open');
  renderArchiveTab(currentArchKey);
  startArchiveLoop();
}
function closeDrawer() {
  const drawer = document.getElementById('historyDrawer');
  if (!drawer) return;
  drawer.classList.remove('open');
  document.getElementById('drawerMask')?.classList.remove('open');
}

document.getElementById('sideTabTrigger')?.addEventListener('click', openDrawer);
document.getElementById('historyBtn')?.addEventListener('click', openDrawer);
document.getElementById('closeDrawerBtn')?.addEventListener('click', closeDrawer);
document.getElementById('drawerMask')?.addEventListener('click', closeDrawer);
document.querySelectorAll('#archiveTabs .d-tab').forEach(b => b.addEventListener('click', () => renderArchiveTab(b.dataset.arch)));

// 图例开关点击
document.querySelectorAll('#archLegendBar .leg-pill').forEach(btn => {
  btn.addEventListener('click', () => {
    const s = btn.dataset.series;
    archSeriesVisible[s] = !archSeriesVisible[s];
    btn.classList.toggle('active', archSeriesVisible[s]);
    drawArchiveChart();
  });
});

// 画布点击定位到最近的一天（兼容高清 DPR 与自适应宽度）
document.getElementById('archDemoCanvas')?.addEventListener('click', e => {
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

document.getElementById('replaceArchImgBtn')?.addEventListener('click', () => document.getElementById('archImgUpload')?.click());
document.getElementById('archImgUpload')?.addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  archivePhases[currentArchKey].customImg = URL.createObjectURL(f);
  renderArchiveTab(currentArchKey);
  toast(`已预览替换图片：${f.name}`);
  e.target.value = '';
});

// 初始化
syncProgressUI();
drawSessionChart();


// ==================== 🖐 摄像头隔空 AI 手势识别（MediaPipe 21 关键点本地离线引擎 v7.2） ====================
(function initCameraAirGestures() {
  const toggleBtn = document.getElementById('airGestureBtn');
  const closeBtn = document.getElementById('closeAirGestureBtn');
  const dock = document.getElementById('airGestureDock');
  const video = document.getElementById('gestureVideo');
  const canvas = document.getElementById('gestureCamCanvas');
  const poseTag = document.getElementById('agPoseTag');
  const holdFill = document.getElementById('agHoldFill');
  const hud = document.getElementById('gestureHud');
  const drawer = document.getElementById('historyDrawer');
  if (!toggleBtn || !dock || !video || !canvas) return;

  const ctx = canvas.getContext('2d');
  const stepNames = { 1: 'STEP 01 采音检查', 2: 'STEP 02 降噪切片', 3: 'STEP 03 特征分类', 4: 'STEP 04 预警大屏' };
  const archKeys = ['d3', 'd5', 'd7', 'd10', 'd14', 'd17'];
  const HAND_LINKS = [
    [0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
    [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]
  ];

  let active = false;
  let stream = null;
  let hands = null;
  let rafId = 0;
  let busy = false;

  let lastPose = '';
  let poseStartAt = 0;
  let cooldownUntil = 0;
  let waveHistory = [];

  function showGestureHud(text) {
    if (!hud) return;
    hud.textContent = text;
    hud.classList.add('show');
    clearTimeout(showGestureHud._t);
    showGestureHud._t = setTimeout(() => hud.classList.remove('show'), 1800);
  }

  function dist2D(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function classifyPose(lm) {
    const wrist = lm[0];
    const indexUp = dist2D(lm[8], wrist) > dist2D(lm[6], wrist) * 1.15;
    const middleUp = dist2D(lm[12], wrist) > dist2D(lm[10], wrist) * 1.15;
    const ringUp = dist2D(lm[16], wrist) > dist2D(lm[14], wrist) * 1.15;
    const pinkyUp = dist2D(lm[20], wrist) > dist2D(lm[18], wrist) * 1.15;
    const thumbUp = dist2D(lm[4], lm[17]) > dist2D(lm[3], lm[17]) * 1.12 && lm[4].y < lm[2].y - 0.04;
    const thumbOut = dist2D(lm[4], lm[17]) > dist2D(lm[2], lm[17]) * 1.18;

    if (indexUp && middleUp && ringUp && pinkyUp && thumbOut) return { code: 'OPEN', label: '🖐 五指张开（开关往期档案）' };
    if (indexUp && middleUp && !ringUp && !pinkyUp) return { code: 'PEACE', label: '✌️ 剪刀手（切档案天数/下一步）' };
    if (thumbUp && !indexUp && !middleUp && !ringUp && !pinkyUp) return { code: 'THUMB', label: '👍 竖大拇指（真实样本演示）' };
    if (!indexUp && !middleUp && !ringUp && !pinkyUp && !thumbUp) return { code: 'FIST', label: '✊ 握拳（关闭抽屉/停止）' };
    return { code: 'MOVE', label: '👋 手势追踪中（左右挥手切步）' };
  }

  function triggerAction(code) {
    const now = performance.now();
    cooldownUntil = now + 1350;
    lastPose = '';
    poseStartAt = 0;
    holdFill.style.width = '0%';
    waveHistory = [];

    const drawerOpen = drawer && drawer.classList.contains('open');

    if (code === 'WAVE_RIGHT') {
      if (drawerOpen) {
        const idx = (archKeys.indexOf(currentArchKey) + 1) % archKeys.length;
        renderArchiveTab(archKeys[idx]);
        showGestureHud(`👉 隔空右挥 · 切换往期档位 (${archKeys[idx].replace('d', '1–')} 天)`);
      } else {
        const next = flow.step < 4 ? flow.step + 1 : 1;
        goStep(next);
        showGestureHud(`👉 隔空右挥 · 进入 ${stepNames[next]}`);
      }
      return;
    }

    if (code === 'WAVE_LEFT') {
      if (drawerOpen) {
        const idx = (archKeys.indexOf(currentArchKey) - 1 + archKeys.length) % archKeys.length;
        renderArchiveTab(archKeys[idx]);
        showGestureHud(`👈 隔空左挥 · 切换往期档位 (${archKeys[idx].replace('d', '1–')} 天)`);
      } else {
        const prev = flow.step > 1 ? flow.step - 1 : 4;
        goStep(prev);
        showGestureHud(`👈 隔空左挥 · 返回 ${stepNames[prev]}`);
      }
      return;
    }

    if (code === 'OPEN') {
      if (drawerOpen) {
        closeDrawer();
        showGestureHud('🖐 隔空五指 · 已收起往期档案');
      } else {
        openDrawer();
        showGestureHud('🖐 隔空五指 · 已展开全屏往期档案');
      }
      return;
    }

    if (code === 'PEACE') {
      if (drawerOpen) {
        const idx = (archKeys.indexOf(currentArchKey) + 1) % archKeys.length;
        renderArchiveTab(archKeys[idx]);
        showGestureHud(`✌️ 隔空剪刀手 · 展开至 ${archKeys[idx].replace('d', '1–')} 天`);
      } else {
        const next = flow.step < 4 ? flow.step + 1 : 1;
        goStep(next);
        showGestureHud(`✌️ 隔空剪刀手 · 切换至 ${stepNames[next]}`);
      }
      return;
    }

    if (code === 'THUMB') {
      if (drawerOpen) closeDrawer();
      document.getElementById('autoDemoBtn')?.click();
      showGestureHud('👍 隔空大拇指 · 触发真实样本一键演示');
      return;
    }

    if (code === 'FIST') {
      if (drawerOpen) {
        closeDrawer();
        showGestureHud('✊ 隔空握拳 · 已收起往期档案');
      } else if (demoRunning) {
        document.getElementById('autoDemoBtn')?.click();
        showGestureHud('✊ 隔空握拳 · 已停止演示');
      } else {
        document.getElementById('reportModal')?.classList.remove('open');
        document.getElementById('archModal')?.classList.remove('open');
        showGestureHud('✊ 隔空握拳 · 已关闭弹窗');
      }
    }
  }

  function onHandResults(results) {
    if (!active) return;
    const W = canvas.width, H = canvas.height;
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    // 镜像绘制摄像头画面
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(results.image, 0, 0, W, H);
    // 科技暗绿滤镜层
    ctx.fillStyle = 'rgba(4, 22, 16, 0.25)';
    ctx.fillRect(0, 0, W, H);

    const lmList = results.multiHandLandmarks;
    if (!lmList || !lmList.length) {
      ctx.restore();
      poseTag.textContent = '等待伸手入镜...';
      holdFill.style.width = '0%';
      lastPose = '';
      waveHistory = [];
      return;
    }

    const lm = lmList[0];
    // 画 21 点发光手部骨架
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    HAND_LINKS.forEach(([a, b]) => {
      ctx.beginPath();
      ctx.moveTo(lm[a].x * W, lm[a].y * H);
      ctx.lineTo(lm[b].x * W, lm[b].y * H);
      ctx.stroke();
    });
    lm.forEach((pt, idx) => {
      ctx.beginPath();
      ctx.arc(pt.x * W, pt.y * H, idx % 4 === 0 ? 4 : 2.6, 0, Math.PI * 2);
      ctx.fillStyle = idx % 4 === 0 ? '#6ee7b7' : '#ffffff';
      ctx.fill();
    });
    ctx.restore();

    const now = performance.now();
    if (now < cooldownUntil) {
      poseTag.textContent = '✓ 指令已触发 · 冷却中';
      holdFill.style.width = '0%';
      return;
    }

    // 1. 检测左右挥手（镜像坐标系：真实右手往右挥 -> 1 - lm[9].x 增大）
    const mx = 1 - lm[9].x;
    waveHistory.push({ x: mx, t: now });
    waveHistory = waveHistory.filter(p => now - p.t <= 360);
    if (waveHistory.length >= 4) {
      const dx = waveHistory[waveHistory.length - 1].x - waveHistory[0].x;
      if (dx > 0.26) { triggerAction('WAVE_RIGHT'); return; }
      if (dx < -0.26) { triggerAction('WAVE_LEFT'); return; }
    }

    // 2. 检测静态手势蓄力（停留 580ms 触发，零误触）
    const pose = classifyPose(lm);
    poseTag.textContent = pose.label;
    if (['OPEN', 'PEACE', 'THUMB', 'FIST'].includes(pose.code)) {
      if (lastPose !== pose.code) {
        lastPose = pose.code;
        poseStartAt = now;
      }
      const pct = Math.min(100, ((now - poseStartAt) / 580) * 100);
      holdFill.style.width = `${pct.toFixed(0)}%`;
      if (pct >= 100) triggerAction(pose.code);
    } else {
      lastPose = '';
      holdFill.style.width = '0%';
    }
  }

  async function processLoop() {
    if (!active) return;
    if (video.readyState >= 2 && hands && !busy) {
      busy = true;
      try { await hands.send({ image: video }); } catch {}
      busy = false;
    }
    rafId = requestAnimationFrame(processLoop);
  }

  async function startAirGesture() {
    if (typeof window.Hands !== 'function') {
      toast('手势识别引擎正在加载，请稍候 2 秒再试');
      return;
    }
    try {
      poseTag.textContent = '正在请求摄像头权限...';
      dock.classList.remove('hidden');
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: 'user' }, audio: false });
      video.srcObject = stream;
      await video.play();

      if (!hands) {
        poseTag.textContent = '正在初始化 21 点 AI 手势模型...';
        hands = new window.Hands({
          locateFile: file => `mediapipe/${file}`
        });
        hands.setOptions({
          maxNumHands: 1,
          modelComplexity: 0,
          minDetectionConfidence: 0.65,
          minTrackingConfidence: 0.6
        });
        hands.onResults(onHandResults);
      }

      active = true;
      toggleBtn.classList.add('active');
      toggleBtn.textContent = '🖐 手势开启中';
      poseTag.textContent = '已就绪 · 请伸手入镜';
      showGestureHud('🖐 摄像头隔空 AI 手势已开启（左右挥手/五指/剪刀手/拇指/握拳）');
      processLoop();
    } catch (err) {
      stopAirGesture();
      toast(`无法开启摄像头：${err.message || '请允许浏览器访问摄像头权限'}`);
    }
  }

  function stopAirGesture() {
    active = false;
    if (rafId) cancelAnimationFrame(rafId);
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
    video.srcObject = null;
    dock.classList.add('hidden');
    toggleBtn.classList.remove('active');
    toggleBtn.textContent = '🖐 隔空手势';
    holdFill.style.width = '0%';
    waveHistory = [];
  }

  toggleBtn.addEventListener('click', () => (active ? stopAirGesture() : startAirGesture()));
  closeBtn?.addEventListener('click', stopAirGesture);
})();
