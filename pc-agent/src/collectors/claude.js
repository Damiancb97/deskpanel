// Claude Code usage from local logs (~/.claude/projects/**/*.jsonl).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PROJECTS = path.join(os.homedir(), '.claude', 'projects');
const HOUR = 3600_000;
const WEEK = 7 * 24 * HOUR;
const cache = new Map(); // file -> { mtimeMs, size, entries }

function walk(dir, out = []) {
  let items;
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const it of items) {
    const p = path.join(dir, it.name);
    if (it.isDirectory()) walk(p, out);
    else if (it.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

function parseFile(file) {
  const entries = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"usage"')) continue;
    try {
      const j = JSON.parse(line);
      const u = j.message?.usage;
      if (!u || !j.timestamp) continue;
      entries.push({
        id: `${j.message.id ?? ''}:${j.requestId ?? ''}`,
        t: Date.parse(j.timestamp),
        model: j.message.model ?? 'unknown',
        input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        cacheRead: u.cache_read_input_tokens ?? 0,
        output: u.output_tokens ?? 0,
      });
    } catch { /* partial line */ }
  }
  return entries;
}

function collectEntries(now) {
  const all = [];
  for (const file of walk(PROJECTS)) {
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    if (now - st.mtimeMs > WEEK + 6 * HOUR) { cache.delete(file); continue; }
    let c = cache.get(file);
    if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
      c = { mtimeMs: st.mtimeMs, size: st.size, entries: parseFile(file) };
      cache.set(file, c);
    }
    all.push(...c.entries);
  }
  const seen = new Set();
  return all
    .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
    .sort((a, b) => a.t - b.t);
}

const sum = (list) => list.reduce(
  (acc, e) => ({
    input: acc.input + e.input,
    output: acc.output + e.output,
    cacheRead: acc.cacheRead + e.cacheRead,
    messages: acc.messages + 1,
  }),
  { input: 0, output: 0, cacheRead: 0, messages: 0 },
);

// 5h session blocks: a block starts at the first message (floored to the hour) and lasts 5h.
function currentBlock(entries, now) {
  let start = null;
  for (const e of entries) {
    if (start === null || e.t >= start + 5 * HOUR) start = Math.floor(e.t / HOUR) * HOUR;
  }
  if (start === null || now >= start + 5 * HOUR) return null;
  return { start, end: start + 5 * HOUR, entries: entries.filter((e) => e.t >= start) };
}

const CRED_PATH = path.join(os.homedir(), '.claude', '.credentials.json');
const CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e'; // Claude Code's public OAuth client
const TOKEN_URLS = ['https://platform.claude.com/v1/oauth/token', 'https://console.anthropic.com/v1/oauth/token'];
const USAGE_TTL = 120_000;
let usageCache = { at: 0, value: null };

const readCreds = () => JSON.parse(fs.readFileSync(CRED_PATH, 'utf8').replace(/^﻿/, ''));

// Renews the Claude Code login the same way Claude Code does and writes it back to the same file,
// so Claude Code keeps working with the new tokens. Always re-reads the file first: if Claude Code
// already refreshed it, its token is used as-is.
async function freshAccessToken({ force = false } = {}) {
  const creds = readCreds();
  const o = creds.claudeAiOauth;
  if (!o?.refreshToken) throw new Error('sin sesión de Claude Code');
  if (!force && o.expiresAt - Date.now() > 5 * 60_000) return o.accessToken;

  let lastErr;
  for (const url of TOKEN_URLS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: o.refreshToken, client_id: CLIENT_ID }),
      });
      if (!res.ok) { lastErr = new Error(`renovar sesión HTTP ${res.status}`); continue; }
      const t = await res.json();
      // Re-read again right before writing, to keep any field Claude Code changed meanwhile.
      const latest = readCreds();
      latest.claudeAiOauth = {
        ...latest.claudeAiOauth,
        accessToken: t.access_token,
        refreshToken: t.refresh_token ?? o.refreshToken,
        expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000,
      };
      const tmp = `${CRED_PATH}.deskpanel.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(latest));
      fs.renameSync(tmp, CRED_PATH);
      return t.access_token;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function fetchUsage(token) {
  return fetch('https://api.anthropic.com/api/oauth/usage', {
    headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' },
  });
}

async function oauthUsage() {
  if (usageCache.value && Date.now() - usageCache.at < USAGE_TTL) return usageCache.value;
  let res = await fetchUsage(await freshAccessToken());
  if (res.status === 401) res = await fetchUsage(await freshAccessToken({ force: true }));
  if (!res.ok) throw new Error(`uso de Claude HTTP ${res.status}`);
  const j = await res.json();
  const win = (w) => (w ? { usedPercent: w.utilization, resetsAt: w.resets_at ? Date.parse(w.resets_at) : null } : null);
  usageCache = { at: Date.now(), value: { fiveHour: win(j.five_hour), weekly: win(j.seven_day) } };
  return usageCache.value;
}

function planType() {
  try {
    return readCreds().claudeAiOauth?.subscriptionType ?? null;
  } catch { return null; }
}

export async function collectClaude(cfg) {
  const now = Date.now();
  const entries = collectEntries(now);
  const block = currentBlock(entries, now);
  const week = sum(entries.filter((e) => e.t >= now - WEEK));
  const five = block ? sum(block.entries) : sum([]);
  const pct = (used, budget) => (budget > 0 ? Math.min(100, (used / budget) * 100) : null);

  const out = {
    available: true,
    plan: planType(),
    source: 'local',
    fiveHour: {
      tokens: five.input + five.output,
      messages: five.messages,
      usedPercent: pct(five.input + five.output, cfg.claude.fiveHourTokenBudget),
      resetsAt: block?.end ?? null,
    },
    weekly: {
      tokens: week.input + week.output,
      messages: week.messages,
      usedPercent: pct(week.input + week.output, cfg.claude.weeklyTokenBudget),
      resetsAt: null,
    },
    lastActivity: entries.at(-1)?.t ?? null,
  };

  if (cfg.claude.useOAuthUsage) {
    try {
      const o = await oauthUsage();
      out.source = 'oauth';
      if (o.fiveHour) Object.assign(out.fiveHour, o.fiveHour);
      if (o.weekly) Object.assign(out.weekly, o.weekly);
    } catch (e) {
      out.oauthError = e.message;
    }
  }
  return out;
}
