(() => {
  const $ = (id) => document.getElementById(id);
  const labels = {queued:'排队中',active:'进行中',blocked:'待处理',done:'已完成'};
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const time = (value) => { const date = new Date(value); return Number.isNaN(+date) ? '' : date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}); };
  const state = {tasks:[],events:[]};
  async function api(path, options) {
    const response = await fetch(path,{headers:{'Content-Type':'application/json'},...options});
    const body = await response.json();
    if (!response.ok || !body.ok) throw new Error(body.error?.message || '请求失败');
    return body.data;
  }
  function render() {
    const active = state.tasks.filter((task) => task.status !== 'done').length;
    const risks = state.events.filter((event) => ['warning','high','critical'].includes(event.severity));
    $('metrics').innerHTML = `<div class="metric"><span class="metric-mark">▤</span><div><strong>${state.tasks.length}</strong><small>任务总数</small></div></div><div class="metric"><span class="metric-mark">◷</span><div><strong>${active}</strong><small>待完成任务</small></div></div><div class="metric"><span class="metric-mark">△</span><div><strong>${risks.length}</strong><small>风险预警</small></div></div>`;
    const members = ['1号 · 采音巡检','2号 · 信号处理','3号 · 声学算法','4号 · 决策中枢'];
    $('crew').innerHTML = members.map((member,index) => {
      const mine = state.tasks.filter((task) => task.owner === member && task.status !== 'done');
      const current = mine[0];
      return `<article class="crew-card"><span class="avatar">${index+1}号</span><div><div class="crew-name">${esc(member)}</div><div class="crew-role">${current ? esc(current.title) : '等待任务交接'}</div></div><span class="crew-state ${current?.status === 'active' ? 'active':''}">${current ? labels[current.status] : '待命'}</span></article>`;
    }).join('');
    $('tasks').innerHTML = state.tasks.length ? state.tasks.map((task) => `<article class="task-row"><div class="task-main"><div class="task-title">${esc(task.title)} ${task.source === 'simulation' ? '<span class="source">SIM</span>' : ''}</div><div class="task-owner">${esc(task.owner)} · ${esc(task.description || '无补充说明')}</div></div><select class="status" data-task="${esc(task.id)}" aria-label="任务状态">${Object.entries(labels).map(([key,label])=>`<option value="${key}" ${task.status===key?'selected':''}>${label}</option>`).join('')}</select></article>`).join('') : '<span class="empty">还没有任务，点击“新建任务”开始协同。</span>';
    $('events').innerHTML = state.events.length ? state.events.slice(0,30).map((event) => `<article class="event-row"><div class="event-msg"><span class="event-icon">✳</span>${esc(event.message)} ${event.source === 'simulation' ? '<span class="source">SIM</span>' : ''}</div><div class="event-meta"><span>${esc(event.actor)} · ${esc(event.kind)}</span><span>${time(event.created_at)}</span></div></article>`).join('') : '<span class="empty">暂无事件</span>';
    $('risks').innerHTML = risks.length ? risks.slice(0,8).map((event) => `<article class="risk-item ${esc(event.severity)}"><div class="risk-title">${esc(event.message)}</div><div class="risk-meta">${esc(event.actor)} · ${time(event.created_at)} ${event.source === 'simulation' ? '· 模拟' : ''}</div></article>`).join('') : '<span class="empty">暂无待处理预警。事件写入后会即时出现在这里。</span>';
    $('risk-count').textContent = risks.length;
  }
  async function refresh() {
    const data = await api('/api/v1/overview');
    state.tasks = data.tasks; state.events = data.events; render();
  }
  function connection(online) {
    $('connection').className = `connection ${online ? 'online':'offline'}`;
    $('connection').innerHTML = `<i></i>${online ? '实时连接':'重连中'}`;
  }
  if (window.io) {
    const socket = io('/command-center');
    socket.on('connect', () => connection(true)); socket.on('disconnect', () => connection(false));
    socket.on('command:event', ({data}) => { state.events = [data,...state.events.filter((event)=>event.id!==data.id)].slice(0,100); refresh().catch(()=>render()); });
    socket.on('command:task', () => refresh().catch(()=>{}));
  } else connection(false);
  $('tasks').addEventListener('change', async (event) => {
    const id = event.target.dataset.task;
    if (!id) return;
    try { await api(`/api/v1/tasks/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({status:event.target.value})}); await refresh(); }
    catch (error) { alert(error.message); }
  });
  $('new-task').addEventListener('click', () => $('task-dialog').showModal());
  $('save-task').addEventListener('click', async () => {
    const form = $('task-form');
    if (!form.reportValidity()) return;
    const values = Object.fromEntries(new FormData(form).entries());
    try { await api('/api/v1/tasks',{method:'POST',body:JSON.stringify(values)}); form.reset(); $('task-dialog').close(); await refresh(); }
    catch (error) { alert(error.message); }
  });
  $('analyze').addEventListener('click', async () => {
    $('advice').innerHTML = '<span class="empty">正在汇总任务与风险…</span>';
    try {
      const data = await api('/api/v1/advisor/analyze',{method:'POST',body:JSON.stringify({scope:'current'})});
      $('advice').innerHTML = `<div>${esc(data.summary)}</div><ul>${(data.recommendations || []).map((item)=>`<li>${esc(item)}</li>`).join('')}</ul><div class="risk-meta">来源：${esc(data.provider)} · ${time(data.generated_at)}</div>`;
    } catch (error) { $('advice').textContent = error.message; }
  });
  refresh().catch((error) => { $('events').innerHTML = `<span class="empty">无法载入数据：${esc(error.message)}</span>`; });
})();
