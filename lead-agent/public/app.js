/* SiteScout frontend — vanilla JS single-page app. */

const $ = (sel, root = document) => root.querySelector(sel);
const main = $('#main');

let state = null; // last /api/state payload
let lastSearch = null; // last /api/search payload
let searching = false;
let chatBusy = false;

/* ---------------- helpers ---------------- */

const fmtR = (n) => 'R' + Math.round(Number(n) || 0).toLocaleString('en-ZA');
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let toastTimer;
function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3500);
}

async function refreshState() {
  state = await api('/api/state');
  const newCount = state.leads.filter((l) => l.status === 'new').length;
  $('#leads-badge').textContent = newCount || '';
  const s = state.stats;
  $('#goal-chip').innerHTML = `This month: <strong>${fmtR(s.revenueThisMonth)}</strong> of <strong>${fmtR(s.monthlyTarget)}</strong>`;
}

const OUTCOME_LABELS = {
  'no-answer': 'No answer',
  'not-interested': 'Not interested',
  callback: 'Call back later',
  interested: 'Interested',
  meeting: 'Meeting booked',
  sale: 'Sale closed 🎉'
};

const STATUS_LABELS = {
  new: 'New',
  called: 'Called',
  interested: 'Interested',
  meeting: 'Meeting',
  won: 'Won',
  lost: 'Lost'
};

const WEBSITE_PILLS = {
  none: '<span class="pill none">No website</span>',
  social: '<span class="pill social">Social only</span>',
  website: '<span class="pill website">Has website</span>'
};

/* ---------------- routing ---------------- */

const VIEWS = { dashboard, find, leads, calls, partner, settings };

function currentView() {
  const name = (location.hash || '#/dashboard').replace('#/', '').split('?')[0];
  return VIEWS[name] ? name : 'dashboard';
}

async function render() {
  const view = currentView();
  document.querySelectorAll('#nav a').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === view);
  });
  try {
    if (!state) await refreshState();
    VIEWS[view]();
  } catch (err) {
    main.innerHTML = `<div class="empty-state">Could not load: ${esc(err.message)}</div>`;
  }
}

window.addEventListener('hashchange', render);

/* ---------------- dashboard ---------------- */

