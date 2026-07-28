import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

const DEFAULT_DB = { leads: [], calls: [], chat: [] };
const DEFAULT_CONFIG = {
  googleApiKey: '',
  anthropicApiKey: '',
  monthlyTarget: 30000,
  dailyCallGoal: 100,
  dailyLeadGoal: 100,
  ownerName: '',
  baseLocation: ''
};

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    return { ...fallback };
  }
}

function writeJson(file, value) {
  ensureDataDir();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export function loadDb() {
  return readJson(DB_PATH, DEFAULT_DB);
}

export function saveDb(db) {
  writeJson(DB_PATH, db);
}

export function loadConfig() {
  const cfg = readJson(CONFIG_PATH, DEFAULT_CONFIG);
  if (!cfg.anthropicApiKey && process.env.ANTHROPIC_API_KEY) {
    cfg.anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  }
  if (!cfg.googleApiKey && process.env.GOOGLE_MAPS_API_KEY) {
    cfg.googleApiKey = process.env.GOOGLE_MAPS_API_KEY;
  }
  return cfg;
}

export function saveConfig(cfg) {
  writeJson(CONFIG_PATH, cfg);
}

export function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const MONTH_FMT = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit' });
const DAY_FMT = new Intl.DateTimeFormat('en-CA'); // YYYY-MM-DD in local time

export function dayKey(date = new Date()) {
  return DAY_FMT.format(date);
}

export function monthKey(date = new Date()) {
  return MONTH_FMT.format(date);
}
