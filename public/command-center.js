(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const time = (v) => { const d = new Date(v); return Number.isNaN(+d) ? '' : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); };

  const state = {
    tasks: [], events: [], pipeline: { stage: 0, data: {} },
    prevStage: 0, activeTab: 1, forceShow01: false,
    ch3Fault: false, loopStatus: '待核查', exportFmt: 'html', greeted: false,
    lastAlarmKey: ''
  };

  function playAlarmBeep() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      [0, 0.18].forEach((offset, i) => {
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(i === 0 ? 740 : 920, ctx.currentTime + offset);
        g.gain.setValueAtTime(0.06, ctx.currentTime + offset);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.16);
        osc.connect(g); g.connect(ctx.destination);
        osc.start(ctx.currentTime + offset); osc.stop(ctx.currentTime + offset + 0.17);
      });
    } catch {}
  }

  function syncChickAssistant(stage, d) {
    const fab = $('ccChickFab'), bub = $('ccChickBubble'), card = $('ccChickAlarm');
    if (!fab || !bub) return;
    const cough = Number(d.cough || 0);
    const zoneShort = (d.zone_code || 'C') + '区';
    const isAlarm = stage >= 3 && cough >= 5;
    fab.classList.toggle('alarming', isAlarm);
    if (isAlarm) {
      bub.textContent = `🚨 警报！${zoneShort}听到 ${cough} 声病鸡咳嗽！`;
      const key = `${d.recording || d.file || ''}_${cough}`;
      // 已经在 04 结果页时不再弹多余遮挡卡片，仅在其他步骤时弹出提醒
      if (state.lastAlarmKey !== key) {
        state.lastAlarmKey = key;
        if ($('ccAlarmText')) {
          $('ccAlarmText').innerHTML = `<b>${esc(d.shed || 'S03')}鸡舍 ${zoneShort}</b> 听到 <b>${cough} 声疑似病鸡咳嗽</b>，点此查看结果与省钱办法！`;
        }
        if (state.activeTab !== 4) card?.classList.remove('hidden');
        playAlarmBeep();
      }
      if (state.activeTab === 4) card?.classList.add('hidden');
    } else if (stage === 2) {
      bub.textContent = `🎚️ 已切出 ${d.count || 0} 段，待分类~`;
      card?.classList.add('hidden');
    } else if (stage === 1) {
      bub.textContent = `📡 已收到 ${zoneShort} 录音~`;
      card?.classList.add('hidden');
    } else {
      bub.textContent = '叽~ 24h 替您听鸡舍!';
      card?.classList.add('hidden');
    }
  }

  async function api(path, options) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
    const body = await res.json();
    if (!res.ok || !body.ok) throw new Error(body.error?.message || '请求失败');
    return body.data;
  }

  // ==================== STEP 01：四路实时波形动画（支持 CH3 故障演练） ====================
  let wavePhase = 0;
  function renderStep1Channels() {
    const grid = $('ccChGrid');
    if (!grid) return;
    const chs = [
      { id: 'CH1', zone: 'A区 · 前段近风机', db: -18.4, pct: 68, fault: false },
      { id: 'CH2', zone: 'B区 · 中段采食区', db: -21.2, pct: 60, fault: false },
      { id: 'CH3', zone: 'C区 · 末端静默区', db: state.ch3Fault ? -60.0 : -19.6, pct: state.ch3Fault ? 4 : 64, fault: state.ch3Fault },
      { id: 'CH4', zone: 'D区 · 备用监测区', db: -23.1, pct: 54, fault: false }
    ];
    if (!grid.dataset.built) {
      grid.dataset.built = '1';
      grid.innerHTML = chs.map((c, idx) => `
        <article class="ch-card" id="chCard${idx}">
          <div class="ch-top">
            <strong>${c.id} · ${c.zone}</strong>
            <span class="badge ok" id="chBadge${idx}">● 信号正常</span>
          </div>
          <canvas class="ch-wave" id="chCanvas${idx}" width="460" height="78"></canvas>
          <div class="ch-foot">
            <span>电平</span>
            <div class="meter-bar"><div class="meter-fill" id="chFill${idx}" style="width:${c.pct}%"></div></div>
            <strong id="chDb${idx}">${c.db.toFixed(1)} dB</strong>
          </div>
        </article>`).join('');
    }
    chs.forEach((c, idx) => {
      const card = $(`chCard${idx}`);
      const badge = $(`chBadge${idx}`);
      const fill = $(`chFill${idx}`);
      const dbEl = $(`chDb${idx}`);
      if (card) card.classList.toggle('fault', c.fault);
      if (badge) {
        badge.textContent = c.fault ? '⚠️ 无响应 · 增益过低' : '● 信号正常';
        badge.className = `badge ${c.fault ? 'danger' : 'ok'}`;
      }
      if (fill) fill.style.width = `${c.pct}%`;
      if (dbEl) dbEl.textContent = `${c.db.toFixed(1)} dB`;
    });
    $('ch3FaultBanner')?.classList.toggle('hidden', !state.ch3Fault);
    $('ch3FaultBtn')?.classList.toggle('hidden', state.ch3Fault);
    $('ch3RecoverBtn')?.classList.toggle('hidden', !state.ch3Fault);
  }

  function animateChWaves() {
    wavePhase += 0.14;
    if (!$('secStage1')?.classList.contains('hidden')) {
      for (let idx = 0; idx < 4; idx++) {
        const cv = $(`chCanvas${idx}`);
        if (!cv) continue;
        const ctx = cv.getContext('2d');
        const W = cv.width, H = cv.height, mid = H / 2;
        ctx.clearRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(148,163,184,0.12)';
        ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(W, mid); ctx.stroke();

        const isFlat = idx === 2 && state.ch3Fault;
        ctx.strokeStyle = isFlat ? '#f87171' : (idx === 2 ? '#38bdf8' : '#34d399');
        ctx.lineWidth = isFlat ? 1.8 : 2.1;
        ctx.beginPath();
        for (let x = 0; x < W; x += 3) {
          const amp = isFlat ? 0.9 : (14 + 10 * Math.sin(x * 0.03 + wavePhase + idx) + 8 * Math.sin(x * 0.11 - wavePhase * 1.4));
          const y = mid + Math.sin(x * 0.08 + wavePhase * (1.2 + idx * 0.15)) * amp;
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }
    requestAnimationFrame(animateChWaves);
  }
  requestAnimationFrame(animateChWaves);

  // ==================== STEP 03：调优前后四维分组柱状对比图 & 分布图 ====================
  function drawCompareChart(d) {
    const c = $('ccCompareCanvas');
    if (!c) return;
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);

    const calDone = Boolean(d.calib_done);
    const total = Number(d.total || 49);
    const realCough = Number(d.cough || 0);
    const baseCough = Number(d.baseline_cough || (realCough + 8));
    const extraFp = Math.max(0, baseCough - realCough);
    const avgB = Number(d.avg_conf_before || 68.4);
    const avgA = Number(d.avg_conf_after || 86.2);

    const groups = [
      { label: '疑似咳嗽(段)', before: baseCough, after: calDone ? realCough : 0 },
      { label: '余噪误报(段)', before: extraFp, after: calDone ? 0 : 0 },
      { label: '非咳嗽过滤', before: Math.max(0, total - baseCough), after: calDone ? Math.max(0, total - realCough) : 0 },
      { label: '平均置信度%', before: Math.round(avgB), after: calDone ? Math.round(avgA) : 0 }
    ];
    const maxV = Math.max(100, ...groups.map(g => Math.max(g.before, g.after)));
    const pad = { t: 28, r: 14, b: 30, l: 18 };
    const plotH = H - pad.t - pad.b;
    const step = (W - pad.l - pad.r) / groups.length;

    groups.forEach((g, i) => {
      const gx = pad.l + i * step + step / 2, bw = 24;
      const bh1 = (g.before / maxV) * plotH, y1 = pad.t + plotH - bh1;
      ctx.fillStyle = '#ef4444'; ctx.fillRect(gx - bw - 3, y1, bw, bh1);
      ctx.fillStyle = '#fecaca'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(String(g.before), gx - bw / 2 - 3, y1 - 5);

      if (calDone) {
        const bh2 = (g.after / maxV) * plotH, y2 = pad.t + plotH - bh2;
        ctx.fillStyle = '#10b981'; ctx.fillRect(gx + 3, y2, bw, Math.max(2, bh2));
        ctx.fillStyle = '#6ee7b7'; ctx.fillText(String(g.after), gx + bw / 2 + 3, y2 - 5);
      } else {
        ctx.fillStyle = 'rgba(148,163,184,0.3)'; ctx.fillRect(gx + 3, pad.t + plotH - 4, bw, 4);
        ctx.fillStyle = '#94a3b8'; ctx.font = '11px sans-serif'; ctx.fillText('待调优', gx + bw / 2 + 3, pad.t + plotH - 9);
      }
      ctx.fillStyle = '#cbd5e1'; ctx.font = '11.5px sans-serif'; ctx.fillText(g.label, gx, H - 8);
    });
  }

  function drawBarChart(d) {
    const c = $('ccBarCanvas');
    if (!c) return;
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);
    const total = Number(d.total || d.count || 0), cough = Number(d.cough || 0), nonCough = Number(d.non_cough || Math.max(0, total - cough)), thresh = 5;
    const items = [
      { label: '候选总切片', val: total, c1: '#38bdf8', c2: '#0284c7' },
      { label: '疑似咳嗽', val: cough, c1: cough >= thresh ? '#f87171' : '#fbbf24', c2: cough >= thresh ? '#dc2626' : '#d97706' },
      { label: '非咳嗽', val: nonCough, c1: '#34d399', c2: '#059669' },
      { label: '预警红线', val: thresh, c1: '#fb7185', c2: '#be123c' }
    ];
    const maxV = Math.max(10, ...items.map(i => i.val));
    const pad = { t: 28, r: 20, b: 30, l: 24 }, plotH = H - pad.t - pad.b, step = (W - pad.l - pad.r) / items.length;
    items.forEach((it, i) => {
      const bw = 48, x = pad.l + i * step + (step - bw) / 2, bh = (it.val / maxV) * plotH, y = pad.t + plotH - bh;
      const g = ctx.createLinearGradient(0, y, 0, pad.t + plotH);
      g.addColorStop(0, it.c1); g.addColorStop(1, it.c2);
      ctx.fillStyle = g; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = '#f8fafc'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(String(it.val), x + bw / 2, y - 6);
      ctx.fillStyle = '#a7f3d0'; ctx.font = '11.5px sans-serif';
      ctx.fillText(it.label, x + bw / 2, H - 9);
    });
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
    const zone = d.zone || 'C区 · 末端静默区', humi = d.humi || '64', cough = Number(d.cough || 0);
    appendChat('user', esc(q));
    setTimeout(() => {
      if (/先检查|先查|增多|什么情况/.test(q)) {
        appendChat('bot', `<strong>🔍 针对 ${esc(zone)} 咳嗽增多，建议按以下 3 步先查：</strong><ul>
          <li><b>① 查环境与通风：</b>核查当前湿度（${esc(humi)}%）是否偏高、末端垫料是否潮湿板结、导流板有无冷风直吹。</li>
          <li><b>② 查鸡群状态：</b>观察水线附近有无缩颈、甩鼻、张口喘息个体，优先隔离异常鸡。</li>
          <li><b>③ 回听原声核验：</b>由 1 号回听 03 步标记的 ${cough} 条疑似咳嗽片段，排除设备杂音；若持续异常，交由执业兽医诊断决定是否用药。</li>
        </ul>`);
      } else if (/便宜|省钱|成本|太贵/.test(q)) {
        appendChat('bot', `<strong>💰 低成本替代方案（比传统全群用药省 70%）：</strong><ul>
          <li><b>物理止损（¥0.03–0.05/只）：</b>隔离 ${esc(zone)} 少数咳嗽个体 + 清湿垫料降湿至 55% + 维 C 电解多维。</li>
          <li><b>分区局部干预：</b>依托四区热力定位只针对 ${esc(zone)} 定点管理，避免整舍盲目投药浪费（具体用药遵兽医指导）。</li>
        </ul>`);
      } else if (/睡觉|天亮|半夜|撑到/.test(q)) {
        appendChat('bot', `<strong>🌙 夜间值守建议：</strong>当前属早期预警窗口，可先远程微调 ${esc(zone)} 末端通风降湿，明早 6:00 进舍隔离，避免半夜惊群引发应激；后半夜若咳嗽翻倍系统会再次强提醒！`);
      } else {
        appendChat('bot', `已同步 <b>${esc(d.shed || 'S03')} ${esc(zone)}</b> 实测数据（疑似咳嗽 <b>${cough} 次</b>，湿度 ${esc(humi)}%）。推荐点击上方「该区咳嗽增多，先查什么？」或「有没有更便宜的方法？」。`);
      }
    }, 160);
  }

  // ==================== 主渲染 ====================
  function render() {
    const stage = Number(state.pipeline.stage || 0);
    const d = state.pipeline.data || {};
    const isEmpty = stage === 0 && !state.forceShow01;

    // 新步骤完成时自动切到对应步（第3步完成后稳稳留在 03 展示对比实验，不跳第4步！）
    if (stage > state.prevStage) {
      state.activeTab = stage;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    state.prevStage = stage;

    $('cc-blank').classList.toggle('hidden', !isEmpty);
    $('cc-active').classList.toggle('hidden', isEmpty);
    syncChickAssistant(stage, d);

    const cough = Number(d.cough || 0);
    const tab = state.activeTab;
    $('rp1').className = `rp ${stage >= 1 ? 'done' : state.forceShow01 ? 'active' : ''} ${!isEmpty && tab === 1 ? 'viewing' : ''}`;
    $('rp2').className = `rp ${stage >= 2 ? 'done' : stage === 1 ? 'active' : ''} ${!isEmpty && tab === 2 ? 'viewing' : ''}`;
    $('rp3').className = `rp ${stage >= 3 ? 'done' : stage === 2 ? 'active' : ''} ${!isEmpty && tab === 3 ? 'viewing' : ''}`;
    $('rp4').className = `rp ${stage >= 3 ? (cough >= 5 ? 'alert' : 'done') : ''} ${!isEmpty && tab === 4 ? 'viewing' : ''}`;

    if (isEmpty) return;

    const unlocked = (tab === 1) || (tab === 2 && stage >= 2) || ((tab === 3 || tab === 4) && stage >= 3);
    $('secStepLocked').classList.toggle('hidden', unlocked);
    if (!unlocked) {
      const names = { 2: '02 降噪与切片', 3: '03 分类与对比', 4: '04 分区预警与问答' };
      $('lockedTitle').textContent = `${names[tab]} · 等待前序岗位交接`;
      $('lockedDesc').textContent = `当前实时进度 ${stage}/3，请在左侧操作台完成前序步骤后自动同步解锁。`;
    }

    $('secStage1').classList.toggle('hidden', !(unlocked && tab === 1));
    $('secStage2').classList.toggle('hidden', !(unlocked && tab === 2));
    $('secStage3').classList.toggle('hidden', !(unlocked && tab === 3));
    $('secStage4').classList.toggle('hidden', !(unlocked && tab === 4));

    // TAB 01 渲染
    if (tab === 1) {
      renderStep1Channels();
      $('ccStep1Slim').innerHTML = stage >= 1
        ? `<span>✅ <strong>1号正式采音已归档：</strong>${esc(d.file || d.recording)}（${d.duration || '--'}s · 44.1kHz 单声道 · ${esc(d.shed || 'S03')} ${esc(d.zone || 'C区')} · ${esc(d.temp || '23.4')}℃ / ${esc(d.humi || '64')}%）</span><span>已实时送至 2 号降噪</span>`
        : `<span>🎙️ 四路通道实时监听中（A–D区）· 确认四路信号正常后，请在左侧操作台导入正式录音。</span><span>等待 1 号启动正式采集</span>`;
    }

    // TAB 02 渲染
    if (stage >= 2) {
      $('ccS2CountBadge').textContent = `实测切出 ${d.count ?? 0} 段`;
      if (d.compare) $('ccCompareImg').src = d.compare;
      if (d.endpoints) $('ccEndpointsImg').src = d.endpoints;
      $('ccS2Links').innerHTML = `${d.segments ? `<a class="button sm" href="${esc(d.segments)}" download>⬇ segments.csv</a>` : ''}${d.package ? `<a class="button primary sm" href="${esc(d.package)}" download>📦 2号交接 ZIP</a>` : ''}`;
      if (Array.isArray(d.stages) && d.stages.length >= 2) {
        const rawUrl = d.stages[0], cleanUrl = d.stages[d.stages.length - 1];
        $('ccStagesAudio').innerHTML = `
          <div class="lc-box"><strong>🔊 00 原始含噪录音（含风机强低频底噪）</strong><audio controls preload="none" src="${esc(rawUrl)}"></audio></div>
          <div class="lc-box clean"><strong>✨ 04 四阶段降噪输出（带通→带阻→维纳→谱减）</strong><audio controls preload="none" src="${esc(cleanUrl)}"></audio></div>`;
      }
    }

    // TAB 03 & TAB 04 渲染
    if (stage >= 3) {
      const calDone = Boolean(d.calib_done);
      const total = Number(d.total || 0), realCough = cough;
      const baseCough = Number(d.baseline_cough || (realCough + 8));
      const extraFp = Math.max(0, baseCough - realCough);
      const baseThresh = Number(d.baseline_thresh || 0.48), calThresh = Number(d.calib_thresh || 0.62);
      const avgB = Number(d.avg_conf_before || 68.4), avgA = Number(d.avg_conf_after || 86.2);
      const dropPct = baseCough > 0 ? Math.round(((baseCough - realCough) / baseCough) * 100) : 0;

      $('ccCompareHero').classList.toggle('verified', calDone);
      $('ccCmpStatusBadge').textContent = calDone ? `✅ 误报直降 -${dropPct}%` : '⚠️ 初版误报偏高';
      $('ccCmpStatusBadge').className = `badge ${calDone ? 'ok' : 'danger'}`;
      $('ccBaseNum').textContent = `${baseCough} 段咳嗽`;
      $('ccBaseSub').textContent = `含 ${extraFp} 段余噪误报 · 置信度 ${avgB.toFixed(1)}%`;
      $('ccAfterBox').classList.toggle('pending', !calDone);
      if (calDone) {
        $('ccAfterNum').textContent = `${realCough} 段真实咳嗽`;
        $('ccAfterSub').textContent = `误报 -${dropPct}% · 置信度 ${avgA.toFixed(1)}%`;
      } else {
        $('ccAfterNum').textContent = '待现场调优';
        $('ccAfterSub').textContent = '请在左侧点一键调优重跑';
      }
      if (d.csv) { $('ccCsvLink').href = d.csv; $('ccCsvLink').classList.remove('hidden'); }
      drawCompareChart(d);

      const list = Array.isArray(d.cough_events) ? d.cough_events : [];
      $('ccCoughCountBadge').textContent = `${list.length} 条`;
      $('ccCoughQueue').innerHTML = list.length ? list.map((ev) => `
        <div class="cq-item">
          <div class="cq-top">
            <strong>${ev.confidence < 0.78 ? '⚠️ ' : '🚨 '}${esc(ev.event_id)}（${Number(ev.start_s).toFixed(2)}–${Number(ev.end_s).toFixed(2)}s）</strong>
            <span class="badge danger">${(Number(ev.confidence) * 100).toFixed(1)}%</span>
          </div>
          <audio controls preload="none" src="${esc(ev.audio)}"></audio>
        </div>`).join('') : '<span class="muted">本次未检出疑似咳嗽切片。</span>';

      // TAB 04：极致减法 · 单焦点结果卡
      const sel = d.zone_code || 'C';
      const zoneShort = sel === 'A' ? 'A区' : sel === 'B' ? 'B区' : 'C区';
      const isHigh = realCough >= 5;
      const isWarn = realCough > 0 && !isHigh;
      const hScore = Math.max(52, Math.min(98, 96 - realCough * 5 - (Number(d.humi || 64) >= 62 ? 4 : 0)));

      $('ccAlertBox')?.classList.toggle('safe', !isHigh && !isWarn);
      if ($('ccVerdictPill')) $('ccVerdictPill').textContent = isHigh ? '🚨 需要马上查看' : isWarn ? '🟡 建议留意' : '✅ 鸡群健康平稳';
      $('ccHealthPill').textContent = `健康分 ${hScore}`;
      $('ccAlertTitle').textContent = isHigh
        ? `${zoneShort}发现疑似病鸡 · 听到 ${realCough} 声咳嗽`
        : isWarn
          ? `${zoneShort}听到 ${realCough} 声咳嗽 · 建议多留意`
          : `今天鸡群很健康 · 没有发现病鸡`;
      if ($('ccFarmerSub')) {
        $('ccFarmerSub').textContent = `${d.shed || 'S03'}鸡舍 · 温度 ${d.temp || '23.4'}℃ · 湿度 ${d.humi || '64'}%${Number(d.humi || 64) >= 62 ? '（偏潮湿）' : '（适宜）'}`;
      }

      $('ccAdvice3').innerHTML = isHigh ? `
        <div class="ts-item"><strong>① 马上隔离</strong><span>去 ${zoneShort} 水线旁挑出缩脖子、张嘴喘气的病鸡关进隔离栏。</span></div>
        <div class="ts-item"><strong>② 降湿通风</strong><span>清理潮湿垫料，把湿度从 ${esc(d.humi || '64')}% 降到 55% 左右。</span></div>
        <div class="ts-item"><strong>③ 省钱处理</strong><span>只管 ${zoneShort}，不要整栋鸡舍喂药（可省 70% 药钱）。</span></div>
      ` : `
        <div class="ts-item"><strong>① 正常巡棚</strong><span>未见成片咳嗽，照常喂料饮水即可。</span></div>
        <div class="ts-item"><strong>② 保持干燥</strong><span>维持舍温 21–24℃、湿度 55% 左右。</span></div>
        <div class="ts-item"><strong>③ 放心休息</strong><span>系统 24h 自动监听，有异常第一时间叫您。</span></div>`;

      const z4List = [
        { name: 'A区', cls: sel === 'A' ? (realCough >= 5 ? 'r' : realCough >= 1 ? 'y' : 'g') : 'g', val: sel === 'A' ? `${realCough} 声` : '正常' },
        { name: 'B区', cls: sel === 'B' ? (realCough >= 5 ? 'r' : realCough >= 1 ? 'y' : 'g') : 'g', val: sel === 'B' ? `${realCough} 声` : '正常' },
        { name: 'C区', cls: sel === 'C' ? (realCough >= 5 ? 'r' : realCough >= 1 ? 'y' : 'g') : 'y', val: sel === 'C' ? `${realCough} 声 🔴` : '留意' },
        { name: 'D区', cls: 'k', val: '未测' }
      ];
      $('ccZone4Grid').innerHTML = z4List.map((z) => `<div class="zs-pill ${z.cls}"><span>${z.name}</span><strong>${z.val}</strong></div>`).join('');

      updateLoopUI();
      if (!state.greeted) {
        state.greeted = true;
        appendChat('bot', `您好！${isHigh ? `<b>${zoneShort}</b> 听到 <b>${realCough} 声咳嗽</b>，建议先隔离病鸡并降湿。` : '今天鸡群很平稳。'} 有问题直接问我！`);
      }
    }
  }

  function updateLoopUI() {
    const seq = { '待核查': '✓ 我已去鸡舍查看', '已去鸡舍查看': '✓ 已发给兽医看', '已发兽医看': '✓ 病鸡已处理好', '已处理好': '↺ 重新核查' };
    if ($('ccLoopBadge')) { $('ccLoopBadge').textContent = `处理进度：${state.loopStatus}`; $('ccLoopBadge').className = `loop-pill ${state.loopStatus === '已处理好' ? 'done' : ''}`; }
    if ($('ccAdvanceLoopBtn')) $('ccAdvanceLoopBtn').textContent = seq[state.loopStatus] || '✓ 我已去鸡舍查看';
    if ($('pmLoopState')) $('pmLoopState').textContent = `${state.loopStatus} · 已与大屏同步`;
  }

  function advanceLoop() {
    const list = ['待核查', '已去鸡舍查看', '已发兽医看', '已处理好'];
    state.loopStatus = list[(list.indexOf(state.loopStatus) + 1) % list.length];
    updateLoopUI();
    api('/api/v1/events', { method: 'POST', body: JSON.stringify({ actor: '1号 · 农户/巡检', kind: 'review.feedback', message: `现场处理进度更新：【${state.loopStatus}】`, severity: 'info' }) }).catch(() => {});
  }

  let lastSig = '';
  function loadLocalFallback() {
    try {
      const raw = localStorage.getItem('ht_cc_pipeline');
      if (!raw) return;
      const p = JSON.parse(raw);
      const sig = JSON.stringify(['local', p.stage, p.updated_at]);
      if (sig === lastSig) return;
      lastSig = sig;
      state.pipeline = p;
      connection(true);
      render();
    } catch {}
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
      connection(true);
      render();
    } catch {
      // 公网静态模式（Cloudflare Pages / GitHub Pages）：自动回退至 localStorage 实时跨标签页同步
      loadLocalFallback();
    }
  }
  window.addEventListener('storage', (e) => { if (e.key === 'ht_cc_pipeline') { lastSig = ''; refresh(); } });

  function connection(online) {
    const el = $('connection');
    if (el) el.className = `live-dot-sm ${online ? 'online' : ''}`;
  }
  if (window.io) {
    const socket = io('/command-center');
    socket.on('connect', () => connection(true));
    socket.on('disconnect', () => connection(false));
    socket.on('command:state', ({ data }) => { if (data) { lastSig = ''; state.pipeline = data; render(); refresh().catch(() => {}); } });
    socket.on('command:event', () => { lastSig = ''; refresh().catch(() => {}); });
    socket.on('command:reset', () => { lastSig = ''; state.tasks = []; state.events = []; state.pipeline = { stage: 0, data: {} }; state.forceShow01 = false; state.prevStage = 0; state.greeted = false; state.lastAlarmKey = ''; $('ccChatLog').innerHTML = ''; render(); });
  } else connection(false);
  setInterval(() => refresh().catch(() => {}), 1500);

  // 按钮绑定
  $('startChDemoBtn')?.addEventListener('click', () => { state.forceShow01 = true; state.activeTab = 1; render(); });
  $('ch3FaultBtn')?.addEventListener('click', () => { state.ch3Fault = true; renderStep1Channels(); });
  $('ch3RecoverBtn')?.addEventListener('click', () => { state.ch3Fault = false; renderStep1Channels(); });
  document.querySelectorAll('#relayPills .rp[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = Number(btn.dataset.tab || 1);
      if (state.activeTab === 1) state.forceShow01 = true;
      render();
    });
  });
  $('ccGoStep4Btn')?.addEventListener('click', () => { state.activeTab = 4; render(); });
  $('ccAdvanceLoopBtn')?.addEventListener('click', advanceLoop);
  $('reset-cc')?.addEventListener('click', async () => {
    try { localStorage.removeItem('ht_cc_pipeline'); } catch {}
    await api('/api/v1/reset', { method: 'POST' }).catch(() => {});
    lastSig = ''; state.tasks = []; state.events = []; state.pipeline = { stage: 0, data: {} }; state.forceShow01 = false; state.ch3Fault = false; state.prevStage = 0; state.greeted = false; state.lastAlarmKey = ''; $('ccChatLog').innerHTML = ''; render();
  });
  function openChickDrawer(askText) {
    $('ccChickAlarm')?.classList.add('hidden');
    $('ccChickDrawer')?.classList.remove('hidden');
    if (askText) answerAI(askText);
    else setTimeout(() => $('ccChatInput')?.focus(), 100);
  }
  $('ccAlarmClose')?.addEventListener('click', () => $('ccChickAlarm')?.classList.add('hidden'));
  $('ccDrawerClose')?.addEventListener('click', () => $('ccChickDrawer')?.classList.add('hidden'));
  $('ccAlarmViewBtn')?.addEventListener('click', () => { $('ccChickAlarm')?.classList.add('hidden'); state.activeTab = 4; render(); });
  $('ccAlarmCheapBtn')?.addEventListener('click', () => openChickDrawer('有没有更便宜的方法？'));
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
    $('pmNotifTitle').textContent = cough >= 5 ? `🚨 发现疑似病鸡！${d.shed || 'S03'} ${d.zone || 'C区'} 检出 ${cough} 次咳嗽` : `✅ ${d.shed || 'S03'} 巡检正常（咳嗽 ${cough} 次）`;
    $('pmNotifDesc').textContent = cough >= 5 ? `湿度 ${d.humi || '64'}%，建议优先隔离异常区并核查通风，具体用药遵执业兽医指导。` : '后台继续 24h 自动值守监听。';
    updateLoopUI();
    $('phone-dialog')?.showModal();
  });
  $('close-phone-dlg')?.addEventListener('click', () => $('phone-dialog')?.close());
  $('pmConfirmBtn')?.addEventListener('click', advanceLoop);
  $('pmAskCheapBtn')?.addEventListener('click', () => { $('phone-dialog')?.close(); state.activeTab = 4; render(); openChickDrawer('有没有更便宜的方法？'); });

  function buildExport() {
    const d = state.pipeline.data || {}, now = new Date(), stamp = now.toISOString().replace(/[:T]/g, '-').slice(0, 16);
    if (state.exportFmt === 'json') return { filename: `huiting_${stamp}.json`, mime: 'application/json', content: JSON.stringify({ generated_at: now.toISOString(), loop_status: state.loopStatus, pipeline: d, events: state.events }, null, 2) };
    if (state.exportFmt === 'csv') {
      const rows = [['时间', '岗位', '等级', '内容'], ...state.events.map(e => [e.created_at, e.actor, e.severity, e.message])];
      return { filename: `huiting_${stamp}.csv`, mime: 'text/csv', content: '\uFEFF' + rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n') };
    }
    return { filename: `huiting_report_${stamp}.html`, mime: 'text/html', content: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>慧听禽语监测报告</title><style>body{font-family:"Microsoft YaHei",sans-serif;margin:32px;color:#14251c}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #cbd5e1;padding:8px;font-size:13px}th{background:#0f172a;color:#fff}</style></head><body><h1>慧听禽语 · 本轮监测报告（交回 1 号归档）</h1><p>生成时间：${now.toLocaleString('zh-CN')} · 区域：${esc(d.shed || 'S03')} ${esc(d.zone || 'C区')} · 候选切片：${d.total ?? d.count ?? 0} 段 · 疑似咳嗽：${d.cough ?? 0} 次 · 1号复核状态：${state.loopStatus}</p><p>注：涉及具体用药问题，由执业兽医结合现场检查与诊断结果决定。</p><table><thead><tr><th>时间</th><th>岗位</th><th>等级</th><th>协同记录</th></tr></thead><tbody>${state.events.slice(0, 20).map(e => `<tr><td>${esc(time(e.created_at))}</td><td>${esc(e.actor)}</td><td>${esc(e.severity)}</td><td>${esc(e.message)}</td></tr>`).join('')}</tbody></table></body></html>` };
  }
  function refreshExport() { const o = buildExport(); $('expPreview').value = o.content; $('expStatus').textContent = o.filename; }
  $('open-export')?.addEventListener('click', () => { refreshExport(); $('export-dialog')?.showModal(); });
  $('close-export-dlg')?.addEventListener('click', () => $('export-dialog')?.close());
  document.querySelectorAll('.exp-fmt').forEach(b => b.addEventListener('click', () => { state.exportFmt = b.dataset.fmt; document.querySelectorAll('.exp-fmt').forEach(x => x.classList.toggle('active', x === b)); refreshExport(); }));
  $('expCopyBtn')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText($('expPreview').value); $('expStatus').textContent = '✓ 已复制'; } catch { $('expPreview').select(); document.execCommand('copy'); } });
  $('expDownloadBtn')?.addEventListener('click', () => { const o = buildExport(); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([o.content], { type: `${o.mime};charset=utf-8` })); a.download = o.filename; a.click(); $('expStatus').textContent = `✓ 已下载 ${o.filename}`; });

  refresh().catch(() => {});
})();