function dashboard() {
  const s = state.stats;
  const callPct = Math.min(100, (s.callsToday / s.dailyCallGoal) * 100);
  const revPct = Math.min(100, s.monthlyTarget ? (s.revenueThisMonth / s.monthlyTarget) * 100 : 0);
  const newLeads = state.leads.filter((l) => l.status === 'new').length;
  const followUps = state.leads.filter((l) => ['interested', 'meeting', 'callback'].includes(l.status)).length;
  const setupNeeded = !state.config.hasGoogleKey || !state.config.hasAnthropicKey;

  main.innerHTML = `
    <div class="page-head">
      <h1>Dashboard</h1>
      <p>${new Date().toDateString()} — let's get you to ${fmtR(s.monthlyTarget)} this month.</p>
    </div>
    ${setupNeeded ? `<div class="card mt" style="margin-bottom:14px;border-color:var(--status-warning)">
        <strong>Finish setup:</strong>
        <span style="color:var(--text-secondary)">
          ${!state.config.hasGoogleKey ? 'add your Google Maps key to find leads' : ''}
          ${!state.config.hasGoogleKey && !state.config.hasAnthropicKey ? ' and ' : ''}
          ${!state.config.hasAnthropicKey ? 'add your Anthropic key to unlock the AI partner' : ''}
        </span> — <a class="ext" href="#/settings">open Settings</a>
      </div>` : ''}
    <div class="grid-tiles">
      <div class="card tile">
        <div class="tile-label">Calls today</div>
        <div class="tile-value">${s.callsToday}<span style="font-size:15px;color:var(--text-muted)"> / ${s.dailyCallGoal}</span></div>
        <div class="progress"><i style="width:${callPct}%"></i></div>
        <div class="tile-sub">${s.callsToday >= s.dailyCallGoal ? '<span class="up">Daily goal hit ✓</span>' : `${s.dailyCallGoal - s.callsToday} more to hit today's goal`}</div>
      </div>
      <div class="card tile">
        <div class="tile-label">Leads found today</div>
        <div class="tile-value">${s.leadsToday}<span style="font-size:15px;color:var(--text-muted)"> / ${s.dailyLeadGoal}</span></div>
        <div class="progress"><i style="width:${Math.min(100, (s.leadsToday / s.dailyLeadGoal) * 100)}%"></i></div>
        <div class="tile-sub">${newLeads} to contact · ${followUps} follow-up${followUps === 1 ? '' : 's'} in play</div>
      </div>
      <div class="card tile">
        <div class="tile-label">Pipeline value</div>
        <div class="tile-value">${fmtR(s.pipeline)}</div>
        <div class="tile-sub">interested + meetings booked</div>
      </div>
      <div class="card tile">
        <div class="tile-label">Revenue this month</div>
        <div class="tile-value">${fmtR(s.revenueThisMonth)}</div>
        <div class="progress"><i style="width:${revPct}%"></i></div>
        <div class="tile-sub">${Math.round(revPct)}% of ${fmtR(s.monthlyTarget)} target · ${s.dealsWonThisMonth} deal${s.dealsWonThisMonth === 1 ? '' : 's'} won</div>
      </div>
    </div>
    <div class="row-2">
      <div class="card">
        <h2>Calls per day <span class="h2-sub">last 14 days</span></h2>
        <div class="chart-wrap" id="chart"></div>
      </div>
      <div class="card">
        <h2>Next actions</h2>
        <div id="next-actions"></div>
      </div>
    </div>`;

  drawCallsChart($('#chart'), state.callsPerDay, s.dailyCallGoal);
  renderNextActions($('#next-actions'));
}

function renderNextActions(el) {
  const items = [];
  const s = state.stats;
  if (!state.config.hasGoogleKey) {
    items.push(`<a class="ext" href="#/settings">Add your Google Maps key</a> so I can start finding leads.`);
  } else if (s.leadsToday < s.dailyLeadGoal) {
    items.push(`Find <strong>${s.dailyLeadGoal - s.leadsToday}</strong> more leads to hit today's ${s.dailyLeadGoal}-lead goal — <a class="ext" href="#/find">run a scan</a>.`);
  }
  if (s.callsToday < s.dailyCallGoal) {
    items.push(`Make <strong>${s.dailyCallGoal - s.callsToday}</strong> more calls to hit today's goal.`);
  }
  const followUps = state.leads.filter((l) => ['interested', 'meeting'].includes(l.status));
  for (const l of followUps.slice(0, 4)) {
    items.push(`Follow up with <strong>${esc(l.name)}</strong> (${STATUS_LABELS[l.status].toLowerCase()}${l.dealValue ? ', ' + fmtR(l.dealValue) : ''}).`);
  }
  if (s.revenueThisMonth < s.monthlyTarget && state.config.hasAnthropicKey) {
    items.push(`<a class="ext" href="#/partner">Ask your AI partner</a> for today's game plan.`);
  }
  if (!items.length) items.push('All caught up. Go find more businesses to help! 🚀');
  el.innerHTML = `<ul style="list-style:none;display:flex;flex-direction:column;gap:10px;color:var(--text-secondary)">
    ${items.map((i) => `<li>→ ${i}</li>`).join('')}</ul>`;
}

/* ---------------- calls chart (SVG) ---------------- */

