// ==================== 纯浏览器端 HT4 真实算法引擎 (rf_final 100棵树 + 13维MFCC + 滤波/谱减/双门限) ====================
window.BrowserEngine = (() => {
  let rfModel = null;

  async function loadModel() {
    if (rfModel) return rfModel;
    const res = await fetch('rf_final.json');
    if (!res.ok) throw new Error('无法加载浏览器端 rf_final.json 模型文件');
    rfModel = await res.json();
    return rfModel;
  }

  // Radix-2 Cooley-Tukey FFT（原地计算，N 必须为 2 的幂，如 512 / 2048）
  function fft(re, im, invert = false) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (2 * Math.PI / len) * (invert ? 1 : -1);
      const wlenRe = Math.cos(ang), wlenIm = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let wRe = 1, wIm = 0;
        const half = len >> 1;
        for (let j = 0; j < half; j++) {
          const uRe = re[i + j], uIm = im[i + j];
          const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
          const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
          re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
          re[i + j + half] = uRe - vRe; im[i + j + half] = uIm - vIm;
          const nextRe = wRe * wlenRe - wIm * wlenIm;
          wIm = wRe * wlenIm + wIm * wlenRe;
          wRe = nextRe;
        }
      }
    }
    if (invert) {
      for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
    }
  }

  // Float32Array 编码为可播放的标准 16-bit PCM WAV Blob URL
  function encodeWavUrl(samples, sr = 44100) {
    const len = samples.length;
    const buf = new ArrayBuffer(44 + len * 2);
    const dv = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF'); dv.setUint32(4, 36 + len * 2, true);
    writeStr(8, 'WAVE'); writeStr(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true);
    dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    writeStr(36, 'data'); dv.setUint32(40, len * 2, true);
    for (let i = 0; i < len; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  // 自动重采样到 44100Hz 单声道 Float32Array
  async function toMono44100(audioBuffer) {
    const targetSr = 44100;
    const targetLen = Math.min(targetSr * 60, Math.round(audioBuffer.duration * targetSr));
    const off = new OfflineAudioContext(1, targetLen, targetSr);
    const src = off.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(off.destination);
    src.start();
    const rendered = await off.startRendering();
    return rendered.getChannelData(0);
  }

  // 浏览器端带通(1000-6000Hz) / 带阻(1500-6000Hz)
  async function applyBiquadStage(samples, sr, stageType) {
    const off = new OfflineAudioContext(1, samples.length, sr);
    const buf = off.createBuffer(1, samples.length, sr);
    buf.getChannelData(0).set(samples);
    const src = off.createBufferSource();
    src.buffer = buf;
    if (stageType === 'bandpass') {
      const hp = off.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1000; hp.Q.value = 0.707;
      const lp = off.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6000; lp.Q.value = 0.707;
      src.connect(hp).connect(lp).connect(off.destination);
    } else {
      const notch = off.createBiquadFilter(); notch.type = 'notch'; notch.frequency.value = 3000; notch.Q.value = 0.65;
      src.connect(notch).connect(off.destination);
    }
    src.start();
    const r = await off.startRendering();
    return r.getChannelData(0);
  }

  // STFT 谱减法（512 窗长 / 256 步长，前 1 秒估计背景幅度谱）
  function spectralSubtract(x, sr) {
    const N = 512, hop = 256, nBins = N / 2 + 1;
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

    // 用前 1 秒估计噪声幅度谱
    const noiseMag = new Float64Array(nBins);
    const noiseEnd = Math.min(x.length, sr);
    let nFrames = 0;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let pos = 0; pos + N <= noiseEnd; pos += hop) {
      for (let i = 0; i < N; i++) { re[i] = x[pos + i] * win[i]; im[i] = 0; }
      fft(re, im, false);
      for (let k = 0; k < nBins; k++) noiseMag[k] += Math.hypot(re[k], im[k]);
      nFrames++;
    }
    if (nFrames > 0) for (let k = 0; k < nBins; k++) noiseMag[k] /= nFrames;

    // 逐帧谱减并重叠相加
    const out = new Float32Array(x.length);
    const wAcc = new Float32Array(x.length);
    for (let pos = 0; pos + N <= x.length; pos += hop) {
      for (let i = 0; i < N; i++) { re[i] = x[pos + i] * win[i]; im[i] = 0; }
      fft(re, im, false);
      for (let k = 0; k < nBins; k++) {
        const mag = Math.hypot(re[k], im[k]);
        const cleanMag = Math.max(mag - noiseMag[k], 0);
        const ratio = mag > 1e-12 ? cleanMag / mag : 0;
        re[k] *= ratio; im[k] *= ratio;
        if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      }
      fft(re, im, true);
      for (let i = 0; i < N; i++) {
        out[pos + i] += re[i] * win[i];
        wAcc[pos + i] += win[i] * win[i];
      }
    }
    for (let i = 0; i < x.length; i++) out[i] = wAcc[i] > 1e-8 ? out[i] / wAcc[i] : x[i];
    return out;
  }

  // 严格复现 endpoint.py：帧长1024、步长512、均值 0.5/0.2 双门限 + 过零率
  function detectEndpointsHT4(y, sr) {
    const frameSize = 1024, hop = 512;
    const energy = [], zcr = [];
    for (let i = 0; i < y.length; i += hop) {
      const end = Math.min(y.length, i + frameSize);
      const len = end - i;
      let e = 0, c = 0;
      for (let j = i; j < end; j++) {
        e += y[j] * y[j];
        if (j > i) {
          const s1 = y[j] > 0 ? 1 : y[j] < 0 ? -1 : 0;
          const s0 = y[j - 1] > 0 ? 1 : y[j - 1] < 0 ? -1 : 0;
          c += Math.abs(s1 - s0) / 2;
        }
      }
      energy.push(e);
      zcr.push(len < 2 ? 0 : c / len);
    }
    const eMean = energy.reduce((a, b) => a + b, 0) / Math.max(1, energy.length);
    const zMean = zcr.reduce((a, b) => a + b, 0) / Math.max(1, zcr.length);
    const hi = eMean * 0.5, lo = eMean * 0.2;

    const pairs = [];
    let isEvent = false, start = 0;
    for (let i = 0; i < energy.length; i++) {
      if (energy[i] > hi && !isEvent) { start = i; isEvent = true; }
      else if (energy[i] < lo && zcr[i] < zMean && isEvent) { pairs.push([start, i]); isEvent = false; }
    }
    if (isEvent) pairs.push([start, energy.length - 1]);
    return {
      events: pairs.filter(([i, j]) => j > i).map(([i, j]) => [i * hop, Math.min(y.length, j * hop)]),
      energy, zcr, hi, lo
    };
  }

  // 生成前端 Canvas 图表 DataURL（声谱对比图 & 前6秒端点检测图）
  function renderPlotsDataUrls(raw, clean, sr, det) {
    // 1. 前6秒波形对比图
    const c1 = document.createElement('canvas'); c1.width = 900; c1.height = 240;
    const g1 = c1.getContext('2d');
    g1.fillStyle = '#0c221c'; g1.fillRect(0, 0, 900, 240);
    const drawHalf = (sig, yOff, col, title) => {
      const maxS = Math.min(sig.length, sr * 10);
      const step = Math.max(1, Math.floor(maxS / 860));
      let pk = 1e-6;
      for (let i = 0; i < maxS; i += 16) pk = Math.max(pk, Math.abs(sig[i]));
      g1.strokeStyle = col; g1.beginPath();
      for (let x = 0; x < 860; x++) {
        let mn = 1, mx = -1;
        for (let j = x * step; j < (x + 1) * step && j < maxS; j++) {
          if (sig[j] < mn) mn = sig[j]; if (sig[j] > mx) mx = sig[j];
        }
        g1.moveTo(20 + x, yOff + 56 - (mx / pk) * 44);
        g1.lineTo(20 + x, yOff + 56 - (mn / pk) * 44);
      }
      g1.stroke();
      g1.fillStyle = '#d1fae5'; g1.font = 'bold 12px sans-serif'; g1.fillText(title, 20, yOff + 16);
    };
    drawHalf(raw, 4, '#94a3b8', '00 输入原始波形（前10秒）');
    drawHalf(clean, 122, '#34d399', '04 滤波 + 谱减法降噪后波形（前10秒）');

    // 2. 前6秒能量与双门限端点检测图
    const c2 = document.createElement('canvas'); c2.width = 900; c2.height = 200;
    const g2 = c2.getContext('2d');
    g2.fillStyle = '#0c221c'; g2.fillRect(0, 0, 900, 200);
    const frames6s = Math.min(det.energy.length, Math.ceil((sr * 6) / 512));
    const maxE = Math.max(det.hi * 2, ...det.energy.slice(0, frames6s), 1e-8);
    // 高亮事件区域
    det.events.forEach(([s, e]) => {
      if (s > sr * 6) return;
      const x0 = 20 + (s / (sr * 6)) * 860;
      const x1 = 20 + (Math.min(e, sr * 6) / (sr * 6)) * 860;
      g2.fillStyle = 'rgba(250, 204, 21, 0.25)';
      g2.fillRect(x0, 24, Math.max(2, x1 - x0), 152);
    });
    // 能量曲线
    g2.strokeStyle = '#38bdf8'; g2.lineWidth = 1.5; g2.beginPath();
    for (let i = 0; i < frames6s; i++) {
      const x = 20 + (i / Math.max(1, frames6s - 1)) * 860;
      const y = 176 - (det.energy[i] / maxE) * 146;
      i === 0 ? g2.moveTo(x, y) : g2.lineTo(x, y);
    }
    g2.stroke();
    // 高低门限线
    const yHi = 176 - (det.hi / maxE) * 146, yLo = 176 - (det.lo / maxE) * 146;
    g2.setLineDash([5, 4]);
    g2.strokeStyle = '#f87171'; g2.beginPath(); g2.moveTo(20, yHi); g2.lineTo(880, yHi); g2.stroke();
    g2.strokeStyle = '#fbbf24'; g2.beginPath(); g2.moveTo(20, yLo); g2.lineTo(880, yLo); g2.stroke();
    g2.setLineDash([]);
    g2.fillStyle = '#ecfdf5'; g2.font = 'bold 12px sans-serif';
    g2.fillText('前 6 秒短时能量曲线与高低双门限（红线=0.5均值，黄线=0.2均值）', 20, 18);

    return { compare: c1.toDataURL('image/png'), endpoints: c2.toDataURL('image/png') };
  }

  // 100% 复现 classifier.py：13维 MFCC 均值 + 100棵树 rf_final 推理
  function extractMfcc13(sliceSamples, model) {
    const N = 2048, hop = 512, nBins = 1025, nMels = 128;
    const pad = 1024;
    const padded = new Float32Array(sliceSamples.length + pad * 2);
    padded.set(sliceSamples, pad);

    const win = model.window;
    const melMat = model.mel;
    const framesMel = [];
    const re = new Float64Array(N), im = new Float64Array(N);
    let globalMaxDb = -Infinity;

    for (let pos = 0; pos + N <= padded.length; pos += hop) {
      for (let i = 0; i < N; i++) { re[i] = padded[pos + i] * win[i]; im[i] = 0; }
      fft(re, im, false);
      const pow = new Float64Array(nBins);
      for (let k = 0; k < nBins; k++) pow[k] = re[k] * re[k] + im[k] * im[k];

      const melFrame = new Float64Array(nMels);
      for (let m = 0; m < nMels; m++) {
        const row = melMat[m];
        let sum = 0;
        for (let k = 0; k < nBins; k++) {
          const w = row[k];
          if (w !== 0) sum += w * pow[k];
        }
        const db = 10 * Math.log10(Math.max(sum, 1e-10));
        melFrame[m] = db;
        if (db > globalMaxDb) globalMaxDb = db;
      }
      framesMel.push(melFrame);
    }

    const floorDb = globalMaxDb - 80;
    const mfccSum = new Float64Array(13);
    const scale0 = Math.sqrt(1 / nMels);
    const scaleK = Math.sqrt(2 / nMels);

    // 正交 DCT-II（type=2, norm='ortho'），仅计算前 13 维
    for (let f = 0; f < framesMel.length; f++) {
      const mf = framesMel[f];
      for (let m = 0; m < nMels; m++) if (mf[m] < floorDb) mf[m] = floorDb;
      for (let k = 0; k < 13; k++) {
        let s = 0;
        for (let m = 0; m < nMels; m++) {
          s += mf[m] * Math.cos((Math.PI * k * (2 * m + 1)) / (2 * nMels));
        }
        mfccSum[k] += s * (k === 0 ? scale0 : scaleK);
      }
    }
    const out = new Array(13);
    const cnt = Math.max(1, framesMel.length);
    for (let k = 0; k < 13; k++) out[k] = mfccSum[k] / cnt;
    return out;
  }

  function predictRfFinal(mfcc13, model) {
    const x = mfcc13.map((v, i) => (v - model.mean[i]) / model.scale[i]);
    const roots = model.roots, col = model.col, cut = model.cut, left = model.left, right = model.right, prob = model.prob;
    let pSum = 0;
    for (let t = 0; t < roots.length; t++) {
      let node = roots[t];
      while (col[node] >= 0) {
        node = x[col[node]] <= cut[node] ? left[node] : right[node];
      }
      pSum += prob[node];
    }
    const p = pSum / roots.length;
    return p > 0.5 ? { prediction: 'cough', confidence: Number(p.toFixed(4)) } : { prediction: 'non_cough', confidence: Number((1 - p).toFixed(4)) };
  }

  async function runPreprocess(audioBuffer, fileName) {
    const sr = 44100;
    const stem = fileName.replace(/\.[^.]+$/, '') || 'audio';
    const x = await toMono44100(audioBuffer);
    const a = await applyBiquadStage(x, sr, 'bandpass');
    const b = await applyBiquadStage(a, sr, 'bandstop');
    const y = spectralSubtract(b, sr);

    const det = detectEndpointsHT4(y, sr);
    const plots = renderPlotsDataUrls(x, y, sr, det);

    const events = det.events.map(([s, e], idx) => {
      const eid = `${stem}_${String(idx + 1).padStart(4, '0')}`;
      const slice = y.subarray(s, e);
      return {
        event_id: eid,
        start_s: Number((s / sr).toFixed(6)),
        end_s: Number((e / sr).toFixed(6)),
        filename: `${eid}.wav`,
        audio: encodeWavUrl(slice, sr),
        _samples: slice
      };
    });

    const segCsv = '\uFEFFevent_id,start_s,end_s,filename\n' + events.map(e => `${e.event_id},${e.start_s},${e.end_s},${e.filename}`).join('\n');
    const segUrl = URL.createObjectURL(new Blob([segCsv], { type: 'text/csv;charset=utf-8;' }));

    const inputUrl = encodeWavUrl(x, sr);
    const bpUrl = encodeWavUrl(a, sr);
    const bsUrl = encodeWavUrl(b, sr);
    const subUrl = encodeWavUrl(y, sr);

    return {
      job_id: 'browser_' + Date.now(),
      recording: stem,
      duration: x.length / sr,
      count: events.length,
      events,
      stages: [inputUrl, bpUrl, bsUrl, subUrl, subUrl],
      compare: plots.compare,
      endpoints: plots.endpoints,
      segments: segUrl,
      package: segUrl,
      _isBrowser: true
    };
  }

  async function runClassify(preprocessData) {
    const model = await loadModel();
    const outEvents = preprocessData.events.map(ev => {
      const mfcc = extractMfcc13(ev._samples, model);
      const res = predictRfFinal(mfcc, model);
      return {
        event_id: ev.event_id,
        start_s: ev.start_s,
        end_s: ev.end_s,
        filename: ev.filename,
        audio: ev.audio,
        prediction: res.prediction,
        confidence: res.confidence,
        mfcc
      };
    });
    const cough = outEvents.filter(e => e.prediction === 'cough').length;
    const header = 'recording,event_id,start_s,end_s,filename,prediction,confidence,' + Array.from({ length: 13 }, (_, i) => `mfcc_${i + 1}`).join(',');
    const csvBody = '\uFEFF' + [header, ...outEvents.map(e => `${preprocessData.recording},${e.event_id},${e.start_s},${e.end_s},${e.filename},${e.prediction},${e.confidence},${e.mfcc.map(v => v.toFixed(4)).join(',')}`)].join('\n');
    const csvUrl = URL.createObjectURL(new Blob([csvBody], { type: 'text/csv;charset=utf-8;' }));
    return {
      job_id: preprocessData.job_id,
      recording: preprocessData.recording,
      model: 'rf_final (浏览器实算)',
      total: outEvents.length,
      cough,
      non_cough: outEvents.length - cough,
      events: outEvents,
      csv: csvUrl
    };
  }

  return { loadModel, runPreprocess, runClassify };
})();
