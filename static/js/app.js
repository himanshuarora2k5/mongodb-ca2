/* Placement Tracker front end: hash-routed single page app, talks to the Flask JSON API. */
(() => {
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => Number(n || 0).toLocaleString('en-IN');
const pct = (a, b) => b ? 100 * a / b : 0;
const fdate = iso => iso ? new Date(iso).toLocaleDateString('en-GB', {day: '2-digit', month: 'short', year: 'numeric'}) : '-';
const ago = iso => { if (!iso) return 'never'; const d = (Date.now() - new Date(iso)) / 864e5; return d < 1 ? 'today' : d < 2 ? 'yesterday' : Math.floor(d) + ' days ago'; };
const initials = n => String(n || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const first = n => String(n || '').split(/\s+/)[0];
const rel = iso => { const d = Math.round((new Date(iso).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5); return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === -1 ? 'yesterday' : d > 0 ? `in ${d} days` : `${-d} days ago`; };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

const ICONS = {
  grid: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  briefcase: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8M16 13H8M16 17H8"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  building: '<rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  plus: '<path d="M5 12h14M12 5v14"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', back: '<path d="m15 18-6-6 6-6"/>',
};
const ico = n => `<svg class="ico" viewBox="0 0 24 24">${ICONS[n] || ''}</svg>`;
const STATUS = {applied: 'Applied', in_process: 'In process', offer: 'Offer', rejected: 'Rejected'};
const STATUS_VAR = {applied: '--info', in_process: '--warn', offer: '--good', rejected: '--bad'};
const badge = (s, label) => `<span class="badge b-${esc(s)}">${esc(label || STATUS[s] || s)}</span>`;
const SOURCES = ['Campus', 'LinkedIn', 'Referral', 'Company Site', 'Off-campus Portal'];
const SECTORS = ['IT Services', 'Product', 'Fintech', 'Core Engineering', 'Consulting', 'E-commerce', 'Other'];
const BRANCHES = ['CSE', 'IT', 'ECE', 'EEE', 'ME', 'Other'];
const opts = (list, sel) => list.map(o => `<option${o === sel ? ' selected' : ''}>${esc(o)}</option>`).join('');

async function api(url, o = {}) {
  const init = {method: o.method || 'GET', headers: {'Content-Type': 'application/json'}, credentials: 'same-origin'};
  if (o.body !== undefined) init.body = JSON.stringify(o.body);
  const r = await fetch(url, init);
  let data = {};
  try { data = await r.json(); } catch (_) { /* empty body */ }
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out'); }
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
}
function toast(msg, kind = '') {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; $('#toasts').append(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = 0; setTimeout(() => t.remove(), 320); }, 3400);
}

/* ---------- charts, animation helpers */
let charts = [], timers = [];
const streamHandlers = new Set();
function mkChart(sel, cfg) {
  const el = typeof sel === 'string' ? $(sel) : sel; if (!el) return null;
  Chart.defaults.color = css('--muted'); Chart.defaults.font.family = css('--mono'); Chart.defaults.font.size = 11; Chart.defaults.borderColor = css('--line');
  cfg.options = Object.assign({responsive: true, maintainAspectRatio: false, plugins: {legend: {display: false}}}, cfg.options || {});
  const c = new Chart(el, cfg); charts.push(c); return c;
}
function cleanup() { charts.forEach(c => c.destroy()); charts = []; timers.forEach(t => { clearInterval(t); clearTimeout(t); }); timers = []; streamHandlers.clear(); }
function countUp(root = document) {
  $$('[data-count]', root).forEach(el => {
    const to = parseFloat(el.dataset.count) || 0, dec = +(el.dataset.dec || 0), t0 = performance.now();
    const tick = now => { const p = Math.min(1, (now - t0) / 900), e = 1 - Math.pow(1 - p, 3);
      el.textContent = (to * e).toLocaleString('en-IN', {minimumFractionDigits: dec, maximumFractionDigits: dec}); if (p < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
}
function growBars(root = document) { requestAnimationFrame(() => requestAnimationFrame(() => $$('[data-w]', root).forEach(el => { el.style.width = el.dataset.w + '%'; }))); }
const mount = (root) => { countUp(root); growBars(root); };
function mdLite(t) {
  let out = '', inList = false;
  for (const l of esc(t).split('\n')) {
    const m = l.match(/^\s*[*-]\s+(.*)/);
    if (m) { if (!inList) { out += '<ul>'; inList = true; } out += `<li>${m[1]}</li>`; }
    else { if (inList) { out += '</ul>'; inList = false; } if (l.trim()) out += `<p>${l}</p>`; }
  }
  return (inList ? out + '</ul>' : out).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}
function typeInto(el, text) {
  el.innerHTML = '<pre class="caret"></pre>'; const pre = $('pre', el); let i = 0;
  const step = () => { i = Math.min(text.length, i + 3); pre.textContent = text.slice(0, i);
    if (i < text.length) timers.push(setTimeout(step, 12)); else el.innerHTML = `<div class="md">${mdLite(text)}</div>`; };
  step();
}

/* ---------- drawer / modal */
function closeDrawer() { $('#drawer').classList.remove('on'); $('#modal').classList.remove('on'); $('#scrim').classList.remove('on'); }
function openDrawer(html) { $('#drawer').innerHTML = html; $('#drawer').classList.add('on'); $('#modal').classList.remove('on'); $('#scrim').classList.add('on'); }
function openModal(html) { $('#modal').innerHTML = html; $('#modal').classList.add('on'); $('#scrim').classList.add('on'); }
$('#scrim').onclick = closeDrawer;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });

/* ---------- shell state */
let me = null, token = 0;
const NAV = {
  student: [['Workspace', [['overview', 'Overview', 'grid'], ['applications', 'Applications', 'briefcase'], ['jd', 'Add from a posting', 'file'], ['drives', 'Campus drives', 'calendar'], ['reminders', 'Reminders', 'bell']]],
            ['Tools', [['lab', 'Performance lab', 'activity']]], ['Account', [['profile', 'Profile', 'user']]]],
  admin: [['Console', [['admin', 'Overview', 'grid'], ['students', 'Students', 'users'], ['drives', 'Drives', 'calendar'], ['companies', 'Companies', 'building']]],
          ['Tools', [['lab', 'Performance lab', 'activity']]], ['Account', [['profile', 'Profile', 'user']]]],
};
function buildNav() {
  $('#nav').innerHTML = NAV[me.role].map(([sec, items]) => `<div class="sec">${sec}</div>` +
    items.map(([k, label, ic]) => `<a href="#/${k}" data-k="${k}">${ico(ic)}<span>${label}</span></a>`).join('')).join('');
}
function setActive(page) { $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.k === page)); }
function setTheme(t, rerender) {
  document.documentElement.dataset.theme = t; try { localStorage.setItem('pt-theme', t); } catch (_) { /* private mode */ }
  $('#themeBtn').innerHTML = (t === 'dark' ? ico('sun') + ' Light' : ico('moon') + ' Dark'); if (rerender) render();
}
const skeleton = () => `<div class="top"><div><div class="skel" style="width:90px;margin-bottom:12px"></div><div class="skel" style="width:280px;height:30px"></div></div></div>
  <div class="grid g4">${'<div class="card"><div class="skel" style="width:60%"></div><div class="skel" style="height:34px;margin-top:16px;width:40%"></div></div>'.repeat(4)}</div>
  <div class="grid g21"><div class="card"><div class="skel" style="height:220px"></div></div><div class="card"><div class="skel" style="height:220px"></div></div></div>`;
const header = (eyebrow, title, sub, actions = '') => `<div class="top"><div><span class="eyebrow">${esc(eyebrow)}</span><h1>${title}</h1>${sub ? `<div class="muted" style="margin-top:6px">${sub}</div>` : ''}</div><div class="actions">${actions}</div></div>`;
const kpi = (label, value, sub, o = {}) => `<div class="card kpi ${o.hot ? 'hot' : ''}"><h3>${label}</h3><div class="v"><span ${o.id ? `id="${o.id}" ` : ''}data-count="${value}" data-dec="${o.dec || 0}">0</span>${o.unit ? `<small>${o.unit}</small>` : ''}</div><div class="s">${sub || ''}</div></div>`;
const miniBar = (v, max) => `<div class="mini"><div class="t"><i data-w="${max ? Math.min(100, 100 * v / max) : 0}"></i></div></div>`;

/* =================================================================== shared dashboard */
const pages = {};
const alpha = (hex, a) => { const n = parseInt(hex.replace('#', ''), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };

function dashHtml(d) {
  const t = d.facet.totals, f = d.funnel, st = Object.fromEntries(d.facet.by_status.map(x => [x._id, x.count]));
  const steps = [['Applied', f.applied, null], ['Online test', f.oa, ['Applied', f.applied]], ['Interview', f.interview, ['online test', f.oa]], ['Offer', f.offer, ['interview', f.interview]]];
  const timing = Object.fromEntries(d.timing.map(x => [x.round, x.avg_days_after_applying]));
  const tl = ['OA', 'Technical', 'HR'].filter(r => timing[r] !== undefined);
  const oc = Object.fromEntries((d.outcome || []).map(x => [x.status, x]));
  return `
  <div class="grid g5">
    ${kpi('Applications', t.applications, `${fmt(f.oa)} reached an online test`)}
    ${kpi('In process', st.in_process || 0, 'waiting on a result')}
    ${kpi('Offers', t.offers, `${pct(f.offer, f.applied).toFixed(1)}% of applications`, {hot: true})}
    ${kpi('Interview rate', pct(f.interview, f.applied), 'reach a technical or HR round', {dec: 1, unit: '%'})}
    ${kpi('Rounds / application', t.avg_rounds || 0, 'on average', {dec: 2})}
  </div>
  <div class="grid g21">
    <div class="card"><h3>Funnel <span class="num">applied to offer</span></h3>
      ${steps.map(([name, v, prev]) => `<div class="fb"><div class="name">${name}</div><div class="bar"><i data-w="${pct(v, f.applied)}"></i></div>
        <div class="val">${fmt(v)}<small>${prev ? pct(v, prev[1]).toFixed(0) + '% of ' + prev[0] : '&nbsp;'}</small></div></div>`).join('')}
    </div>
    <div class="card"><h3>Where things stand</h3>
      <div style="display:grid;grid-template-columns:150px 1fr;gap:16px;align-items:center"><div class="chartbox" style="height:150px"><canvas id="chStatus"></canvas></div>
      <div>${Object.keys(STATUS).map(s => `<div style="display:flex;justify-content:space-between;padding:4px 0"><span><i class="dot" style="--c:var(${STATUS_VAR[s]})"></i>${STATUS[s]}</span><span class="num">${fmt(st[s] || 0)}</span></div>`).join('')}</div></div>
    </div>
  </div>
  <div class="grid g2">
    <div class="card"><h3>Applications per month <span>bars: applied &middot; line: offers</span></h3><div class="chartbox"><canvas id="chMonthly"></canvas></div></div>
    <div class="card"><h3>Rolling 30-day pace <span>$setWindowFields</span></h3><div class="chartbox"><canvas id="chRolling"></canvas></div></div>
  </div>
  <div class="grid g21">
    <div class="card"><h3>Conversion by sector</h3><div class="tblwrap"><table class="tbl"><thead><tr><th>Sector</th><th class="n">Applied</th><th>Interview rate</th><th>Offer rate</th></tr></thead><tbody>
      ${d.sector.map(s => `<tr><td>${esc(s.sector)}</td><td class="n">${fmt(s.applications)}</td>
        <td><div class="mini">${miniBar(s.interview_rate_pct, 40)}<span class="num">${s.interview_rate_pct}%</span></div></td>
        <td><div class="mini">${miniBar(s.offer_rate_pct, Math.max(...d.sector.map(x => x.offer_rate_pct), 1))}<span class="num">${s.offer_rate_pct}%</span></div></td></tr>`).join('') || '<tr><td colspan="4" class="empty">No data yet</td></tr>'}
      </tbody></table></div></div>
    <div class="card"><h3>Package range you apply to <span>$bucket</span></h3><div class="chartbox"><canvas id="chPackage"></canvas></div></div>
  </div>
  <div class="grid g2">
    <div class="card"><h3>Which channel works</h3><div class="tblwrap"><table class="tbl"><thead><tr><th>Source</th><th class="n">Applied</th><th>Interview rate</th></tr></thead><tbody>
      ${d.source.map(s => `<tr><td>${esc(s.source || '-')}</td><td class="n">${fmt(s.applications)}</td><td><div class="mini">${miniBar(s.interview_rate_pct, Math.max(...d.source.map(x => x.interview_rate_pct), 1))}<span class="num">${s.interview_rate_pct}%</span></div></td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="card"><h3>How long each stage takes <span>days after applying</span></h3>
      ${tl.length ? `<div class="steps"><div class="step"><b>0d</b>Applied</div>${tl.map(r => `<div class="step"><b>${timing[r]}d</b>${r === 'OA' ? 'Online test' : r === 'Technical' ? 'Technical' : 'HR'}</div>`).join('')}</div>` : '<div class="empty">No rounds logged yet</div>'}
      ${oc.offer || oc.rejected ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:20px;padding-top:16px;border-top:1px solid var(--line)">
        <div><div class="lbl" style="margin-bottom:4px">Until an offer</div><b class="num" style="font:600 26px var(--serif)">${oc.offer ? oc.offer.avg_days + 'd' : '-'}</b><div class="muted" style="font-size:12px">${oc.offer ? fmt(oc.offer.n) + ' offers' : 'no offers yet'}</div></div>
        <div><div class="lbl" style="margin-bottom:4px">Until a rejection</div><b class="num" style="font:600 26px var(--serif)">${oc.rejected ? oc.rejected.avg_days + 'd' : '-'}</b><div class="muted" style="font-size:12px">${oc.rejected ? fmt(oc.rejected.n) + ' rejections' : 'none'}</div></div></div>` : ''}
    </div>
  </div>`;
}
function dashCharts(d) {
  const accent = css('--accent'), good = css('--good'), line = css('--line');
  const st = Object.fromEntries(d.facet.by_status.map(x => [x._id, x.count]));
  mkChart('#chStatus', {type: 'doughnut', data: {labels: Object.values(STATUS), datasets: [{data: Object.keys(STATUS).map(s => st[s] || 0), backgroundColor: Object.keys(STATUS).map(s => css(STATUS_VAR[s])), borderColor: css('--panel'), borderWidth: 3}]}, options: {cutout: '68%'}});
  mkChart('#chMonthly', {data: {labels: d.monthly.map(m => m.month), datasets: [
    {type: 'bar', label: 'Applied', data: d.monthly.map(m => m.applications), backgroundColor: alpha(accent, .75), borderRadius: 2, order: 2},
    {type: 'line', label: 'Offers', data: d.monthly.map(m => m.offers), borderColor: good, backgroundColor: good, tension: 0, pointRadius: 3, order: 1, yAxisID: 'y1'}]},
    options: {scales: {x: {grid: {display: false}}, y: {beginAtZero: true, grid: {color: line}}, y1: {position: 'right', beginAtZero: true, grid: {display: false}, ticks: {precision: 0, color: good}}}}});
  const r = d.rolling.slice(-120);
  mkChart('#chRolling', {type: 'line', data: {labels: r.map(x => x.day.slice(5, 10)), datasets: [{data: r.map(x => x.rolling_30d), borderColor: accent, backgroundColor: alpha(accent, .14), fill: true, tension: .3, pointRadius: 0, borderWidth: 2}]},
    options: {interaction: {intersect: false, mode: 'index'}, scales: {x: {grid: {display: false}, ticks: {maxTicksLimit: 8}}, y: {beginAtZero: true, grid: {color: line}}}}});
  mkChart('#chPackage', {type: 'bar', data: {labels: d.facet.package_buckets.map(b => b.range.replace(' LPA', '')), datasets: [{data: d.facet.package_buckets.map(b => b.count), backgroundColor: alpha(accent, .75), borderRadius: 2}]},
    options: {scales: {x: {grid: {display: false}, title: {display: true, text: 'LPA'}}, y: {beginAtZero: true, grid: {color: line}}}}});
}
const aiCard = () => `<div class="card ai"><h3>Mentor notes <button class="btn sm primary" id="aiBtn">Generate insights</button></h3>
  <div id="aiOut" class="muted">Gemini reads the aggregation results above and tells you what they mean. Needs the Gemini key in .env.</div></div>`;
function bindAI(qs) {
  const btn = $('#aiBtn'); if (!btn) return;
  btn.onclick = async () => {
    btn.disabled = true; $('#aiOut').innerHTML = '<span class="pulse muted">Reading your numbers...</span>';
    try { typeInto($('#aiOut'), (await api('/api/insights' + qs, {method: 'POST', body: {}})).text); }
    catch (e) { $('#aiOut').innerHTML = `<span style="color:var(--bad)">${esc(e.message)}</span>`; }
    btn.disabled = false;
  };
}

async function overviewView(view, {sid = '', adminView = false, stale}) {
  const qs = sid ? '?student_id=' + sid : '';
  const [d, prof, ag] = await Promise.all([api('/api/overview' + qs), adminView ? api('/api/admin/students/' + sid) : null, adminView ? null : api('/api/agenda')]);
  if (stale()) return;
  let head;
  if (adminView) {
    const u = prof.user;
    head = `<a class="btn sm ghost" href="#/students">${ico('back')} All students</a>
      <div class="top" style="margin-top:12px"><div style="display:flex;gap:20px;align-items:center"><div class="avatar big">${esc(initials(u.name))}</div><div>
      <span class="eyebrow">Student profile (read-only)</span><h1>${esc(u.name)}</h1>
      <div class="muted" style="margin-top:6px">${esc(u.email)} &middot; ${esc(u.branch || '-')} &middot; CGPA <span class="num">${u.cgpa ?? '-'}</span> &middot; joined ${fdate(u.created_at)} &middot; last sign-in ${ago(u.last_login)}</div>
      <div style="margin-top:10px">${(u.target_roles || []).map(r => `<span class="chip">${esc(r)}</span>`).join('')}</div></div></div>
      <div class="actions">${prof.has_resume ? `<a class="btn" target="_blank" href="/api/resume/file?student_id=${sid}">${ico('file')} View resume</a><a class="btn" href="/api/resume/file?student_id=${sid}&download=1">Download PDF</a>` : '<span class="muted">No resume uploaded</span>'}</div></div>`;
  } else {
    head = header('Overview', `Your pipeline, ${esc(first(me.name))}`, `${fmt(d.facet.totals.applications)} applications tracked`, `<button class="btn primary" id="addTop">${ico('plus')} Add application</button>`);
  }
  if (!adminView && d.facet.totals.applications === 0) {
    view.innerHTML = head + `<div class="card" style="text-align:center;padding:60px 20px"><h2 style="font-size:26px">Nothing tracked yet</h2>
      <p class="muted" style="max-width:460px;margin:8px auto 24px">Add your first application, or paste a job posting and let Gemini fill it in. This page turns into your funnel, trends and conversion stats as you log more.</p>
      <div class="actions" style="justify-content:center"><button class="btn primary" id="emptyAdd">${ico('plus')} Add application</button><a class="btn" href="#/jd">Paste a job posting</a></div></div>`;
    $('#addTop').onclick = $('#emptyAdd').onclick = () => openAdd(() => render());
    return;
  }
  const deadlines = !adminView ? `<div class="card"><h3>Upcoming deadlines</h3>${(d.deadlines || []).length ?
    d.deadlines.map(r => `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--line)"><span>${esc(r.message)}</span><span class="num muted">${fdate(r.expireAt)}</span></div>`).join('') :
    '<div class="empty" style="padding:20px">No deadlines. Paste a job posting to create one.</div>'}</div>` : '<div id="stApps" class="card"><h3>Latest applications</h3><div class="skel" style="height:90px"></div></div>';
  view.innerHTML = head + nextUpHtml(ag) + dashHtml(d) + `<div class="grid g2">${aiCard()}${deadlines}</div>`;
  dashCharts(d); mount(view); bindAI(qs); bindNextUp(view);
  if ($('#addTop')) $('#addTop').onclick = () => openAdd(() => render());
  if (adminView) {
    const list = await api(`/api/applications?student_id=${sid}&limit=12`);
    if (stale()) return;
    $('#stApps').innerHTML = `<h3>Latest applications <span>click for detail</span></h3>` + appTable(list.items);
    $$('#stApps tr[data-id]').forEach(tr => tr.onclick = () => openApp(tr.dataset.id, true));
  }
}
const appTable = items => `<div class="tblwrap"><table class="tbl"><thead><tr><th>Application</th><th>Status</th><th>Applied</th><th class="n">LPA</th></tr></thead><tbody>
  ${items.map(i => `<tr class="click" data-id="${i._id}"><td><b>${esc(i.company)}</b><div class="muted" style="font-size:12px">${esc(i.role)}</div></td><td>${badge(i.status)}</td><td class="num">${fdate(i.applied_on)}</td><td class="n">${i.package_lpa ? i.package_lpa.toFixed(1) : '-'}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nothing yet</td></tr>'}</tbody></table></div>`;
pages.overview = (arg, view, stale) => overviewView(view, {stale});
function nextUpHtml(ag) {
  if (!ag || (!ag.upcoming.length && !ag.stale.length && !ag.drives.length)) return '';
  return `<div class="card nextup" style="margin-bottom:16px"><h3>Next up <span>what needs you this week</span></h3><div class="nu-grid">
    <div><div class="lbl">Coming up</div>${ag.upcoming.map(u => `<div class="nu" data-id="${u._id}"><b>${esc(u.company)}</b><span>${esc(u.round === 'OA' ? 'Online test' : u.round)} round &middot; ${rel(u.date)}</span></div>`).join('') || '<div class="muted">No rounds scheduled.</div>'}</div>
    <div><div class="lbl">Needs a nudge${ag.stale_count > ag.stale.length ? ` &middot; ${ag.stale_count} in total` : ''}</div>${ag.stale.map(s => `<div class="nu warn" data-id="${s._id}"><b>${esc(s.company)}</b><span>applied ${rel(s.applied_on)}, no reply. Follow up.</span></div>`).join('') || '<div class="muted">Nothing is overdue.</div>'}</div>
    <div><div class="lbl">Open drives for you</div>${ag.drives.map(d => `<div class="nu" data-go="#/drives"><b>${esc(d.company)}</b><span>${esc(d.role)} &middot; ${rel(d.date)}</span><button class="btn sm primary" data-reg="${d.id}">Register</button></div>`).join('') || '<div class="muted">No open drives right now.</div>'}</div>
  </div></div>`;
}
function bindNextUp(root) {
  $$('.nu[data-id]', root).forEach(el => el.onclick = () => openApp(el.dataset.id, false, () => render()));
  $$('.nu[data-go]', root).forEach(el => el.onclick = () => { location.hash = el.dataset.go; });
  $$('[data-reg]', root).forEach(b => b.onclick = async e => {
    e.stopPropagation(); b.disabled = true;
    try { await api(`/api/drives/${b.dataset.reg}/register`, {method: 'POST', body: {}}); toast('Registered. It is now in your applications.'); render(); }
    catch (err) { toast(err.message, 'err'); b.disabled = false; }
  });
}

/* =================================================================== applications */
let companiesCache = null;
const A = {view: (() => { try { return localStorage.getItem('pt-view') || 'board'; } catch (_) { return 'board'; } })(), status: '', q: '', items: [], sort: 'applied_on', dir: -1};
pages.applications = async (arg, view, stale) => {
  view.innerHTML = header('Applications', 'Every application', '<span id="count">&nbsp;</span>', `<button class="btn primary" id="addBtn">${ico('plus')} Add application</button>`) +
    `<div class="card" style="margin-bottom:16px;animation:none"><div class="actions" style="justify-content:space-between">
      <div class="actions"><div class="search">${ico('search')}<input id="q" placeholder="Search role, notes, skills" value="${esc(A.q)}"></div>
      <div class="seg" id="stSeg">${['', ...Object.keys(STATUS)].map(s => `<button data-s="${s}" class="${A.status === s ? 'on' : ''}">${s ? STATUS[s] : 'All'}</button>`).join('')}</div></div>
      <div class="seg" id="vSeg"><button data-v="board" class="${A.view === 'board' ? 'on' : ''}">Board</button><button data-v="table" class="${A.view === 'table' ? 'on' : ''}">Table</button></div></div></div><div id="list"></div>`;
  const card = i => `<div class="kc" draggable="true" style="--c:var(${STATUS_VAR[i.status] || '--muted'})" data-id="${i._id}"><b>${esc(i.company)}</b><div class="r">${esc(i.role)}</div><div class="m"><span>${fdate(i.applied_on)}</span><span>${i.package_lpa ? i.package_lpa.toFixed(1) + ' LPA' : esc(i.sector)}</span></div></div>`;
  const board = items => {
    const by = {applied: [], in_process: [], offer: [], rejected: []}; items.forEach(i => (by[i.status] || []).push(i));
    return `<div class="board">${Object.keys(STATUS).map(s => `<div class="col" data-s="${s}"><h4 style="color:var(${STATUS_VAR[s]})">${STATUS[s]}<span class="num muted">${by[s].length}</span></h4><div class="list">
      ${by[s].slice(0, 14).map(card).join('') || '<div class="empty" style="padding:22px 6px">Nothing here</div>'}${by[s].length > 14 ? `<div class="more">+${by[s].length - 14} more: search or use the table</div>` : ''}</div></div>`).join('')}</div>`;
  };
  const COLS = [['company', 'Company'], ['role', 'Role'], ['sector', 'Sector'], ['status', 'Status'], ['applied_on', 'Applied'], ['source', 'Source'], ['package_lpa', 'Package', 'n'], ['rounds', 'Rounds', 'n']];
  const table = items => {
    const k = A.sort, s = [...items].sort((a, b) => ((a[k] ?? '') > (b[k] ?? '') ? 1 : (a[k] ?? '') < (b[k] ?? '') ? -1 : 0) * A.dir);
    return `<div class="card tblwrap" style="animation:none"><table class="tbl"><thead><tr>${COLS.map(([key, label, c]) => `<th class="sort ${c || ''}" data-k="${key}">${label}${A.sort === key ? `<span class="arr"> ${A.dir > 0 ? '&#9650;' : '&#9660;'}</span>` : ''}</th>`).join('')}</tr></thead><tbody>
    ${s.slice(0, 250).map(i => `<tr class="click" data-id="${i._id}"><td>${esc(i.company)}</td><td>${esc(i.role)}</td><td class="muted">${esc(i.sector)}</td><td>${badge(i.status)}</td><td class="num">${fdate(i.applied_on)}</td><td class="muted">${esc(i.source || '-')}</td><td class="n">${i.package_lpa ? i.package_lpa.toFixed(1) : '-'}</td><td class="n">${i.rounds}</td></tr>`).join('')}</tbody></table></div>`;
  };
  const draw = () => {
    $('#count').textContent = A.items.length ? `${A.items.length}${A.items.length >= 400 ? '+' : ''} shown` : 'nothing matches';
    $('#list').innerHTML = !A.items.length ? '<div class="card empty">No applications match. Try a different search, or add one.</div>' : (A.view === 'board' ? board(A.items) : table(A.items));
    $$('#list [data-id]').forEach(el => el.onclick = () => openApp(el.dataset.id, false, load));
    $$('#list th.sort').forEach(th => th.onclick = () => { A.dir = A.sort === th.dataset.k ? -A.dir : 1; A.sort = th.dataset.k; draw(); });
    $$('#list .kc').forEach(k => {
      k.ondragstart = e => { e.dataTransfer.setData('text/plain', k.dataset.id); e.dataTransfer.effectAllowed = 'move'; setTimeout(() => k.classList.add('dragging'), 0); };
      k.ondragend = () => { k.classList.remove('dragging'); $$('.col.over').forEach(c => c.classList.remove('over')); };
    });
    $$('#list .col').forEach(col => {
      col.ondragover = e => { e.preventDefault(); col.classList.add('over'); };
      col.ondragleave = e => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); };
      col.ondrop = async e => {
        e.preventDefault(); col.classList.remove('over');
        const id = e.dataTransfer.getData('text/plain'), item = A.items.find(x => x._id === id), to = col.dataset.s;
        if (!item || item.status === to) return;
        const from = item.status; item.status = to; draw(); $(`#list .kc[data-id="${id}"]`)?.classList.add('landed');
        try { await api('/api/applications/' + id, {method: 'PATCH', body: {status: to}}); toast(`Moved to ${STATUS[to]}${to === 'offer' ? '. Congratulations!' : ''}`); }
        catch (err) { item.status = from; draw(); toast(err.message, 'err'); }
      };
    });
  };
  const load = async () => {
    const p = new URLSearchParams({limit: 400}); if (A.status) p.set('status', A.status); if (A.q) p.set('q', A.q);
    const d = await api('/api/applications?' + p); if (stale()) return; A.items = d.items; draw();
  };
  let deb; $('#q').oninput = e => { clearTimeout(deb); deb = setTimeout(() => { A.q = e.target.value.trim(); load(); }, 260); };
  $$('#stSeg button').forEach(b => b.onclick = () => { A.status = b.dataset.s; $$('#stSeg button').forEach(x => x.classList.toggle('on', x === b)); load(); });
  $$('#vSeg button').forEach(b => b.onclick = () => { A.view = b.dataset.v; try { localStorage.setItem('pt-view', A.view); } catch (_) { /* ignore */ } $$('#vSeg button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  $('#addBtn').onclick = () => openAdd(load);
  await load();
};

async function openApp(id, readOnly, onChange) {
  openDrawer('<div class="bd"><div class="skel" style="height:22px;width:55%"></div><div class="skel" style="height:90px;margin-top:20px"></div></div>');
  let a; try { a = await api('/api/applications/' + id); } catch (e) { closeDrawer(); return toast(e.message, 'err'); }
  const paint = a => {
    const ex = Object.entries(a.extras || {});
    const rv = {pass: '--good', fail: '--bad', pending: '--warn'};
    $('#drawer').innerHTML = `<div class="hd"><div><span class="eyebrow">${esc(a.company)}</span><h2>${esc(a.role)}</h2>${badge(a.status)}</div><button class="btn ghost sm" id="dx">${ico('x')}</button></div>
    <div class="bd"><dl class="kv"><dt>Sector</dt><dd>${esc(a.sector)}</dd><dt>Tier</dt><dd>${badge(a.tier, a.tier)}</dd><dt>Applied</dt><dd>${fdate(a.applied_on)}</dd>
      <dt>Source</dt><dd>${esc(a.source || '-')}</dd><dt>Package</dt><dd>${a.package_lpa ? a.package_lpa + ' LPA' : '-'}</dd>${a.deadline ? `<dt>Deadline</dt><dd>${fdate(a.deadline)}</dd>` : ''}
      <dt>Skills</dt><dd>${(a.skills || []).map(s => `<span class="chip">${esc(s)}</span>`).join('') || '-'}</dd><dt>Notes</dt><dd>${esc(a.notes || '-')}</dd></dl>
      ${ex.length ? `<h3 class="lbl" style="margin-top:22px">Extras (flexible sub-document)</h3><dl class="kv">${ex.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
      <h3 class="lbl" style="margin-top:24px">Rounds (embedded array)</h3>
      <div class="tl">${(a.rounds || []).map(r => `<div class="it" style="--c:var(${rv[r.result] || '--muted'})"><b>${esc(r.type)}</b> ${badge(r.result)}<div class="muted num">${fdate(r.date)}</div>${r.notes ? `<div>${esc(r.notes)}</div>` : ''}</div>`).join('') || '<div class="muted">No rounds yet.</div>'}</div>
      <h3 class="lbl" style="margin-top:22px">Status history (embedded audit trail)</h3>
      <div class="tl">${(a.history || []).slice().sort((x, y) => new Date(x.at) - new Date(y.at)).map((h, i, arr) => { const gap = i ? Math.round((new Date(h.at) - new Date(arr[i - 1].at)) / 864e5) : null;
        return `<div class="it" style="--c:var(${STATUS_VAR[h.to] || '--muted'})">${h.from ? badge(h.from) + ' &rarr; ' : ''}${badge(h.to)}<div class="muted num">${fdate(h.at)}${gap !== null ? ` &middot; +${gap}d` : ''} &middot; by ${esc(h.by || '-')}</div></div>`; }).join('') || '<div class="muted">No history recorded.</div>'}</div>
      ${readOnly ? '' : `<h3 class="lbl" style="margin-top:20px">Update</h3>
        <div class="row2"><div class="field"><label>Status</label><select id="uSt">${opts(Object.keys(STATUS), a.status)}</select></div><div class="field"><label>&nbsp;</label><button class="btn" id="uStBtn">Save status</button></div></div>
        <div class="row2"><div class="field"><label>Round</label><select id="rType">${opts(['OA', 'Technical', 'HR'])}</select></div><div class="field"><label>Result</label><select id="rRes">${opts(['pending', 'pass', 'fail'])}</select></div></div>
        <div class="row2"><div class="field"><label>Date</label><input id="rDate" type="date" value="${new Date().toISOString().slice(0, 10)}"></div><div class="field"><label>Note</label><input id="rNote" placeholder="optional"></div></div>
        <button class="btn" id="rBtn">${ico('plus')} Add round</button>
        <div style="margin-top:26px;padding-top:16px;border-top:1px solid var(--line)"><button class="btn danger" id="delBtn">Delete application</button></div>`}
    </div>`;
    $('#dx').onclick = closeDrawer;
    if (readOnly) return;
    const patch = async (body, msg) => { try { const n = await api('/api/applications/' + id, {method: 'PATCH', body}); toast(msg); paint(n); if (onChange) onChange(); } catch (e) { toast(e.message, 'err'); } };
    $('#uStBtn').onclick = () => patch({status: $('#uSt').value}, 'Status updated');
    $('#rBtn').onclick = () => patch({add_round: {type: $('#rType').value, result: $('#rRes').value, date: $('#rDate').value, notes: $('#rNote').value}}, 'Round added to the document');
    $('#delBtn').onclick = async () => { if (!confirm('Delete this application?')) return; try { await api('/api/applications/' + id, {method: 'DELETE'}); closeDrawer(); toast('Application deleted'); if (onChange) onChange(); } catch (e) { toast(e.message, 'err'); } };
  };
  paint(a);
}

async function openAdd(onSaved) {
  if (!companiesCache) companiesCache = (await api('/api/companies')).items;
  openModal(`<h2>New application</h2><p class="muted" style="margin:0 0 16px">Pick an existing company or type a new one.</p>
    <datalist id="cl">${companiesCache.map(c => `<option value="${esc(c.name)}"></option>`).join('')}</datalist>
    <div class="field"><label>Company</label><input id="nCo" list="cl" autocomplete="off"></div>
    <div class="row2"><div class="field"><label>Role</label><input id="nRole" value="Software Engineer"></div><div class="field"><label>Package (LPA)</label><input id="nPkg" type="number" step="0.5" min="0"></div></div>
    <div class="row2"><div class="field"><label>Status</label><select id="nSt">${opts(Object.keys(STATUS))}</select></div><div class="field"><label>Source</label><select id="nSrc">${opts(SOURCES, 'Company Site')}</select></div></div>
    <div class="row2"><div class="field"><label>Applied on</label><input id="nDate" type="date" value="${new Date().toISOString().slice(0, 10)}"></div><div class="field"><label>Skills</label><input id="nSk" placeholder="python, sql"></div></div>
    <div class="field"><label>Notes</label><textarea id="nNote"></textarea></div>
    <div class="actions" style="justify-content:flex-end"><button class="btn" id="nCancel">Cancel</button><button class="btn primary" id="nSave">Save application</button></div>`);
  $('#nCancel').onclick = closeDrawer;
  $('#nSave').onclick = async () => {
    const name = $('#nCo').value.trim(), hit = companiesCache.find(c => c.name.toLowerCase() === name.toLowerCase());
    try {
      await api('/api/applications', {method: 'POST', body: {company_id: hit ? hit.id : '', company_name: name, role: $('#nRole').value, status: $('#nSt').value, source: $('#nSrc').value, applied_on: $('#nDate').value, package_lpa: $('#nPkg').value, skills: $('#nSk').value, notes: $('#nNote').value}});
      if (!hit) companiesCache = null;
      closeDrawer(); toast('Application saved'); onSaved && onSaved();
    } catch (e) { toast(e.message, 'err'); }
  };
}

/* =================================================================== add from a posting (Gemini) */
const sampleJD = () => {
  const due = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  return `Northwind Payments is hiring a Backend Engineer Intern for its Bengaluru team (hybrid, 3 days in office).
You will build and maintain payment APIs in Python and Go, write SQL against Postgres and MongoDB, and ship services on AWS with Docker.
Eligibility: B.Tech CSE/IT, graduating 2027, CGPA 7.0 and above, no active backlogs.
Stipend: Rs 60,000 per month, with a pre-placement offer of 14 LPA for strong performers. Service bond: none.
Process: online assessment, two technical interviews, one HR round.
Apply by ${due}.`;
};
pages.jd = async (arg, view) => {
  view.innerHTML = header('AI assist', 'Add from a posting', 'Paste the raw text. Gemini fills the fields, you check them, MongoDB validates them before saving.') + `
  <div class="grid g2" style="align-items:start">
    <div class="card"><h3>1 &middot; Paste the posting</h3><div class="field"><textarea id="jd" style="min-height:300px" placeholder="Paste a job description here"></textarea></div>
      <div class="actions"><button class="btn primary" id="exBtn">Extract with Gemini</button><button class="btn" id="smpBtn">Use a sample posting</button></div><div id="jdErr" style="color:var(--bad);margin-top:12px"></div></div>
    <div class="card" id="review"><h3>2 &middot; Review and save</h3><div class="empty">Extracted fields will appear here.</div></div>
  </div>`;
  $('#smpBtn').onclick = () => { $('#jd').value = sampleJD(); };
  $('#exBtn').onclick = async () => {
    const btn = $('#exBtn'); btn.disabled = true; btn.textContent = 'Reading...'; $('#jdErr').textContent = '';
    try { fillReview(await api('/api/jd/extract', {method: 'POST', body: {text: $('#jd').value}})); }
    catch (e) { $('#jdErr').textContent = e.message; }
    btn.disabled = false; btn.textContent = 'Extract with Gemini';
  };
  function fillReview(j) {
    $('#review').innerHTML = `<h3>2 &middot; Review and save</h3>
      <div class="row2"><div class="field"><label>Company</label><input id="rvCo" value="${esc(j.company)}"></div><div class="field"><label>Role</label><input id="rvRole" value="${esc(j.role)}"></div></div>
      <div class="row2"><div class="field"><label>Sector</label><select id="rvSec">${opts(SECTORS, j.sector)}</select></div><div class="field"><label>Tier (if company is new)</label><select id="rvTier">${opts(['Normal', 'Dream', 'Super Dream'])}</select></div></div>
      <div class="row2"><div class="field"><label>Package (LPA)</label><input id="rvPkg" type="number" step="0.5" min="0" value="${j.package_lpa ?? ''}"></div><div class="field"><label>Deadline (creates a TTL reminder)</label><input id="rvDue" type="date" value="${j.deadline ? j.deadline.slice(0, 10) : ''}"></div></div>
      <div class="row2"><div class="field"><label>Source</label><select id="rvSrc">${opts(SOURCES, 'Company Site')}</select></div><div class="field"><label>Skills</label><input id="rvSk" value="${esc((j.skills || []).join(', '))}"></div></div>
      <div class="field"><label>Extras (JSON, stored as a flexible sub-document)</label><textarea id="rvEx" style="min-height:110px;font-family:var(--mono);font-size:12.5px">${esc(JSON.stringify(j.extras || {}, null, 2))}</textarea></div>
      <div id="rvErr" style="color:var(--bad);min-height:20px"></div><button class="btn primary" id="rvSave">Save to MongoDB</button>`;
    $('#rvSave').onclick = async () => {
      let extras; try { extras = JSON.parse($('#rvEx').value || '{}'); } catch (e) { $('#rvErr').textContent = 'Extras is not valid JSON.'; return; }
      try {
        const r = await api('/api/jd/save', {method: 'POST', body: {company: $('#rvCo').value, role: $('#rvRole').value, sector: $('#rvSec').value, tier: $('#rvTier').value, package_lpa: $('#rvPkg').value, deadline: $('#rvDue').value, source: $('#rvSrc').value, skills: $('#rvSk').value.split(','), extras}});
        toast(r.reminder ? 'Saved. Passed validation, deadline reminder created.' : 'Saved. Passed schema validation.'); location.hash = '#/applications';
      } catch (e) { $('#rvErr').textContent = e.message; }
    };
  }
};

/* =================================================================== reminders (TTL) */
pages.reminders = async (arg, view, stale) => {
  view.innerHTML = header('TTL index', 'Reminders', 'MongoDB deletes each reminder by itself once <span class="mono">expireAt</span> passes. Its cleanup task wakes up about once a minute.') + `
  <div class="grid g21" style="align-items:start"><div class="card"><h3>Active reminders</h3><div id="rlist"></div></div>
  <div class="card"><h3>Add a reminder</h3><div class="field"><label>Message</label><input id="rMsg" value="Follow up with recruiter"></div>
    <div class="field"><label>Expires in</label><select id="rSec"><option value="60">60 seconds (demo)</option><option value="300">5 minutes</option><option value="86400">1 day</option><option value="259200">3 days</option></select></div>
    <button class="btn primary" id="rAdd">${ico('plus')} Add reminder</button></div></div>`;
  let skew = 0, items = [], seen = new Map();
  const fmtLeft = ms => { if (ms <= 0) return null; const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`; };
  const paint = () => {
    const now = Date.now() + skew;
    $('#rlist').innerHTML = items.length ? items.map(r => { const left = new Date(r.expireAt) - now, t = fmtLeft(left);
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:14px;padding:12px 0;border-bottom:1px solid var(--line)"><div><b>${esc(r.message)}</b><div class="muted num" style="font-size:12px">expires ${new Date(r.expireAt).toLocaleString('en-GB')}</div></div>
      ${t ? `<div class="cd ${left < 15000 ? 'low' : ''}">${t}</div>` : '<div class="muted pulse" style="text-align:right;font-size:12px">expired<br>waiting for the TTL sweep</div>'}</div>`; }).join('') : '<div class="empty">No active reminders.</div>';
  };
  const load = async () => {
    const d = await api('/api/reminders'); if (stale()) return; skew = new Date(d.now) - Date.now();
    const ids = new Set(d.items.map(r => r._id));
    seen.forEach((exp, id) => { if (!ids.has(id) && exp <= Date.now() + skew + 5000) toast('A reminder was removed by the TTL index', 'info'); });
    seen = new Map(d.items.map(r => [r._id, new Date(r.expireAt).getTime()])); items = d.items; paint();
  };
  $('#rAdd').onclick = async () => { try { await api('/api/reminders', {method: 'POST', body: {message: $('#rMsg').value, seconds: +$('#rSec').value}}); toast('Reminder created'); load(); } catch (e) { toast(e.message, 'err'); } };
  await load(); timers.push(setInterval(paint, 1000), setInterval(load, 7000));
};

/* =================================================================== profile */
pages.profile = async (arg, view) => {
  const {user: u, stats} = await api('/api/profile'), isStudent = u.role === 'student';
  view.innerHTML = header('Account', 'Profile', '') + `<div class="grid g21" style="align-items:start">
  <div class="card"><div style="display:flex;gap:20px;align-items:center;margin-bottom:22px"><div class="avatar big">${esc(initials(u.name))}</div>
    <div><h2 style="margin:0">${esc(u.name)}</h2><div class="muted">${esc(u.email)}</div><div style="margin-top:8px">${badge(u.role, u.role)}</div></div></div>
    <div class="row2"><div class="field"><label>Name</label><input id="pName" value="${esc(u.name)}"></div><div class="field"><label>Branch</label><select id="pBr">${opts(BRANCHES, u.branch)}</select></div></div>
    ${isStudent ? `<div class="row2"><div class="field"><label>CGPA</label><input id="pCg" type="number" step="0.01" min="0" max="10" value="${u.cgpa ?? ''}"></div><div class="field"><label>Target roles (comma separated)</label><input id="pTr" value="${esc((u.target_roles || []).join(', '))}"></div></div>` : ''}
    <button class="btn primary" id="pSave">Save profile</button>
    <div class="muted num" style="margin-top:18px;font-size:12px">Member since ${fdate(u.created_at)} &middot; last sign-in ${ago(u.last_login)}</div></div>
  <div>${isStudent && stats ? `<div class="card" style="margin-bottom:16px"><h3>Your numbers</h3><dl class="kv"><dt>Applied</dt><dd class="num">${fmt(stats.applied)}</dd><dt>Online tests</dt><dd class="num">${fmt(stats.oa)}</dd><dt>Interviews</dt><dd class="num">${fmt(stats.interview)}</dd><dt>Offers</dt><dd class="num">${fmt(stats.offer)}</dd></dl></div>` : ''}
  ${isStudent ? `<div class="card" id="resumeCard" style="margin-bottom:16px"><h3>Resume <span>stored in GridFS</span></h3><div id="rb"><div class="skel" style="height:70px"></div></div></div>` : ''}
  <div class="card"><h3>Change password</h3><div class="field"><label>Current</label><input id="pwOld" type="password" autocomplete="current-password"></div><div class="field"><label>New (6+ characters)</label><input id="pwNew" type="password" autocomplete="new-password"></div><button class="btn" id="pwBtn">Update password</button></div></div></div>`;
  if (isStudent) bindResume();
  $('#pSave').onclick = async () => {
    try {
      const body = {name: $('#pName').value, branch: $('#pBr').value}; if (isStudent) { body.cgpa = $('#pCg').value; body.target_roles = $('#pTr').value.split(','); }
      const r = await api('/api/profile', {method: 'PUT', body}); me = r.user; paintMe(); toast('Profile saved');
    } catch (e) { toast(e.message, 'err'); }
  };
  $('#pwBtn').onclick = async () => { try { await api('/api/password', {method: 'POST', body: {current: $('#pwOld').value, new: $('#pwNew').value}}); $('#pwOld').value = $('#pwNew').value = ''; toast('Password updated'); } catch (e) { toast(e.message, 'err'); } };
};

/* =================================================================== resume (GridFS) */
const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
async function bindResume() {
  const box = $('#rb'); if (!box) return;
  const upload = async file => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return toast('That file is over 2 MB.', 'err');
    const fd = new FormData(); fd.append('file', file);
    try {
      const r = await fetch('/api/resume', {method: 'POST', body: fd, credentials: 'same-origin'}), d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Upload failed');
      toast('Resume stored in GridFS'); load();
    } catch (e) { toast(e.message, 'err'); }
  };
  const load = async () => {
    const r = await api('/api/resume/info');
    if (!r.exists) {
      box.innerHTML = `<div class="drop" id="drop"><b>Drop your resume here</b><div class="muted" style="margin:4px 0 12px">PDF only, up to 2 MB</div><button class="btn sm primary" id="pick">Choose a PDF</button></div><input type="file" id="rf" accept="application/pdf" hidden>`;
      const drop = $('#drop');
      drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
      drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files[0]); };
    } else {
      box.innerHTML = `<div class="fileline"><div class="pdf">PDF</div><div><b>${esc(r.filename)}</b><div class="muted num">${kb(r.length)} &middot; uploaded ${ago(r.uploaded)}</div></div></div>
        <div class="actions" style="margin-top:14px"><a class="btn sm" target="_blank" href="/api/resume/file">Preview</a><a class="btn sm" href="/api/resume/file?download=1">Download</a><button class="btn sm" id="pick">Replace</button><button class="btn sm danger" id="rdel">Delete</button></div>
        <dl class="kv" style="margin-top:16px"><dt>Bucket</dt><dd class="mono">resumes</dd><dt>Chunks</dt><dd class="num">${r.chunks} &times; up to ${kb(r.chunk_size)}</dd><dt>File id</dt><dd class="mono" style="font-size:12px">${esc(r.id)}</dd></dl><input type="file" id="rf" accept="application/pdf" hidden>`;
      $('#rdel').onclick = async () => { if (!confirm('Delete your resume?')) return; try { await api('/api/resume', {method: 'DELETE'}); toast('Resume deleted'); load(); } catch (e) { toast(e.message, 'err'); } };
    }
    $('#pick').onclick = () => $('#rf').click(); $('#rf').onchange = e => upload(e.target.files[0]);
  };
  load();
}

/* =================================================================== performance lab */
pages.lab = async (arg, view, stale) => {
  view.innerHTML = header('explain()', 'Performance lab', 'The same query three ways. Compare how many documents MongoDB has to read.', '<button class="btn primary" id="rerun">Run again</button>') + '<div id="labBody"></div>';
  const run = async () => {
    $('#labBody').innerHTML = '<div class="grid g3">' + '<div class="card"><div class="skel" style="height:150px"></div></div>'.repeat(3) + '</div>';
    const d = await api('/api/lab'); if (stale()) return;
    const max = Math.max(...d.results.map(r => r.docs_examined), 1);
    $('#labBody').innerHTML = `<p class="muted" style="margin:0 0 16px"><span class="mono">find({student_id, status}).sort({applied_on: -1})</span> on <b class="num">${fmt(d.documents)}</b> documents.</p>
    <div class="grid g3">${d.results.map((r, i) => `<div class="card"><h3>${esc(r.case)}</h3>
      <div class="v" style="font:600 38px var(--serif)">${fmt(r.docs_examined)}</div><div class="muted" style="margin-bottom:12px">documents examined</div>
      <div class="mini">${miniBar(Math.log10(r.docs_examined + 1), Math.log10(max + 1))}</div>
      <dl class="kv" style="margin-top:14px"><dt>Plan</dt><dd class="mono">${esc(r.plan)}</dd><dt>Index</dt><dd class="mono">${esc(r.index_used)}</dd><dt>Keys read</dt><dd class="num">${fmt(r.keys_examined)}</dd><dt>Returned</dt><dd class="num">${fmt(r.docs_returned)}</dd><dt>Time</dt><dd class="num">${r.time_ms} ms</dd></dl></div>`).join('')}</div>
    <div class="card"><h3>Indexes on applications</h3><div class="tblwrap"><table class="tbl"><thead><tr><th>Name</th><th>Keys</th><th>Notes</th></tr></thead><tbody>
      ${d.indexes.map(x => `<tr><td class="mono">${esc(x.name)}</td><td class="mono">${esc(x.keys)}</td><td class="muted">${x.unique ? 'unique ' : ''}${x.ttl !== null && x.ttl !== undefined ? 'ttl ' : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
    mount($('#labBody'));
  };
  $('#rerun').onclick = run; await run();
};

/* =================================================================== admin console */
pages.admin = async (arg, view, stale) => {
  const d = await api('/api/admin/overview'); if (stale()) return;
  const t = d.totals, f = d.funnel, accent = css('--accent'), good = css('--good'), line = css('--line');
  const steps = [['Applied', f.applied, null], ['Online test', f.oa, ['applied', f.applied]], ['Interview', f.interview, ['online test', f.oa]], ['Offer', f.offer, ['interview', f.interview]]];
  const maxApps = Math.max(...d.top_companies.map(c => c.applications), 1), maxOff = Math.max(...d.sector.map(s => s.offer_rate_pct), 1);
  view.innerHTML = header('Admin console', 'Placement cell overview', `${fmt(d.students_total)} students &middot; ${fmt(t.applications)} applications`) + liveCardHtml() + `
  <div class="grid g5">
    ${kpi('Students', d.students_total, `${fmt(t.active_students)} have applied somewhere`)}
    ${kpi('Applications', t.applications, 'across all students', {id: 'kpiApps'})}
    ${kpi('Offers', t.offers, `${pct(t.offers, t.applications).toFixed(1)}% of applications`, {id: 'kpiOffers'})}
    ${kpi('Students placed', t.placed, 'with at least one offer', {hot: true})}
    ${kpi('Placement rate', pct(t.placed, d.students_total), 'placed / all students', {dec: 1, unit: '%'})}
  </div>
  <div class="grid g21">
    <div class="card"><h3>Funnel, everyone</h3>${steps.map(([name, v, prev]) => `<div class="fb"><div class="name">${name}</div><div class="bar"><i data-w="${pct(v, f.applied)}"></i></div><div class="val">${fmt(v)}<small>${prev ? pct(v, prev[1]).toFixed(0) + '% of ' + prev[0] : '&nbsp;'}</small></div></div>`).join('')}</div>
    <div class="card"><h3>Placement rate by CGPA <span>$bucket</span></h3><div class="chartbox"><canvas id="chCgpa"></canvas></div></div>
  </div>
  <div class="grid g2">
    <div class="card"><h3>By branch <span>students vs placed</span></h3><div class="chartbox"><canvas id="chBranch"></canvas></div></div>
    <div class="card"><h3>Applications, rolling 30 days</h3><div class="chartbox"><canvas id="chRoll"></canvas></div></div>
  </div>
  <div class="grid g2">
    <div class="card"><h3>Leaderboard <span>most offers</span></h3><div class="tblwrap"><table class="tbl"><thead><tr><th>Student</th><th>Branch</th><th class="n">CGPA</th><th class="n">Applied</th><th class="n">Offers</th></tr></thead><tbody>
      ${d.leaderboard.map(s => `<tr class="click" data-sid="${s._id}"><td>${esc(s.name)}</td><td>${esc(s.branch)}</td><td class="n">${s.cgpa}</td><td class="n">${s.applications}</td><td class="n" style="color:var(--accent)">${s.offers}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card"><h3>Most applied-to companies</h3><div class="tblwrap"><table class="tbl"><thead><tr><th>Company</th><th>Tier</th><th class="n">Applied</th><th>Offer rate</th></tr></thead><tbody>
      ${d.top_companies.map(c => `<tr><td>${esc(c.name)}</td><td>${badge(c.tier, c.tier)}</td><td class="n">${fmt(c.applications)}</td><td><div class="mini">${miniBar(c.applications, maxApps)}<span class="num">${c.offer_rate_pct}%</span></div></td></tr>`).join('')}</tbody></table></div></div>
  </div>
  <div class="card"><h3>Conversion by sector</h3><div class="tblwrap"><table class="tbl"><thead><tr><th>Sector</th><th class="n">Applied</th><th class="n">Interviews</th><th class="n">Offers</th><th>Offer rate</th></tr></thead><tbody>
    ${d.sector.map(s => `<tr><td>${esc(s.sector)}</td><td class="n">${fmt(s.applications)}</td><td class="n">${fmt(s.interviews)}</td><td class="n">${fmt(s.offers)}</td><td><div class="mini">${miniBar(s.offer_rate_pct, maxOff)}<span class="num">${s.offer_rate_pct}%</span></div></td></tr>`).join('')}</tbody></table></div></div>
  <div class="grid g2" style="margin-top:16px">${aiCard()}<div></div></div>`;
  mkChart('#chCgpa', {type: 'bar', data: {labels: d.by_cgpa.map(b => b.band), datasets: [{data: d.by_cgpa.map(b => b.placement_rate_pct), backgroundColor: alpha(accent, .8), borderRadius: 2}]},
    options: {scales: {x: {grid: {display: false}}, y: {beginAtZero: true, max: 100, grid: {color: line}, ticks: {callback: v => v + '%'}}}}});
  mkChart('#chBranch', {type: 'bar', data: {labels: d.by_branch.map(b => b.branch), datasets: [
    {label: 'Students', data: d.by_branch.map(b => b.students), backgroundColor: alpha(css('--muted'), .5), borderRadius: 2},
    {label: 'Placed', data: d.by_branch.map(b => b.placed), backgroundColor: alpha(good, .85), borderRadius: 2}]},
    options: {plugins: {legend: {display: true, labels: {boxWidth: 10}}}, scales: {x: {grid: {display: false}}, y: {beginAtZero: true, grid: {color: line}}}}});
  mkChart('#chRoll', {type: 'line', data: {labels: d.rolling.map(x => x.day.slice(5, 10)), datasets: [{data: d.rolling.map(x => x.rolling_30d), borderColor: accent, backgroundColor: alpha(accent, .14), fill: true, tension: .3, pointRadius: 0, borderWidth: 2}]},
    options: {interaction: {intersect: false, mode: 'index'}, scales: {x: {grid: {display: false}, ticks: {maxTicksLimit: 8}}, y: {beginAtZero: true, grid: {color: line}}}}});
  $$('tr[data-sid]', view).forEach(tr => tr.onclick = () => { location.hash = '#/student/' + tr.dataset.sid; });
  mount(view); bindAI(''); bindLive(view);
};

const S = {q: '', branch: '', sort: 'name', dir: 'asc', skip: 0, limit: 15};
pages.students = async (arg, view, stale) => {
  view.innerHTML = header('Admin console', 'Students', 'Everyone registered. Open a profile to see their full pipeline (read-only).') + `
  <div class="card" style="margin-bottom:16px;animation:none"><div class="actions">
    <div class="search">${ico('search')}<input id="sq" placeholder="Search name or email" value="${esc(S.q)}"></div>
    <select id="sb" style="width:auto"><option value="">All branches</option>${opts(BRANCHES, S.branch)}</select>
    <select id="ss" style="width:auto">${[['name', 'Sort: name'], ['cgpa', 'Sort: CGPA'], ['applications', 'Sort: applications'], ['offers', 'Sort: offers'], ['joined', 'Sort: joined']].map(([v, l]) => `<option value="${v}"${S.sort === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
    <div class="seg" id="sd"><button data-d="asc" class="${S.dir === 'asc' ? 'on' : ''}">Asc</button><button data-d="desc" class="${S.dir === 'desc' ? 'on' : ''}">Desc</button></div></div></div>
  <div class="card" style="animation:none"><div id="sl"></div></div>`;
  const load = async () => {
    const p = new URLSearchParams({q: S.q, branch: S.branch, sort: S.sort, dir: S.dir, skip: S.skip, limit: S.limit});
    const d = await api('/api/admin/students?' + p); if (stale()) return;
    $('#sl').innerHTML = `<div class="tblwrap"><table class="tbl"><thead><tr><th>Student</th><th>Branch</th><th class="n">CGPA</th><th class="n">Applied</th><th class="n">Offers</th><th>Last applied</th><th>Last sign-in</th><th>Resume</th></tr></thead><tbody>
      ${d.rows.map(s => `<tr class="click" data-sid="${s._id}"><td><div style="display:flex;gap:12px;align-items:center"><div class="avatar" style="width:30px;height:30px;font-size:11px">${esc(initials(s.name))}</div><div><b>${esc(s.name)}</b><div class="muted" style="font-size:12px">${esc(s.email)}</div></div></div></td>
        <td>${esc(s.branch || '-')}</td><td class="n">${s.cgpa ?? '-'}</td><td class="n">${fmt(s.applications)}</td><td class="n" style="${s.offers ? 'color:var(--accent)' : ''}">${s.offers}</td><td class="muted">${fdate(s.last_applied)}</td><td class="muted">${ago(s.last_login)}</td><td>${s.has_resume ? '<span class="badge b-offer">PDF</span>' : '<span class="muted">-</span>'}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">No students match.</td></tr>'}</tbody></table></div>
      <div class="pager"><span>${d.total ? `${S.skip + 1}-${Math.min(S.skip + S.limit, d.total)} of ${fmt(d.total)}` : '0 results'}</span><span class="actions"><button class="btn sm" id="pv" ${S.skip ? '' : 'disabled'}>Previous</button><button class="btn sm" id="nx" ${S.skip + S.limit < d.total ? '' : 'disabled'}>Next</button></span></div>`;
    $$('#sl tr[data-sid]').forEach(tr => tr.onclick = () => { location.hash = '#/student/' + tr.dataset.sid; });
    $('#pv').onclick = () => { S.skip = Math.max(0, S.skip - S.limit); load(); }; $('#nx').onclick = () => { S.skip += S.limit; load(); };
  };
  let deb; $('#sq').oninput = e => { clearTimeout(deb); deb = setTimeout(() => { S.q = e.target.value.trim(); S.skip = 0; load(); }, 260); };
  $('#sb').onchange = e => { S.branch = e.target.value; S.skip = 0; load(); };
  $('#ss').onchange = e => { S.sort = e.target.value; S.skip = 0; load(); };
  $$('#sd button').forEach(b => b.onclick = () => { S.dir = b.dataset.d; $$('#sd button').forEach(x => x.classList.toggle('on', x === b)); S.skip = 0; load(); });
  await load();
};
pages.student = (id, view, stale) => overviewView(view, {sid: id, adminView: true, stale});

pages.companies = async (arg, view, stale) => {
  const d = await api('/api/admin/companies'); if (stale()) return;
  const C = {q: '', sector: '', sort: 'applications', dir: -1}, max = Math.max(...d.items.map(c => c.offer_rate_pct), 1);
  view.innerHTML = header('Admin console', 'Companies', `${d.items.length} companies, ranked by how often students apply`) + `<div class="card" style="margin-bottom:16px;animation:none"><div class="actions">
    <div class="search">${ico('search')}<input id="cq" placeholder="Search company"></div><select id="cs" style="width:auto"><option value="">All sectors</option>${opts(SECTORS.slice(0, 6))}</select></div></div>
    <div class="card tblwrap" style="animation:none"><table class="tbl"><thead id="ch"></thead><tbody id="cb"></tbody></table></div>`;
  const COLS = [['name', 'Company'], ['sector', 'Sector'], ['tier', 'Tier'], ['applications', 'Applied', 'n'], ['interviews', 'Interviews', 'n'], ['offers', 'Offers', 'n'], ['offer_rate_pct', 'Offer rate']];
  const draw = () => {
    const rows = d.items.filter(c => (!C.q || c.name.toLowerCase().includes(C.q)) && (!C.sector || c.sector === C.sector))
      .sort((a, b) => (a[C.sort] > b[C.sort] ? 1 : a[C.sort] < b[C.sort] ? -1 : 0) * C.dir);
    $('#ch').innerHTML = `<tr>${COLS.map(([k, l, c]) => `<th class="sort ${c || ''}" data-k="${k}">${l}${C.sort === k ? `<span class="arr"> ${C.dir > 0 ? '&#9650;' : '&#9660;'}</span>` : ''}</th>`).join('')}</tr>`;
    $('#cb').innerHTML = rows.slice(0, 100).map(c => `<tr><td>${esc(c.name)}</td><td class="muted">${esc(c.sector)}</td><td>${badge(c.tier, c.tier)}</td><td class="n">${fmt(c.applications)}</td><td class="n">${fmt(c.interviews)}</td><td class="n">${fmt(c.offers)}</td><td><div class="mini">${miniBar(c.offer_rate_pct, max)}<span class="num">${c.offer_rate_pct}%</span></div></td></tr>`).join('') || '<tr><td colspan="7" class="empty">No company matches.</td></tr>';
    $$('#ch th').forEach(th => th.onclick = () => { C.dir = C.sort === th.dataset.k ? -C.dir : 1; C.sort = th.dataset.k; draw(); }); mount($('#cb'));
  };
  $('#cq').oninput = e => { C.q = e.target.value.trim().toLowerCase(); draw(); }; $('#cs').onchange = e => { C.sector = e.target.value; draw(); };
  draw();
};

/* =================================================================== live activity (admin) */
const liveCardHtml = () => `<div class="card" style="margin-bottom:16px"><h3>Live activity <span class="livepill"><i></i> streaming from MongoDB</span></h3>
  <div class="live-grid"><div><div class="chartbox" style="height:118px"><canvas id="chLive"></canvas></div>
    <div class="live-stats"><div><b id="lvApp" class="num">0</b><span>applications</span></div><div><b id="lvRound" class="num">0</b><span>rounds</span></div><div><b id="lvOffer" class="num">0</b><span>offers</span></div><div><b id="lvReg" class="num">0</b><span>registrations</span></div></div>
    <div class="actions" style="margin-top:14px"><button class="btn sm" id="simBtn">Simulate live traffic</button><button class="btn sm ghost" id="simClean">Remove simulated data</button></div>
    <div class="muted" id="simInfo" style="font-size:12.5px;margin-top:8px">Events since you opened this page. Real actions by students appear here instantly.</div></div>
  <div class="feed" id="feed"></div></div></div>`;
async function bindLive(view) {
  const feed = $('#feed'), buckets = Array(24).fill(0), accent = css('--accent'), line = css('--line');
  const addItem = (e, fresh) => {
    const el = document.createElement('div'); el.className = `fi k-${e.kind}${fresh ? ' new' : ''}`;
    el.innerHTML = `<time>${new Date(e.ts).toLocaleTimeString('en-GB')}</time><span>${esc(e.text)}</span>`; feed.prepend(el);
    while (feed.children.length > 14) feed.lastChild.remove();
  };
  const chart = mkChart('#chLive', {type: 'line', data: {labels: buckets.map(() => ''), datasets: [{data: buckets, borderColor: accent, backgroundColor: alpha(accent, .15), fill: true, tension: .35, pointRadius: 0, borderWidth: 2}]},
    options: {animation: {duration: 250}, scales: {x: {display: false}, y: {beginAtZero: true, ticks: {precision: 0, maxTicksLimit: 3}, grid: {color: line}}}}});
  const bump = (id, n = 1) => { const el = $('#' + id); if (!el) return; el.textContent = (parseInt(el.textContent.replace(/,/g, ''), 10) + n).toLocaleString('en-IN'); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); };
  const hist = await api('/api/admin/events'); hist.items.forEach(e => addItem(e, false));
  const map = {application: 'lvApp', round: 'lvRound', offer: 'lvOffer', registration: 'lvReg'};
  streamHandlers.add(d => {
    if (d.kind === 'hello' || d.kind === 'notify') return;
    addItem(d, true); buckets[buckets.length - 1]++; if (chart) chart.update('none');
    if (map[d.kind]) bump(map[d.kind]);
    if (d.kind === 'application' || d.kind === 'registration') bump('kpiApps');
    if (d.kind === 'offer') bump('kpiOffers');
  });
  timers.push(setInterval(() => { buckets.shift(); buckets.push(0); if (chart) chart.update(); }, 5000));
  const sim = $('#simBtn'), paint = s => { sim.textContent = s.on ? `Stop simulation (${s.made} events)` : 'Simulate live traffic'; sim.classList.toggle('primary', s.on); };
  let state = await api('/api/admin/simulate'); paint(state);
  sim.onclick = async () => { state = await api('/api/admin/simulate', {method: 'POST', body: {on: !state.on}}); paint(state); if (state.on) toast('Simulated students are now applying. Watch the feed.', 'info'); };
  timers.push(setInterval(async () => { if (state.on) { state = await api('/api/admin/simulate'); paint(state); } }, 3000));
  $('#simClean').onclick = async () => { const r = await api('/api/admin/simulate/clean', {method: 'POST', body: {}}); state.on = false; paint(state); toast(`Removed ${r.deleted} simulated applications`); };
}

/* =================================================================== campus drives */
pages.drives = (arg, view, stale) => me.role === 'admin' ? adminDrives(view, stale) : studentDrives(view, stale);
const chips = d => `<span class="chip">CGPA ${d.min_cgpa}+</span>` + d.branches.map(b => `<span class="chip">${esc(b)}</span>`).join('');
async function studentDrives(view, stale) {
  view.innerHTML = header('Placement cell', 'Campus drives', 'Posted by the placement cell. Eligibility is checked against your CGPA and branch. Register in one click.') + '<div id="dv"></div>';
  let seen = null;
  const card = (d, fresh) => `<div class="card drive ${fresh ? 'fresh' : ''} ${d.status === 'closed' || (!d.eligible && !d.is_registered) ? 'dim' : ''}">
    <div><span class="eyebrow">${esc(d.role)}</span><h2>${esc(d.company)}</h2></div>
    <div class="pk">${d.package_lpa ? d.package_lpa : '-'}<small> LPA</small></div>
    <div class="meta"><span>Drive ${rel(d.date)}</span><span class="num">${fdate(d.date)}</span></div>
    <div>${chips(d)}</div>
    <div class="meta"><span class="num">${fmt(d.registered)} registered</span>${d.register_by ? `<span>register by ${fdate(d.register_by)}</span>` : ''}</div>
    ${d.is_registered ? '<button class="btn" disabled>Registered</button>' : d.status === 'closed' ? '<button class="btn" disabled>Closed</button>'
      : d.eligible ? `<button class="btn primary" data-reg="${d.id}">Register</button>` : `<div class="muted" style="font-size:12.5px">Not eligible: ${esc(d.reasons.join(', '))}</div>`}</div>`;
  const load = async () => {
    const {items} = await api('/api/drives'); if (stale()) return;
    const fresh = new Set(seen ? items.filter(d => !seen.has(d.id)).map(d => d.id) : []); seen = new Set(items.map(d => d.id));
    const open = items.filter(d => d.status === 'open' && d.eligible && !d.is_registered), mine = items.filter(d => d.is_registered),
      no = items.filter(d => d.status === 'open' && !d.eligible && !d.is_registered), closed = items.filter(d => d.status === 'closed' && !d.is_registered);
    const sec = (t, list, empty) => list.length || empty ? `<h3 class="lbl" style="margin:22px 0 12px">${t}</h3><div class="grid g3">${list.map(d => card(d, fresh.has(d.id))).join('') || `<div class="muted">${empty}</div>`}</div>` : '';
    $('#dv').innerHTML = sec('Open for you', open, 'Nothing open right now. You will get a notification when a new drive is posted.') + sec('You registered', mine) + sec('Not eligible', no) + sec('Closed', closed);
    $$('#dv [data-reg]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { await api(`/api/drives/${b.dataset.reg}/register`, {method: 'POST', body: {}}); toast('Registered. It is now in your applications.'); load(); }
      catch (e) { toast(e.message, 'err'); b.disabled = false; }
    });
  };
  streamHandlers.add(d => { if (d.kind === 'notify') load(); });
  await load();
}
async function adminDrives(view, stale) {
  view.innerHTML = header('Placement cell', 'Drives', 'Post a drive, notify exactly the students who qualify, and watch registrations arrive live.', `<button class="btn primary" id="newDrive">${ico('plus')} Post a drive</button>`) + '<div class="grid g3" id="dg"></div>';
  const load = async () => {
    const {items} = await api('/api/drives'); if (stale()) return;
    $('#dg').innerHTML = items.map(d => `<div class="card drive ${d.status === 'closed' ? 'dim' : ''}" data-id="${d.id}" style="cursor:pointer">
      <div style="display:flex;justify-content:space-between"><div><span class="eyebrow">${esc(d.role)}</span><h2>${esc(d.company)}</h2></div>${badge(d.status === 'open' ? 'offer' : 'rejected', d.status)}</div>
      <div class="pk">${d.package_lpa ? d.package_lpa : '-'}<small> LPA</small></div><div class="meta"><span>Drive ${rel(d.date)}</span><span class="num">${fdate(d.date)}</span></div><div>${chips(d)}</div>
      <div><div class="meta"><span class="num"><b>${fmt(d.registered)}</b> registered</span><span class="num">${fmt(d.eligible_count)} eligible</span></div><div class="prog" style="margin-top:6px"><i style="width:${Math.min(100, pct(d.registered, d.eligible_count))}%"></i></div></div></div>`).join('');
    $$('#dg .drive').forEach(c => c.onclick = () => openRegistrants(items.find(x => x.id === c.dataset.id), load));
  };
  $('#newDrive').onclick = () => openDriveForm(load);
  const refresh = debounce(load, 500);
  streamHandlers.add(d => { if (d.kind === 'registration' || d.kind === 'drive') refresh(); });
  await load();
}
async function openRegistrants(d, reload) {
  openDrawer('<div class="bd"><div class="skel" style="height:24px;width:60%"></div></div>');
  const {items} = await api(`/api/admin/drives/${d.id}/registrants`);
  $('#drawer').innerHTML = `<div class="hd"><div><span class="eyebrow">${esc(d.role)}</span><h2>${esc(d.company)}</h2><div class="muted num">${fmt(d.registered)} registered &middot; ${fmt(d.eligible_count)} eligible</div></div><button class="btn ghost sm" id="dx">${ico('x')}</button></div>
    <div class="bd"><div class="actions" style="margin-bottom:16px">${items.some(s => s.has_resume) ? `<a class="btn sm primary" href="/api/admin/drives/${d.id}/resumes.zip">Download ${items.filter(s => s.has_resume).length} resumes (ZIP)</a>` : ''}${d.status === 'open' ? '<button class="btn danger sm" id="closeDrive">Close this drive</button>' : ''}</div>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>Student</th><th>Branch</th><th class="n">CGPA</th><th>Resume</th></tr></thead><tbody>
    ${items.map(s => `<tr class="click" data-sid="${s.student_id}"><td><b>${esc(s.name)}</b><div class="muted" style="font-size:12px">${esc(s.email)}</div></td><td>${esc(s.branch)}</td><td class="n">${s.cgpa}</td><td>${s.has_resume ? `<a class="badge b-offer" target="_blank" href="/api/resume/file?student_id=${s.student_id}" onclick="event.stopPropagation()">PDF</a>` : '<span class="muted">-</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No registrations yet.</td></tr>'}</tbody></table></div>${items.length >= 300 ? '<div class="muted">Showing the first 300.</div>' : ''}</div>`;
  $('#dx').onclick = closeDrawer;
  $$('#drawer tr[data-sid]').forEach(tr => tr.onclick = () => { closeDrawer(); location.hash = '#/student/' + tr.dataset.sid; });
  if ($('#closeDrive')) $('#closeDrive').onclick = async () => { await api(`/api/admin/drives/${d.id}/close`, {method: 'POST', body: {}}); toast('Drive closed'); closeDrawer(); reload(); };
}
async function openDriveForm(onSaved) {
  if (!companiesCache) companiesCache = (await api('/api/companies')).items;
  const soon = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  openModal(`<h2>Post a campus drive</h2><p class="muted" style="margin:0 0 16px">Only students who match the rules are notified.</p>
    <datalist id="cl2">${companiesCache.map(c => `<option value="${esc(c.name)}"></option>`).join('')}</datalist>
    <div class="row2"><div class="field"><label>Company</label><input id="dvCo" list="cl2" autocomplete="off"></div><div class="field"><label>Role</label><input id="dvRole" value="Software Engineer"></div></div>
    <div class="row2"><div class="field"><label>Package (LPA)</label><input id="dvPkg" type="number" step="0.5" min="0" value="12"></div><div class="field"><label>Minimum CGPA</label><input id="dvCg" type="number" step="0.1" min="0" max="10" value="7"></div></div>
    <div class="row2"><div class="field"><label>Drive date</label><input id="dvDate" type="date" value="${soon(10)}"></div><div class="field"><label>Register by</label><input id="dvBy" type="date" value="${soon(8)}"></div></div>
    <div class="field"><label>Eligible branches</label><div class="chk" id="dvBr">${BRANCHES.slice(0, 5).map((b, i) => `<label><input type="checkbox" value="${b}"${i < 2 ? ' checked' : ''}> ${b}</label>`).join('')}</div></div>
    <div class="field"><label>Description</label><textarea id="dvDesc" style="min-height:60px">On-campus drive. Online test, technical interview, HR.</textarea></div>
    <div class="elig" id="elig">Counting eligible students...</div>
    <div class="actions" style="justify-content:flex-end"><button class="btn" id="dvCancel">Cancel</button><button class="btn primary" id="dvSave">Post and notify</button></div>`);
  const upd = debounce(async () => {
    const br = $$('#dvBr input:checked').map(x => x.value).join(',');
    try { const r = await api(`/api/admin/eligible?min_cgpa=${encodeURIComponent($('#dvCg').value || 0)}&branches=${br}`); $('#elig').innerHTML = `<b class="num">${fmt(r.count)}</b> of ${fmt(r.total)} students will be notified`; } catch (_) { /* modal closed */ }
  }, 180);
  $$('#dvCg, #dvBr input').forEach(el => { el.oninput = upd; el.onchange = upd; }); upd();
  $('#dvCancel').onclick = closeDrawer;
  $('#dvSave').onclick = async () => {
    try {
      const r = await api('/api/admin/drives', {method: 'POST', body: {company: $('#dvCo').value, role: $('#dvRole').value, package_lpa: $('#dvPkg').value, min_cgpa: $('#dvCg').value, date: $('#dvDate').value, register_by: $('#dvBy').value, branches: $$('#dvBr input:checked').map(x => x.value), description: $('#dvDesc').value}});
      closeDrawer(); toast(`Drive posted. ${fmt(r.notified)} students notified.`); companiesCache = null; onSaved && onSaved();
    } catch (e) { toast(e.message, 'err'); }
  };
}

/* =================================================================== live stream, bell, palette */
function setLive(on) { const t = $('#liveTag'); t.classList.toggle('on', on); $('span', t).textContent = on ? 'live' : 'reconnecting'; }
function setBell(n) { const b = $('#bellBtn'); b.innerHTML = ico('bell') + (n ? `<span class="bn">${n > 99 ? '99+' : n}</span>` : ''); }
async function refreshBell(announce) {
  if (me.role !== 'student') return;
  const d = await api('/api/notifications'); setBell(d.unread);
  if (announce) { const b = $('.bn'); if (b) { b.classList.add('pulse'); } toast(announce, 'info'); }
}
async function openNotifs() {
  const d = await api('/api/notifications');
  openDrawer(`<div class="hd"><div><span class="eyebrow">Inbox</span><h2>Notifications</h2></div><button class="btn ghost sm" id="dx">${ico('x')}</button></div><div class="bd">
    ${d.unread ? '<button class="btn sm" id="readAll" style="margin-bottom:14px">Mark all as read</button>' : ''}
    ${d.items.map(n => `<div class="nu ${n.read ? '' : 'warn'}" data-go="#/drives" style="${n.read ? 'opacity:.6' : ''}"><b>${esc(n.title)}</b><span>${esc(n.body || '')} &middot; ${ago(n.created_at)}</span></div>`).join('') || '<div class="empty">No notifications yet.</div>'}</div>`);
  $('#dx').onclick = closeDrawer;
  $$('#drawer .nu[data-go]').forEach(el => el.onclick = () => { closeDrawer(); location.hash = '#/drives'; });
  if ($('#readAll')) $('#readAll').onclick = async () => { await api('/api/notifications/read', {method: 'POST', body: {}}); setBell(0); openNotifs(); };
}
function startStream() {
  const es = new EventSource('/api/stream');
  es.onopen = () => setLive(true); es.onerror = () => setLive(false);
  es.onmessage = e => {
    const d = JSON.parse(e.data); if (d.kind === 'hello') { setLive(true); return; }
    if (d.kind === 'notify') refreshBell(d.title || 'New notification');
    streamHandlers.forEach(h => h(d));
  };
}

const PAL = {open: false, idx: 0, items: []};
function palCommands() {
  const go = [].concat(...NAV[me.role].map(([, items]) => items)).map(([k, label]) => ({g: 'Go to', t: label, run: () => { location.hash = '#/' + k; }}));
  const act = [{g: 'Actions', t: 'Switch theme', run: () => $('#themeBtn').click()}, {g: 'Actions', t: 'Sign out', run: () => $('#logoutBtn').click()}];
  if (me.role === 'student') act.unshift({g: 'Actions', t: 'Add an application', run: () => openAdd(() => render())}, {g: 'Actions', t: 'Open notifications', run: openNotifs});
  return [...go, ...act];
}
async function palSearch(q) {
  const cmds = palCommands().filter(c => !q || c.t.toLowerCase().includes(q.toLowerCase()));
  let hits = [];
  if (q.length >= 2) {
    try {
      if (me.role === 'student') hits = (await api('/api/applications?limit=6&q=' + encodeURIComponent(q))).items.map(i => ({g: 'Your applications', t: `${i.company}, ${i.role}`, s: STATUS[i.status], run: () => openApp(i._id, false, () => render())}));
      else hits = (await api('/api/admin/students?limit=6&q=' + encodeURIComponent(q))).rows.map(s => ({g: 'Students', t: s.name, s: `${s.branch}, CGPA ${s.cgpa}`, run: () => { location.hash = '#/student/' + s._id; }}));
    } catch (_) { hits = []; }
  }
  PAL.items = [...hits, ...cmds]; PAL.idx = 0; palDraw();
}
function palDraw() {
  let last = '';
  $('#pall').innerHTML = PAL.items.map((it, i) => { const head = it.g !== last ? `<div class="pgrp">${it.g}</div>` : ''; last = it.g;
    return `${head}<div class="pi ${i === PAL.idx ? 'act' : ''}" data-i="${i}"><span>${esc(it.t)}</span><small>${esc(it.s || '')}</small></div>`; }).join('') || '<div class="empty">No matches</div>';
  $$('#pall .pi').forEach(el => { el.onmousemove = () => { PAL.idx = +el.dataset.i; $$('#pall .pi').forEach(x => x.classList.toggle('act', x === el)); }; el.onclick = () => palRun(+el.dataset.i); });
  $('#pall .act')?.scrollIntoView({block: 'nearest'});
}
function palRun(i) { const it = PAL.items[i]; palClose(); if (it) it.run(); }
function palOpen() { PAL.open = true; $('#pal').classList.add('on'); $('#palq').value = ''; $('#palq').focus(); palSearch(''); }
function palClose() { PAL.open = false; $('#pal').classList.remove('on'); }
function bindPalette() {
  $('#kBtn').onclick = palOpen; $('#pal').onclick = e => { if (e.target.id === 'pal') palClose(); };
  $('#palq').oninput = debounce(e => palSearch(e.target.value.trim()), 160);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); PAL.open ? palClose() : palOpen(); return; }
    if (!PAL.open) return;
    if (e.key === 'Escape') palClose();
    else if (e.key === 'ArrowDown') { e.preventDefault(); PAL.idx = Math.min(PAL.items.length - 1, PAL.idx + 1); palDraw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); PAL.idx = Math.max(0, PAL.idx - 1); palDraw(); }
    else if (e.key === 'Enter') { e.preventDefault(); palRun(PAL.idx); }
  });
}

/* =================================================================== boot */
function paintMe() {
  $('#meAvatar').textContent = initials(me.name); $('#meName').textContent = me.name; $('#meEmail').textContent = me.email;
  $('#roleTag').textContent = me.role === 'admin' ? 'Admin console' : 'Student workspace';
}
const ADMIN_PAGES = ['admin', 'students', 'student', 'companies'], STUDENT_PAGES = ['overview', 'applications', 'jd', 'reminders'];
async function render() {
  cleanup(); closeDrawer();
  const my = ++token, stale = () => my !== token;
  const hash = location.hash.replace(/^#\/?/, '') || (me.role === 'admin' ? 'admin' : 'overview'), [page, arg] = hash.split('/');
  if ((me.role !== 'admin' && ADMIN_PAGES.includes(page)) || (me.role === 'admin' && STUDENT_PAGES.includes(page))) { location.hash = me.role === 'admin' ? '#/admin' : '#/overview'; return; }
  setActive(page === 'student' ? 'students' : page);
  const view = $('#view'); view.innerHTML = skeleton(); window.scrollTo(0, 0);
  try { if (!pages[page]) throw new Error('That page does not exist.'); await pages[page](arg, view, stale); }
  catch (e) { if (!stale()) view.innerHTML = `<div class="card empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p></div>`; }
}
(async () => {
  try { me = (await api('/api/me')).user; } catch (_) { return; }
  buildNav(); paintMe(); bindPalette(); startStream();
  if (me.role === 'student') { setBell(0); refreshBell(); $('#bellBtn').onclick = openNotifs; } else $('#bellBtn').classList.add('hide');
  $('#logoutBtn').innerHTML = ico('out') + ' Sign out';
  $('#logoutBtn').onclick = async () => { try { await api('/api/logout', {method: 'POST', body: {}}); } finally { location.href = '/login'; } };
  $('#themeBtn').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
  setTheme(document.documentElement.dataset.theme || 'dark', false);
  window.addEventListener('hashchange', render); render();
})();
})();