function drawCallsChart(container, rows, goal) {
  const W = 640, H = 230;
  const pad = { top: 18, right: 14, bottom: 30, left: 30 };
  const iw = W - pad.left - pad.right;
  const ih = H - pad.top - pad.bottom;
  const maxVal = Math.max(goal, ...rows.map((r) => r.count), 4);
  const yMax = Math.ceil(maxVal / 4) * 4;
  const slot = iw / rows.length;
  const barW = Math.min(22, slot * 0.55);
  const y = (v) => pad.top + ih - (v / yMax) * ih;

  const ticks = [0, yMax / 2, yMax];
  const maxCount = Math.max(...rows.map((r) => r.count));
  const parts = [];

  for (const t of ticks) {
    parts.push(`<line x1="${pad.left}" x2="${W - pad.right}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)" stroke-width="1"/>`);
    parts.push(`<text x="${pad.left - 7}" y="${y(t) + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${t}</text>`);
  }
  // goal line
  parts.push(`<line x1="${pad.left}" x2="${W - pad.right}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--text-muted)" stroke-width="1" stroke-dasharray="4 4"/>`);
  parts.push(`<text x="${W - pad.right}" y="${y(goal) - 5}" text-anchor="end" font-size="10" fill="var(--text-muted)">goal ${goal}</text>`);

  rows.forEach((r, i) => {
    const cx = pad.left + slot * i + slot / 2;
    const x = cx - barW / 2;
    const h = Math.max(0, y(0) - y(r.count));
    const top = y(r.count);
    const rr = Math.min(4, h);
    if (r.count > 0) {
      // bar with rounded data-end only, anchored flat to the baseline
      parts.push(`<path class="bar" d="M${x},${y(0)} L${x},${top + rr} Q${x},${top} ${x + rr},${top} L${x + barW - rr},${top} Q${x + barW},${top} ${x + barW},${top + rr} L${x + barW},${y(0)} Z" fill="var(--series-1)"/>`);
    }
    // selective direct labels: today and the best day only
    const isToday = i === rows.length - 1;
    if (r.count > 0 && (isToday || (r.count === maxCount && maxCount > 0))) {
      parts.push(`<text x="${cx}" y="${top - 6}" text-anchor="middle" font-size="10" font-weight="600" fill="var(--text-secondary)">${r.count}</text>`);
    }
    if (i % 2 === rows.length % 2) {
      const d = new Date(r.day + 'T00:00:00');
      parts.push(`<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })}</text>`);
    }
    // invisible hover hit target, wider than the mark
    parts.push(`<rect class="bar-hit" data-i="${i}" x="${pad.left + slot * i}" y="${pad.top}" width="${slot}" height="${ih}" fill="transparent"/>`);
  });

  parts.push(`<line x1="${pad.left}" x2="${W - pad.right}" y1="${y(0)}" y2="${y(0)}" stroke="var(--baseline)" stroke-width="1"/>`);

  container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Bar chart of calls per day for the last 14 days">${parts.join('')}</svg>`;

  const tip = $('#chart-tip');
  container.querySelectorAll('.bar-hit').forEach((hit) => {
    hit.addEventListener('mousemove', (e) => {
      const r = rows[Number(hit.dataset.i)];
      const d = new Date(r.day + 'T00:00:00');
      tip.innerHTML = `<strong>${r.count} call${r.count === 1 ? '' : 's'}</strong> <span class="tip-muted">· ${d.toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short' })}</span>`;
      tip.hidden = false;
      tip.style.left = Math.min(window.innerWidth - 170, e.clientX + 14) + 'px';
      tip.style.top = e.clientY - 40 + 'px';
    });
    hit.addEventListener('mouseleave', () => (tip.hidden = true));
  });
}

/* ---------------- find leads ---------------- */

