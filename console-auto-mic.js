(() => {
  const $ = (id) => document.getElementById(id);
  let micStream = null;
  let audioCtx = null;
  let analyser = null;
  let micArmed = false;
  let autoTriggered = false;
  let aboveFrames = 0;

  function drawCsDonut(norm, cough) {
    const cv = $('csDonutCanvas');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, r = 50, lw = 14;
    ctx.clearRect(0, 0, W, H);
    const tot = Math.max(1, norm + cough);
    const cf = cough / tot, nf = 1 - cf, st = -Math.PI / 2;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(187,197,160,0.16)'; ctx.lineWidth = lw; ctx.stroke();
    if (nf > 0) {
      ctx.beginPath(); ctx.arc(cx, cy, r, st, st + Math.PI * 2 * nf);
      ctx.strokeStyle = '#22c55e'; ctx.lineWidth = lw; ctx.stroke();
    }
    if (cf > 0) {
      ctx.beginPath(); ctx.arc(cx, cy, r, st + Math.PI * 2 * nf, st + Math.PI * 2);
      ctx.strokeStyle = '#f87171'; ctx.lineWidth = lw; ctx.stroke();
    }
    if ($('csDonutNum')) $('csDonutNum').textContent = cough > 0 ? `${cough}/${norm + cough}` : `${Math.round(nf * 100)}%`;
    if ($('csDonutLbl')) $('csDonutLbl').textContent = cough > 0 ? '异常占比' : '平稳率';
  }

  function syncConsoleDeck() {
    let p = { stage: 0, data: {} };
    try {
      const raw = localStorage.getItem('ht_cc_pipeline');
      if (raw) p = JSON.parse(raw);
    } catch {}
    const st = Number(p.stage || 0);
    const d = p.data || {};
    const deck = $('consoleSummaryDeck');

    // 当开始采音（声卡检测到声音自动触发）或已有监测数据时自动显示！
    if (deck) {
      deck.classList.toggle('hidden', !autoTriggered && st === 0);
    }

    const total = st >= 3 ? Number(d.total || d.count || 0) : st === 2 ? Number(d.count || 0) : 0;
    const cough = st >= 3 ? Number(d.cough || 0) : 0;
    const norm = st >= 3 ? Number(d.non_cough != null ? d.non_cough : Math.max(0, total - cough)) : Math.max(0, total - cough);
    const zCode = d.zone_code || 'C';

    const vBox = $('csVerdictBox'), vTitle = $('csVerdictTitle'), vDesc = $('csVerdictDesc');
    if (vBox && vTitle && vDesc) {
      vBox.classList.toggle('is-alert', st >= 3 && cough >= 5);
      if (st >= 3 && cough >= 5) {
        vTitle.textContent = `${zCode}区发现疑似病鸡 · 本次检出 ${cough} 段疑似咳嗽异常`;
        vDesc.textContent = `${d.shed || 'S03'} 肉鸡舍 ${zCode}区咳嗽频次达到预警阈值，请优先核查并隔离异常鸡只！`;
      } else if (st === 2) {
        vTitle.textContent = `已完成四阶段降噪与端点切片（共 ${total} 段）`;
        vDesc.textContent = '正在等待随机森林声纹分类结果同步。';
      } else if (st >= 3 && cough > 0) {
        vTitle.textContent = `${zCode}区检出 ${cough} 段零星咳嗽 · 建议巡舍留意`;
        vDesc.textContent = '尚未达到高风险阈值，建议巡检时顺带观察鸡群状态。';
      } else if (autoTriggered || st === 1) {
        vTitle.textContent = '🎙️ 麦克风声卡已接入声音 · 正在自动实时采音监测';
        vDesc.textContent = '无需手动点击第一步，系统已自动捕获声卡输入信号并同步至监测看板。';
      } else {
        vTitle.textContent = '本次监测未发现明显咳嗽异常';
        vDesc.textContent = '本次采音片段呼吸声音整体平稳，可按日常节奏继续巡舍观察。';
      }
    }

    const cntEl = $('csCoughCount'), attEl = $('csAttentionBody');
    const list = st >= 3 && Array.isArray(d.cough_events) ? d.cough_events : [];
    if (cntEl) {
      cntEl.textContent = `${list.length} 条`;
      cntEl.style.color = list.length > 0 ? '#f87171' : '#d7f45a';
    }
    if (attEl) {
      if (list.length > 0) {
        attEl.innerHTML = list.slice(0, 6).map((ev) => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px dashed rgba(187,197,160,0.18);">
            <span>🚨 <b>${ev.event_id}</b> · ${zCode}区（${Number(ev.start_s || 0).toFixed(2)}–${Number(ev.end_s || 0).toFixed(2)}s · ${(Number(ev.confidence || 0) * 100).toFixed(1)}%）</span>
            <audio controls preload="none" src="${ev.audio}" style="height:26px;width:150px;"></audio>
          </div>`).join('');
      } else if (st === 2) {
        attEl.textContent = `⏳ 正在分析本轮采音片段（已切出 ${total} 段），分类完成后将自动显示疑似咳嗽原声。`;
      } else if (autoTriggered || st === 1) {
        attEl.textContent = '🎙️ 声卡实时采音中，暂未检出异常咳嗽片段。';
      } else {
        attEl.textContent = '✅ 本次没有需要留意的片段，所有采音片段声音表现平稳。';
      }
    }

    if ($('csNormalTxt')) $('csNormalTxt').textContent = `${norm} 段`;
    if ($('csCoughTxt')) $('csCoughTxt').textContent = `${cough} 段`;
    if ($('csZoneRow')) {
      $('csZoneRow').innerHTML = ['A', 'B', 'C', 'D'].map((z) => {
        if (z === 'D') return '<span class="idle">D区 待机</span>';
        if (st >= 3 && cough >= 5 && z === zCode) return `<span class="alert">${z}区 ${cough}声异常</span>`;
        return `<span>${z}区 正常</span>`;
      }).join('');
    }
    drawCsDonut(norm, cough);
  }

  function triggerAutoCapture(dbVal) {
    if (autoTriggered) return;
    autoTriggered = true;
    const dot = $('ambDot'), title = $('ambTitle'), sub = $('ambSub');
    if (dot) dot.className = 'amb-dot capturing';
    if (title) title.textContent = '🔴 声卡已接入声音 · 自动采音中（已自动显示监测看板）';
    if (sub) sub.textContent = `实时捕获有效声学输入（${dbVal.toFixed(1)} dB），无需手动点击第一步。`;

    // 若尚未有阶段数据，写入 stage 1 自动采音态同步至驾驶舱
    try {
      const raw = localStorage.getItem('ht_cc_pipeline');
      const cur = raw ? JSON.parse(raw) : { stage: 0, data: {} };
      if (!cur.stage || cur.stage < 1) {
        localStorage.setItem('ht_cc_pipeline', JSON.stringify({
          stage: 1,
          updated_at: new Date().toISOString(),
          data: { file: '声卡实时输入流', shed: 'S03', zone_code: 'C', zone: 'C区', duration: '实时', temp: '23.4', humi: '64' }
        }));
      }
    } catch {}
    syncConsoleDeck();
  }

  async function startMicMonitor() {
    if (micArmed || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      const src = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      micArmed = true;

      const dot = $('ambDot'), title = $('ambTitle'), sub = $('ambSub'), btn = $('armMicBtn');
      if (dot) dot.className = 'amb-dot listening';
      if (title) title.textContent = '🎙️ 麦克风 / 声卡监听已就绪（有声音即自动显示）';
      if (sub) sub.textContent = '检测到环境或鸡群声响超过阈值后，将自动进入采音并展开下方监测结论与分布。';
      if (btn) { btn.textContent = '✓ 声卡监听中'; btn.disabled = true; }

      const buf = new Float32Array(analyser.fftSize);
      function pollMic() {
        if (!analyser) return;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length + 1e-12);
        const db = Math.max(-60, Math.min(0, 20 * Math.log10(rms + 1e-12)));
        const pct = Math.max(4, Math.min(100, ((db + 55) / 50) * 100));
        if ($('ambMeterFill')) $('ambMeterFill').style.width = `${pct.toFixed(0)}%`;
        if ($('ambDb')) $('ambDb').textContent = `${db.toFixed(1)} dB`;

        // 连续 6 帧声音超过 -42 dB（约 0.1 秒有效声音）自动触发采音显示！
        if (db > -42) {
          aboveFrames += 1;
          if (aboveFrames >= 6 && !autoTriggered) {
            triggerAutoCapture(db);
          }
        } else {
          aboveFrames = Math.max(0, aboveFrames - 1);
        }
        requestAnimationFrame(pollMic);
      }
      requestAnimationFrame(pollMic);
    } catch {
      if ($('ambSub')) $('ambSub').textContent = '浏览器需要点击一次右侧「🎙️ 接入麦克风声卡」授权后，即可全自动声音触发。';
    }
  }

  $('armMicBtn')?.addEventListener('click', startMicMonitor);
  $('localManualDemoBtn')?.addEventListener('click', () => {
    autoTriggered = true;
    if ($('ambDot')) $('ambDot').className = 'amb-dot capturing';
    if ($('ambTitle')) $('ambTitle').textContent = '🔴 手动演练模式 · 正在演示采音、03代码终端与AI解锁';
    if ($('ambSub')) $('ambSub').textContent = '本地演练已触发：正在弹出 03 步校准终端，跑完 100% 后自动补上 AI 小助手。';
    if ($('ambMeterFill')) $('ambMeterFill').style.width = '78%';
    if ($('ambDb')) $('ambDb').textContent = '-16.4 dB';
    try {
      localStorage.setItem('ht_cc_pipeline', JSON.stringify({
        stage: 3,
        updated_at: new Date().toISOString(),
        data: {
          file: 'H2D7.wav（本地演练）', shed: 'S03', zone_code: 'C', zone: 'C区',
          duration: 20.0, total: 49, count: 49, cough: 6, non_cough: 43,
          temp: '23.4', humi: '64', calib_done: true,
          cough_events: [
            { event_id: 'H2D7_0014', start_s: 14.63, end_s: 14.78, confidence: 0.85, audio: 'audio_zones/zone_C.wav' },
            { event_id: 'H2D7_0015', start_s: 15.88, end_s: 15.95, confidence: 0.74, audio: 'audio_zones/zone_D.wav' }
          ]
        }
      }));
    } catch {}
    syncConsoleDeck();
    if (typeof window.__openCmnTerm === 'function') window.__openCmnTerm();
  });
  // 尝试自动接入麦克风（若浏览器已授予权限则零点击自动启动；否则首次点击页面任意位置也会自动尝试）
  startMicMonitor();
  window.addEventListener('pointerdown', () => { if (!micArmed) startMicMonitor(); }, { once: true });

  window.addEventListener('storage', syncConsoleDeck);
  setInterval(syncConsoleDeck, 1500);
  syncConsoleDeck();
})();
