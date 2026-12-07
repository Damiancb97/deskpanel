// Codex limits from the latest rollout log (~/.codex/sessions/**/rollout-*.jsonl[.zst]).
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

export async function collectCodex() {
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