function find() {
  const goal = state.config.dailyLeadGoal;
  main.innerHTML = `
    <div class="page-head">
      <h1>Find leads</h1>
      <p>Scans Google Maps for any niche and flags businesses with no website. It keeps scanning area by area until it hits your ${goal}-lead goal.</p>
    </div>
    <div class="card">
      <form id="search-form">
        <div class="form-row">
          <label class="field"><span>Niche(s) — separate several with commas</span>
            <input type="text" id="niche" placeholder="e.g. plumbers, electricians, salons" required />
          </label>
          <label class="field" style="max-width:140px"><span>Lead goal</span>
            <input type="number" id="target" min="1" max="500" value="${goal}" />
          </label>
        </div>
        <label class="field"><span>Areas — add suburbs/towns separated by commas (Google returns max 60 businesses per area, so more areas = more leads)</span>
          <input type="text" id="location" placeholder="e.g. Durban North, Umhlanga, Pinetown, Westville, Ballito" value="${esc(state.config.baseLocation || '')}" required />
        </label>
        <button class="btn" id="search-btn" type="submit">Hunt for ${goal} leads</button>
      </form>
      ${!state.config.hasGoogleKey ? `<p class="hint">⚠ No Google Maps API key yet — add one in <a class="ext" href="#/settings">Settings</a> first.</p>` : ''}
    </div>
    <div id="results"></div>`;

  $('#search-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (searching) return;
    searching = true;
    const btn = $('#search-btn');
    btn.disabled = true;
    btn.textContent = 'Hunting…';
    $('#results').innerHTML = `<div class="empty-state">Sweeping Google Maps for “${esc($('#niche').value)}” across your areas… this can take a few seconds per area.</div>`;
    try {
      lastSearch = await api('/api/search', {
        method: 'POST',
        body: {
          niche: $('#niche').value.trim(),
          location: $('#location').value.trim(),
          target: Number($('#target').value) || goal
        }
      });
      renderResults();
    } catch (err) {
      $('#results').innerHTML = '';
      toast(err.message, true);
    } finally {
      searching = false;
      btn.disabled = false;
      btn.textContent = `Hunt for ${goal} leads`;
    }
  });

  if (lastSearch) renderResults();
}

function renderResults() {
  const r = lastSearch;
  const hot = r.results.filter((x) => x.websiteStatus !== 'website');
  const hitGoal = r.summary.newHot >= r.summary.target;
  const moreAreasHint =
    !hitGoal && r.summary.areasScanned >= r.summary.areasGiven
      ? `<p class="hint">Goal not reached with these areas — add more suburbs/towns (or another niche) and hunt again. Google caps each area at 60 businesses.</p>`
      : '';
  $('#results').innerHTML = `
    <div class="card mt">
      <h2>${hitGoal ? '🎯 Goal hit: ' : ''}${r.summary.newHot} new hot leads <span class="h2-sub">target ${r.summary.target} · ${r.summary.areasScanned} scan${r.summary.areasScanned === 1 ? '' : 's'} · ${(r.tookMs / 1000).toFixed(1)}s</span></h2>
      <div class="summary-strip">
        <span><b>${r.summary.searched}</b> businesses scanned</span>
        <span><b style="color:var(--status-good)">${r.summary.noWebsite}</b> with no website</span>
        <span><b style="color:var(--status-warning)">${r.summary.socialOnly}</b> social media only</span>
        <span><b>${r.summary.hasWebsite}</b> already have websites</span>
      </div>
      ${moreAreasHint}
      <div style="display:flex;gap:10px;margin-bottom:12px;flex-wrap:wrap">
        <button class="btn" id="save-hot">Save all ${hot.length} hot leads</button>
        <button class="btn ghost" id="save-selected">Save selected</button>
        <label style="display:flex;align-items:center;gap:6px;color:var(--text-muted);font-size:12px;margin-left:auto">
          <input type="checkbox" id="show-all" /> show businesses that already have websites
        </label>
      </div>
      <div class="table-wrap"><table>
        <thead><tr>
          <th class="checkbox-cell"></th><th>Business</th><th>Web presence</th><th>Phone</th><th>Rating</th><th></th>
        </tr></thead>
        <tbody id="results-body"></tbody>
      </table></div>
    </div>`;

  const renderRows = () => {
    const showAll = $('#show-all').checked;
    const rows = r.results.filter((x) => showAll || x.websiteStatus !== 'website');
    $('#results-body').innerHTML = rows.length
      ? rows.map((x, i) => `
        <tr>
          <td class="checkbox-cell"><input type="checkbox" class="pick" data-id="${esc(x.placeId)}" ${x.alreadySaved ? 'disabled' : x.websiteStatus !== 'website' ? 'checked' : ''}/></td>
          <td><div class="cell-main">${esc(x.name)}</div><div class="cell-sub">${esc(x.address)}</div></td>
          <td>${WEBSITE_PILLS[x.websiteStatus]}</td>
          <td class="num">${esc(x.phone) || '<span class="cell-sub">—</span>'}</td>
          <td class="num">${x.rating ? `${x.rating}★ <span class="cell-sub">(${x.reviews})</span>` : '<span class="cell-sub">—</span>'}</td>
          <td>${x.alreadySaved ? '<span class="cell-sub">saved ✓</span>' : ''}${x.mapsUrl ? ` <a class="ext" href="${esc(x.mapsUrl)}" target="_blank" rel="noopener">map</a>` : ''}</td>
        </tr>`).join('')
      : '<tr><td colspan="6" class="empty-state">Nothing to show.</td></tr>';
  };
  renderRows();
  $('#show-all').addEventListener('change', renderRows);

  const save = async (items) => {
    if (!items.length) return toast('Nothing selected to save.', true);
    // each result already carries the niche + area it was found under
    const { added } = await api('/api/leads', { method: 'POST', body: { leads: items } });
    r.results.forEach((x) => {
      if (items.some((i) => i.placeId === x.placeId)) x.alreadySaved = true;
    });
    await refreshState();
    renderResults();
    toast(`${added} lead${added === 1 ? '' : 's'} added to your list.`);
  };

  $('#save-hot').addEventListener('click', () => save(hot.filter((x) => !x.alreadySaved)));
  $('#save-selected').addEventListener('click', () => {
    const ids = [...document.querySelectorAll('.pick:checked')].map((c) => c.dataset.id);
    save(r.results.filter((x) => ids.includes(x.placeId) && !x.alreadySaved));
  });
}

