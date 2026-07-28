import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDb, saveDb, loadConfig, saveConfig, makeId, dayKey, monthKey } from './lib/store.js';
import { huntLeads } from './lib/places.js';
import { askPartner, buildSystemPrompt, businessStats } from './lib/chat.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
// Bind to all interfaces so the app is reachable from your phone on the
// same Wi-Fi. Set HOST=127.0.0.1 to restrict it to this computer only.
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const LEAD_STATUSES = ['new', 'called', 'interested', 'meeting', 'won', 'lost'];
const CALL_OUTCOMES = ['no-answer', 'not-interested', 'callback', 'interested', 'meeting', 'sale'];

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(Object.assign(new Error('Request too large'), { httpStatus: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { httpStatus: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function publicConfig(cfg) {
  return {
    hasGoogleKey: Boolean(cfg.googleApiKey),
    hasAnthropicKey: Boolean(cfg.anthropicApiKey),
    monthlyTarget: cfg.monthlyTarget,
    dailyCallGoal: cfg.dailyCallGoal,
    dailyLeadGoal: cfg.dailyLeadGoal,
    ownerName: cfg.ownerName,
    baseLocation: cfg.baseLocation
  };
}

function callsPerDay(db, days = 14) {
  const out = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push({ day: dayKey(d), count: 0 });
  }
  const index = new Map(out.map((row, i) => [row.day, i]));
  for (const call of db.calls) {
    const key = dayKey(new Date(call.at));
    if (index.has(key)) out[index.get(key)].count++;
  }
  return out;
}

function stateResponse() {
  const db = loadDb();
  const cfg = loadConfig();
  return {
    config: publicConfig(cfg),
    stats: businessStats(db, cfg),
    callsPerDay: callsPerDay(db),
    leads: db.leads,
    calls: db.calls.slice(-200),
    chat: db.chat.slice(-100)
  };
}

const routes = {
  'GET /api/state': async () => stateResponse(),

  'POST /api/settings': async (body) => {
    const cfg = loadConfig();
    if (typeof body.googleApiKey === 'string' && body.googleApiKey.trim()) {
      cfg.googleApiKey = body.googleApiKey.trim();
    }
    if (typeof body.anthropicApiKey === 'string' && body.anthropicApiKey.trim()) {
      cfg.anthropicApiKey = body.anthropicApiKey.trim();
    }
    if (body.clearGoogleKey) cfg.googleApiKey = '';
    if (body.clearAnthropicKey) cfg.anthropicApiKey = '';
    if (body.monthlyTarget != null) {
      cfg.monthlyTarget = Math.max(0, Number(body.monthlyTarget) || 0);
    }
    if (body.dailyCallGoal != null) {
      cfg.dailyCallGoal = Math.max(1, Math.round(Number(body.dailyCallGoal) || 1));
    }
    if (body.dailyLeadGoal != null) {
      cfg.dailyLeadGoal = Math.max(1, Math.round(Number(body.dailyLeadGoal) || 1));
    }
    if (typeof body.ownerName === 'string') cfg.ownerName = body.ownerName.trim();
    if (typeof body.baseLocation === 'string') cfg.baseLocation = body.baseLocation.trim();
    saveConfig(cfg);
    return { ok: true, config: publicConfig(cfg) };
  },

  'POST /api/search': async (body) => {
    const splitList = (v) =>
      String(v || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 15);
    const niches = splitList(body.niche);
    const locations = splitList(body.location);
    if (!niches.length || !locations.length) {
      throw Object.assign(new Error('Enter both a niche and at least one area.'), {
        httpStatus: 400
      });
    }
    const cfg = loadConfig();
    const db = loadDb();
    const started = Date.now();
    const { queries, summary, results } = await huntLeads({
      apiKey: cfg.googleApiKey,
      niches,
      locations,
      target: Math.min(500, Math.max(1, Number(body.target) || cfg.dailyLeadGoal || 100)),
      savedIds: new Set(db.leads.map((l) => l.placeId))
    });
    return { queries, summary, tookMs: Date.now() - started, results };
  },

  'POST /api/leads': async (body) => {
    const incoming = Array.isArray(body.leads) ? body.leads : [];
    const db = loadDb();
    const existing = new Set(db.leads.map((l) => l.placeId));
    let added = 0;
    for (const item of incoming) {
      if (!item || !item.placeId || existing.has(item.placeId)) continue;
      existing.add(item.placeId);
      added++;
      db.leads.push({
        id: makeId(),
        placeId: item.placeId,
        name: String(item.name || 'Unknown business').slice(0, 200),
        niche: String(item.niche || '').slice(0, 100),
        location: String(item.location || '').slice(0, 100),
        phone: String(item.phone || '').slice(0, 40),
        address: String(item.address || '').slice(0, 300),
        website: String(item.website || '').slice(0, 300),
        websiteStatus: ['none', 'social', 'website'].includes(item.websiteStatus)
          ? item.websiteStatus
          : 'none',
        rating: typeof item.rating === 'number' ? item.rating : null,
        reviews: Number(item.reviews) || 0,
        mapsUrl: String(item.mapsUrl || '').slice(0, 400),
        status: 'new',
        notes: '',
        dealValue: 0,
        createdAt: new Date().toISOString(),
        wonAt: null,
        lastCalledAt: null
      });
    }
    saveDb(db);
    return { ok: true, added, totalLeads: db.leads.length };
  },

  'POST /api/calls': async (body) => {
    const outcome = CALL_OUTCOMES.includes(body.outcome) ? body.outcome : 'no-answer';
    const db = loadDb();
    const lead = body.leadId ? db.leads.find((l) => l.id === body.leadId) : null;
    const entry = {
      id: makeId(),
      at: new Date().toISOString(),
      leadId: lead ? lead.id : null,
      business: lead ? lead.name : String(body.business || '').slice(0, 200),
      outcome,
      notes: String(body.notes || '').slice(0, 1000)
    };
    db.calls.push(entry);
    if (lead) {
      lead.lastCalledAt = entry.at;
      const promote = { interested: 'interested', meeting: 'meeting', sale: 'won' };
      if (promote[outcome]) {
        lead.status = promote[outcome];
        if (outcome === 'sale' && !lead.wonAt) lead.wonAt = entry.at;
      } else if (lead.status === 'new') {
        lead.status = 'called';
      }
    }
    saveDb(db);
    return { ok: true, call: entry, state: stateResponse() };
  },

  'POST /api/chat': async (body) => {
    const text = String(body.message || '').trim();
    if (!text) throw Object.assign(new Error('Empty message'), { httpStatus: 400 });
    const cfg = loadConfig();
    const db = loadDb();

    const history = [...db.chat.slice(-29), { role: 'user', content: text }].map(
      ({ role, content }) => ({ role, content })
    );
    while (history.length && history[0].role !== 'user') history.shift();

    const reply = await askPartner({
      apiKey: cfg.anthropicApiKey,
      system: buildSystemPrompt(db, cfg),
      messages: history
    });

    // Persist the exchange only once the reply succeeded, so a failed
    // request never leaves a dangling user turn in the history.
    const now = new Date().toISOString();
    db.chat.push({ role: 'user', content: text, at: now });
    db.chat.push({ role: 'assistant', content: reply, at: now });
    saveDb(db);
    return { reply };
  },

  'POST /api/chat/clear': async () => {
    const db = loadDb();
    db.chat = [];
    saveDb(db);
    return { ok: true };
  }
};

function handleLeadPatch(id, body) {
  const db = loadDb();
  const lead = db.leads.find((l) => l.id === id);
  if (!lead) throw Object.assign(new Error('Lead not found'), { httpStatus: 404 });
  if (body.status && LEAD_STATUSES.includes(body.status)) {
    lead.status = body.status;
    if (body.status === 'won' && !lead.wonAt) lead.wonAt = new Date().toISOString();
    if (body.status !== 'won') lead.wonAt = null;
  }
  if (body.notes != null) lead.notes = String(body.notes).slice(0, 2000);
  if (body.dealValue != null) lead.dealValue = Math.max(0, Number(body.dealValue) || 0);
  saveDb(db);
  return { ok: true, lead };
}

function handleLeadDelete(id) {
  const db = loadDb();
  const before = db.leads.length;
  db.leads = db.leads.filter((l) => l.id !== id);
  if (db.leads.length === before) {
    throw Object.assign(new Error('Lead not found'), { httpStatus: 404 });
  }
  saveDb(db);
  return { ok: true };
}

function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
  const absolute = path.join(PUBLIC_DIR, filePath);
  if (!absolute.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(absolute, (err, data) => {
    if (err) {
      // SPA behaviour: unknown paths fall back to the app shell.
      if (!path.extname(filePath)) {
        fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, shell) => {
          if (err2) return res.writeHead(404).end('Not found');
          res.writeHead(200, { 'Content-Type': MIME['.html'] }).end(shell);
        });
        return;
      }
      res.writeHead(404).end('Not found');
      return;
    }
    const type = MIME[path.extname(absolute).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type }).end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  try {
    const leadMatch = pathname.match(/^\/api\/leads\/([\w-]+)$/);
    if (leadMatch && req.method === 'PATCH') {
      return json(res, 200, handleLeadPatch(leadMatch[1], await readBody(req)));
    }
    if (leadMatch && req.method === 'DELETE') {
      return json(res, 200, handleLeadDelete(leadMatch[1]));
    }

    const handler = routes[`${req.method} ${pathname}`];
    if (handler) {
      const body = req.method === 'GET' ? {} : await readBody(req);
      return json(res, 200, await handler(body));
    }

    if (pathname.startsWith('/api/')) {
      return json(res, 404, { error: 'Unknown API route' });
    }
    return serveStatic(req, res, pathname);
  } catch (err) {
    const status = err.httpStatus || 500;
    if (status >= 500) console.error(`[error] ${req.method} ${pathname}:`, err);
    return json(res, status, { error: err.message || 'Server error' });
  }
});

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

server.listen(PORT, HOST, () => {
  console.log(`\n  SiteScout — your AI lead-generation partner`);
  console.log(`  On this computer:  http://localhost:${PORT}`);
  if (HOST !== '127.0.0.1') {
    for (const ip of lanAddresses()) {
      console.log(`  On your phone:     http://${ip}:${PORT}  (same Wi-Fi)`);
    }
  }
  console.log('');
});
