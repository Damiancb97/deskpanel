// Codex limits. Primary source: Codex's own app-server (`codex app-server`, JSON-RPC over stdio),
// asked with account/rateLimits/read; it handles its own login. Fallback: the last rate_limits
// event in the rollout logs (~/.codex/sessions/**/rollout-*.jsonl[.zst]), which the desktop app
// no longer writes.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import readline from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const SESSIONS = path.join(os.homedir(), '.codex', 'sessions');
let cached = { file: null, mtimeMs: 0, result: null };

function newestFiles(dir, out = []) {
  let items;
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const it of items) {
    const p = path.join(dir, it.name);
    if (it.isDirectory()) newestFiles(p, out);
    else if (/\.jsonl(\.zst)?$/.test(it.name)) out.push({ p, m: fs.statSync(p).mtimeMs });
  }
  return out;
}

function readText(file) {
  const buf = fs.readFileSync(file);
  return file.endsWith('.zst') ? zlib.zstdDecompressSync(buf).toString('utf8') : buf.toString('utf8');
}

function lastRateLimits(text) {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limits"')) continue;
    try {
      const j = JSON.parse(lines[i]);
      const rl = j.payload?.rate_limits ?? j.rate_limits ?? j.payload?.info?.rate_limits;
      if (rl) return { rl, timestamp: j.timestamp ? Date.parse(j.timestamp) : null };
    } catch { /* ignore */ }
  }
  return null;
}

const win = (w) => (w
  ? { usedPercent: w.used_percent, windowMinutes: w.window_minutes, resetsAt: w.resets_at ? w.resets_at * 1000 : null }
  : null);

async function collectCodexFromLogs() {
  const files = newestFiles(SESSIONS).sort((a, b) => b.m - a.m);
  if (!files.length) return { available: false, reason: 'Sin sesiones de Codex' };
  if (!(cached.file === files[0].p && cached.mtimeMs === files[0].m)) {
    cached = { file: files[0].p, mtimeMs: files[0].m, result: null };
    for (const f of files.slice(0, 10)) {
      let found;
      try { found = lastRateLimits(readText(f.p)); } catch { continue; }
      if (!found) continue;
      const { rl, timestamp } = found;
      cached.result = {
        available: true,
        plan: rl.plan_type ?? null,
        fiveHour: win(rl.primary),
        weekly: win(rl.secondary),
        limitReached: rl.rate_limit_reached_type ?? null,
        observedAt: timestamp,
      };
      break;
    }
  }
  const r = cached.result;
  if (!r) return { available: false, reason: 'Sin datos de límites recientes' };
  const now = Date.now();
  // If a window already reset since the log was written, usage is back to 0.
  const fix = (w) => (w && w.resetsAt && w.resetsAt < now ? { ...w, usedPercent: 0, resetsAt: null, stale: true } : w);
  return { ...r, fiveHour: fix(r.fiveHour), weekly: fix(r.weekly) };
}

// ---- app-server -----------------------------------------------------------------------------

const run = promisify(execFile);
let server = null; // { proc, pending: Map, nextId, ready: Promise }

// The desktop app's bundled codex.exe (path taken from its running process), else the CLI on PATH.
async function findCodexBinary() {
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command',
      "(Get-Process codex -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1).Path"], { windowsHide: true });
    if (stdout.trim()) return { cmd: stdout.trim(), shell: false };
  } catch { /* ignore */ }
  try {
    const { stdout } = await run('where.exe', ['codex.cmd'], { windowsHide: true });
    const p = stdout.split(/\r?\n/).find(Boolean);
    if (p) return { cmd: `"${p}"`, shell: true };
  } catch { /* ignore */ }
  return null;
}

async function startServer() {
  const bin = await findCodexBinary();
  if (!bin) throw new Error('Codex no está instalado');
  const proc = spawn(bin.cmd, ['app-server'], { shell: bin.shell, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const s = { proc, pending: new Map(), nextId: 1 };
  readline.createInterface({ input: proc.stdout }).on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const p = msg.id != null && s.pending.get(msg.id);
    if (!p) return;
    s.pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message ?? 'error'));
    else p.resolve(msg.result);
  });
  proc.on('exit', () => {
    for (const p of s.pending.values()) p.reject(new Error('codex app-server cerrado'));
    if (server === s) server = null;
  });
  s.request = (method, params) => new Promise((resolve, reject) => {
    const id = s.nextId++;
    const timer = setTimeout(() => { s.pending.delete(id); reject(new Error(`timeout ${method}`)); }, 15000);
    s.pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    proc.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
  await s.request('initialize', { clientInfo: { name: 'deskpanel', version: '0.1.0' } });
  proc.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
  server = s;
  return s;
}

const winRpc = (w) => (w
  ? { usedPercent: w.usedPercent, windowMinutes: w.windowDurationMins, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null }
  : null);

async function collectCodexFromServer() {
  const s = server ?? await startServer();
  const r = await s.request('account/rateLimits/read');
  const rl = r.rateLimits ?? r.rateLimitsByLimitId?.codex;
  if (!rl) throw new Error('sin límites');
  return {
    available: true,
    plan: rl.planType ?? null,
    fiveHour: winRpc(rl.primary),
    weekly: winRpc(rl.secondary),
    limitReached: rl.rateLimitReachedType ?? null,
    source: 'app-server',
  };
}

export async function collectCodex() {
  try {
    return await collectCodexFromServer();
  } catch (e) {
    server?.proc.kill();
    server = null;
    const fallback = await collectCodexFromLogs();
    return { ...fallback, source: 'logs', serverError: e.message };
  }
}

export function stopCodex() { server?.proc.kill(); server = null; }