/* ---------------- my leads ---------------- */

function leads() {
  main.innerHTML = `
    <div class="page-head"><h1>My leads</h1>
      <p>Work the list: call, follow up, close. Set a deal value when a lead gets warm.</p></div>
    <div class="card">
      <div class="form-row" style="margin-bottom:12px">
        <label class="field" style="max-width:220px"><span>Filter by status</span>
          <select id="lead-filter">
            <option value="">All statuses</option>
            ${Object.entries(STATUS_LABELS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}
          </select>
        </label>
        <label class="field"><span>Search</span>
          <input type="text" id="lead-search" placeholder="Filter by name, niche or area…" />
        </label>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Business</th><th>Web presence</th><th>Phone</th><th>Status</th><th>Deal (R)</th><th>Notes</th><th></th></tr></thead>
        <tbody id="leads-body"></tbody>
      </table></div>
    </div>`;

  const renderRows = () => {
    const f = $('#lead-filter').value;
    const q = $('#lead-search').value.toLowerCase();
    const rows = state.leads.filter(
      (l) =>
        (!f || l.status === f) &&
        (!q || `${l.name} ${l.niche} ${l.location} ${l.address}`.toLowerCase().includes(q))
    );
    $('#leads-body').innerHTML = rows.length
      ? rows.map((l) => `
        <tr data-id="${l.id}">
          <td><div class="cell-main">${esc(l.name)}</div><div class="cell-sub">${esc(l.niche)}${l.location ? ' · ' + esc(l.location) : ''}</div></td>
          <td>${WEBSITE_PILLS[l.websiteStatus] || ''}</td>
          <td class="num">${esc(l.phone) || '<span class="cell-sub">—</span>'}</td>
          <td>
            <select class="lead-status" style="width:auto;padding:4px 8px;font-size:12px">
              ${Object.entries(STATUS_LABELS).map(([v, txt]) => `<option value="${v}" ${l.status === v ? 'selected' : ''}>${txt}</option>`).join('')}
            </select>
          </td>
          <td><input class="lead-deal" type="number" min="0" step="500" value="${l.dealValue || ''}" placeholder="0" style="width:90px;padding:4px 8px;font-size:12px"/></td>
          <td><input class="lead-notes" type="text" value="${esc(l.notes)}" placeholder="notes…" style="min-width:140px;padding:4px 8px;font-size:12px"/></td>
          <td style="white-space:nowrap">
            <button class="btn small log-call">Log call</button>
            <button class="btn small danger del-lead" title="Delete lead">✕</button>
          </td>
        </tr>`).join('')
      : `<tr><td colspan="7" class="empty-state">No leads here yet — <a class="ext" href="#/find">go find some</a>.</td></tr>`;
  };
  renderRows();

  $('#lead-filter').addEventListener('change', renderRows);
  $('#lead-search').addEventListener('input', renderRows);

  $('#leads-body').addEventListener('change', async (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const id = tr.dataset.id;
    const patch = {};
    if (e.target.classList.contains('lead-status')) patch.status = e.target.value;
    if (e.target.classList.contains('lead-deal')) patch.dealValue = Number(e.target.value) || 0;
    if (e.target.classList.contains('lead-notes')) patch.notes = e.target.value;
    try {
      await api(`/api/leads/${id}`, { method: 'PATCH', body: patch });
      await refreshState();
      if (patch.status === 'won') toast(`Deal marked WON — nice work! 🎉`);
    } catch (err) {
      toast(err.message, true);
    }
  });

  $('#leads-body').addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const id = tr.dataset.id;
    const lead = state.leads.find((l) => l.id === id);
    if (e.target.classList.contains('log-call')) {
      location.hash = `#/calls?lead=${id}`;
    } else if (e.target.classList.contains('del-lead')) {
      if (!confirm(`Delete ${lead?.name}? This can't be undone.`)) return;
      await api(`/api/leads/${id}`, { method: 'DELETE' });
      await refreshState();
      renderRows();
      toast('Lead deleted.');
    }
  });
}

/* ---------------- calls ---------------- */

function calls() {
  const preselect = new URLSearchParams((location.hash.split('?')[1] || '')).get('lead') || '';
  const today = new Date().toDateString();
  const todaysCalls = state.calls.filter((c) => new Date(c.at).toDateString() === today).reverse();
  const openLeads = state.leads.filter((l) => !['won', 'lost'].includes(l.status));

  main.innerHTML = `
    <div class="page-head"><h1>Calls</h1>
      <p>${state.stats.callsToday} of ${state.stats.dailyCallGoal} calls made today.</p></div>
    <div class="row-2">
      <div class="card">
        <h2>Log a call</h2>
        <form id="call-form">
          <label class="field"><span>Lead</span>
            <select id="call-lead">
              <option value="">— not on my list / other —</option>
              ${openLeads.map((l) => `<option value="${l.id}" ${l.id === preselect ? 'selected' : ''}>${esc(l.name)}${l.phone ? ' · ' + esc(l.phone) : ''}</option>`).join('')}
            </select>
          </label>
          <label class="field" id="call-biz-wrap" ${preselect ? 'hidden' : ''}><span>Business name (if not a saved lead)</span>
            <input type="text" id="call-biz" placeholder="e.g. Joe's Plumbing" />
          </label>
          <label class="field"><span>Outcome</span>
            <select id="call-outcome">
              ${Object.entries(OUTCOME_LABELS).map(([v, txt]) => `<option value="${v}">${txt}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Notes</span>
            <textarea id="call-notes" rows="2" placeholder="Spoke to the owner, wants a call back Friday…"></textarea>
          </label>
          <button class="btn" type="submit">Log call</button>
        </form>
      </div>
      <div class="card">
        <h2>Today's calls <span class="h2-sub">${todaysCalls.length}</span></h2>
        ${todaysCalls.length ? `<div class="table-wrap"><table><tbody>
          ${todaysCalls.map((c) => `
            <tr>
              <td><div class="cell-main">${esc(c.business || 'Unknown')}</div><div class="cell-sub">${new Date(c.at).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}${c.notes ? ' · ' + esc(c.notes) : ''}</div></td>
              <td style="text-align:right"><span class="pill ${['interested', 'meeting', 'sale'].includes(c.outcome) ? 'st-won' : 'st-called'}">${OUTCOME_LABELS[c.outcome] || c.outcome}</span></td>
            </tr>`).join('')}
        </tbody></table></div>` : '<div class="empty-state">No calls logged yet today.<br/>Pick up the phone — the first one is the hardest. 📞</div>'}
      </div>
    </div>`;

  $('#call-lead').addEventListener('change', () => {
    $('#call-biz-wrap').hidden = Boolean($('#call-lead').value);
  });

  $('#call-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const leadId = $('#call-lead').value;
    const business = $('#call-biz').value.trim();
    if (!leadId && !business) return toast('Pick a lead or type a business name.', true);
    try {
      const { state: fresh } = await api('/api/calls', {
        method: 'POST',
        body: { leadId: leadId || null, business, outcome: $('#call-outcome').value, notes: $('#call-notes').value.trim() }
      });
      state = fresh;
      const s = state.stats;
      toast(
        s.callsToday >= s.dailyCallGoal
          ? `Call logged — that's ${s.callsToday} today. Daily goal smashed! ✅`
          : `Call logged — ${s.callsToday} down, ${s.dailyCallGoal - s.callsToday} to go.`
      );
      await refreshState();
      calls();
    } catch (err) {
      toast(err.message, true);
    }
  });
}

/* ---------------- AI partner ---------------- */

const STARTERS = [
  'Give me a cold-call script for businesses with no website.',
  'Plan my day: which leads should I call first?',
  'How should I price websites to reach R30 000/month?',
  'Am I on track this month? Be honest.'
];

function partner() {
  main.innerHTML = `
    <div class="page-head"><h1>AI partner</h1>
      <p>Your business co-pilot — it can see your live call, lead and revenue numbers.</p></div>
    <div class="card chat-card">
      <div class="chat-scroll" id="chat-scroll"></div>
      <div class="chat-input">
        <textarea id="chat-text" placeholder="Ask anything — scripts, pricing, planning, motivation…"></textarea>
        <button class="btn" id="chat-send">Send</button>
        <button class="btn ghost" id="chat-clear" title="Clear conversation">Clear</button>
      </div>
    </div>`;

  renderChat();

  const send = async () => {
    const box = $('#chat-text');
    const text = box.value.trim();
    if (!text || chatBusy) return;
    if (!state.config.hasAnthropicKey) {
      return toast('Add your Anthropic API key in Settings first.', true);
    }
    chatBusy = true;
    box.value = '';
    state.chat.push({ role: 'user', content: text });
    state.chat.push({ role: 'assistant', content: 'Thinking…', pending: true });
    renderChat();
    try {
      const { reply } = await api('/api/chat', { method: 'POST', body: { message: text } });
      state.chat.pop();
      state.chat.push({ role: 'assistant', content: reply });
    } catch (err) {
      state.chat.pop();
      toast(err.message, true);
    } finally {
      chatBusy = false;
      if (currentView() === 'partner') renderChat();
    }
  };

  $('#chat-send').addEventListener('click', send);
  $('#chat-text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  $('#chat-clear').addEventListener('click', async () => {
    if (!state.chat.length || !confirm('Clear the whole conversation?')) return;
    await api('/api/chat/clear', { method: 'POST' });
    state.chat = [];
    renderChat();
  });
}

function renderChat() {
  const scroll = $('#chat-scroll');
  if (!scroll) return;
  if (!state.chat.length) {
    scroll.innerHTML = `
      <div class="chat-empty">
        <div style="font-size:34px">✦</div>
        <p style="margin-top:8px">I'm your business partner. I can see your numbers — calls, leads, pipeline and revenue — and I'm here to get you to ${fmtR(state.stats.monthlyTarget)}/month.</p>
        <div class="starters">
          ${STARTERS.map((s) => `<button class="btn ghost starter">${esc(s)}</button>`).join('')}
        </div>
      </div>`;
    scroll.querySelectorAll('.starter').forEach((b) =>
      b.addEventListener('click', () => {
        $('#chat-text').value = b.textContent;
        $('#chat-send').click();
      })
    );
    return;
  }
  scroll.innerHTML = state.chat
    .map((m) => `<div class="msg ${m.role}${m.pending ? ' thinking' : ''}">${esc(m.content)}</div>`)
    .join('');
  scroll.scrollTop = scroll.scrollHeight;
}

/* ---------------- settings ---------------- */

function settings() {
  const c = state.config;
  main.innerHTML = `
    <div class="page-head"><h1>Settings</h1><p>Keys stay on your computer (saved to <code>lead-agent/data/config.json</code>) and are only used to call Google and Anthropic directly.</p></div>
    <div class="settings-grid">
      <div class="card">
        <h2>API keys</h2>
        <label class="field"><span>Google Maps API key (for lead search)</span>
          <input type="password" id="set-gkey" placeholder="${c.hasGoogleKey ? '•••••••• (saved)' : 'AIza…'}" />
          <div class="key-status ${c.hasGoogleKey ? 'ok' : 'missing'}">${c.hasGoogleKey ? '✓ Key saved' : '⚠ Not set — lead search is disabled'}</div>
        </label>
        <label class="field"><span>Anthropic API key (for the AI partner)</span>
          <input type="password" id="set-akey" placeholder="${c.hasAnthropicKey ? '•••••••• (saved)' : 'sk-ant-…'}" />
          <div class="key-status ${c.hasAnthropicKey ? 'ok' : 'missing'}">${c.hasAnthropicKey ? '✓ Key saved' : '⚠ Not set — AI partner is disabled'}</div>
        </label>
        <h2 class="mt">Targets</h2>
        <div class="form-row">
          <label class="field"><span>Monthly revenue target (R)</span>
            <input type="number" id="set-target" min="0" step="1000" value="${c.monthlyTarget}" />
          </label>
          <label class="field"><span>Daily call goal</span>
            <input type="number" id="set-goal" min="1" value="${c.dailyCallGoal}" />
          </label>
          <label class="field"><span>Daily lead goal</span>
            <input type="number" id="set-lead-goal" min="1" value="${c.dailyLeadGoal}" />
          </label>
        </div>
        <div class="form-row">
          <label class="field"><span>Your name (the AI uses it)</span>
            <input type="text" id="set-name" value="${esc(c.ownerName || '')}" placeholder="e.g. Nikhil" />
          </label>
          <label class="field"><span>Default search area</span>
            <input type="text" id="set-area" value="${esc(c.baseLocation || '')}" placeholder="e.g. Durban" />
          </label>
        </div>
        <button class="btn" id="save-settings">Save settings</button>
      </div>
      <div class="card">
        <h2>How to get your keys</h2>
        <p style="font-weight:600;margin-bottom:4px">Google Maps key (lead search)</p>
        <ol class="setup-steps">
          <li>Go to <a class="ext" href="https://console.cloud.google.com" target="_blank" rel="noopener">console.cloud.google.com</a> and create a project.</li>
          <li>Enable the <strong>Places API (New)</strong> under APIs &amp; Services.</li>
          <li>Add a billing account (Google gives a monthly free allowance that covers regular daily prospecting — set a budget alert to be safe).</li>
          <li>Create an API key under <strong>Credentials</strong> and paste it here.</li>
        </ol>
        <p style="font-weight:600;margin:12px 0 4px">Anthropic key (AI partner)</p>
        <ol class="setup-steps">
          <li>Go to <a class="ext" href="https://platform.claude.com" target="_blank" rel="noopener">platform.claude.com</a>.</li>
          <li>Create an API key under <strong>API keys</strong> and add a small credit balance.</li>
          <li>Paste the <code>sk-ant-…</code> key here.</li>
        </ol>
        <p class="hint">Each area scanned costs 1–3 requests (up to 60 businesses), and a hunt stops as soon as your lead goal is reached — a normal day of prospecting costs cents, not rands.</p>
      </div>
    </div>`;

  $('#save-settings').addEventListener('click', async () => {
    try {
      const body = {
        monthlyTarget: Number($('#set-target').value),
        dailyCallGoal: Number($('#set-goal').value),
        dailyLeadGoal: Number($('#set-lead-goal').value),
        ownerName: $('#set-name').value,
        baseLocation: $('#set-area').value
      };
      if ($('#set-gkey').value.trim()) body.googleApiKey = $('#set-gkey').value.trim();
      if ($('#set-akey').value.trim()) body.anthropicApiKey = $('#set-akey').value.trim();
      await api('/api/settings', { method: 'POST', body });
      await refreshState();
      settings();
      toast('Settings saved.');
    } catch (err) {
      toast(err.message, true);
    }
  });
}

/* ---------------- boot ---------------- */

render();
