// Antigravity quotas (5-hour and weekly per model group) from its local language server
// (only while Antigravity is open).
// The server writes ~/.gemini/antigravity/daemon/hub_<port>.json with its pid, ports and CSRF token.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';

const DAEMON_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
const SVC = '/exa.language_server_pb.LanguageServerService/';

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// Newest daemon file whose process is still running.
function findDaemon() {
  let files;
  try { files = fs.readdirSync(DAEMON_DIR).filter((f) => /^hub_\d+\.json$/.test(f)); } catch { return null; }
  const list = files
    .map((f) => { const p = path.join(DAEMON_DIR, f); return { p, m: fs.statSync(p).mtimeMs }; })
    .sort((a, b) => b.m - a.m);
  for (const { p } of list) {
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (j.csrfToken && isAlive(j.pid)) return j;
    } catch { /* ignore */ }
  }
  return null;
}

function call(d, method) {
  const body = JSON.stringify({ metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' } });
  const useHttp = Boolean(d.httpPort);
  const lib = useHttp ? http : https;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      host: '127.0.0.1', port: useHttp ? d.httpPort : d.httpsPort, path: SVC + method, method: 'POST', timeout: 4000,
      rejectUnauthorized: false, // self-signed localhost cert when using https
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'X-Codeium-Csrf-Token': d.csrfToken,
        'x-antigravity-csrf-token': d.csrfToken,
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let data = '';
      res.on('data', (x) => { data += x; });
      res.on('end', () => (res.statusCode === 200 ? resolve(JSON.parse(data)) : reject(new Error(`HTTP ${res.statusCode}`))));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

// Models share quota pools (same remainingFraction + resetTime). One row per pool,
// named after the family most of its models belong to ("Gemini", "Claude", ...).
function quotaPools(json) {
  const configs = json.userStatus?.cascadeModelConfigData?.clientModelConfigs ?? [];
  const pools = new Map();
  for (const c of configs) {
    const q = c.quotaInfo;
    if (!q) continue;
    const frac = Number(q.remainingFraction ?? 0);
    const key = `${frac}|${q.resetTime ?? ''}`;
    if (!pools.has(key)) pools.set(key, { frac, resetTime: q.resetTime, labels: [] });
    pools.get(key).labels.push(String(c.label ?? ''));
  }
  return [...pools.values()].map((p) => {
    const families = p.labels.map((l) => l.split(' ')[0]).filter((w) => w && w !== 'Orchestrator');
    const counts = families.reduce((m, f) => m.set(f, (m.get(f) ?? 0) + 1), new Map());
    const label = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? p.labels[0] ?? 'Modelos';
    return {
      label,
      usedPercent: Math.round((1 - p.frac) * 1000) / 10,
      resetsAt: p.resetTime ? Date.parse(p.resetTime) : null,
      models: p.labels.length,
    };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

// "Gemini Models" -> "Gemini", "Claude and GPT models" -> "Claude/GPT"
const groupLabel = (name) => String(name ?? 'Modelos').replace(/\s+models?$/i, '').replace(/\s+and\s+/gi, '/');

// RetrieveUserQuotaSummary: per model group, a 5-hour and a weekly bucket.
function quotaGroups(json) {
  const groups = json.response?.groups ?? json.groups ?? [];
  return groups.map((g) => {
    const bucket = (win) => {
      const b = (g.buckets ?? []).find((x) => x.window === win);
      if (!b) return null;
      return {
        usedPercent: Math.round((1 - Number(b.remainingFraction ?? 1)) * 1000) / 10,
        resetsAt: b.resetTime ? Date.parse(b.resetTime) : null,
      };
    };
    return { label: groupLabel(g.displayName), fiveHour: bucket('5h'), weekly: bucket('weekly') };
  });
}

export async function collectAntigravity() {
  const d = findDaemon();
  if (!d) return { available: false, reason: 'Antigravity no está abierto' };
  try {
    const status = await call(d, 'GetUserStatus');
    const plan = status.userStatus?.planStatus?.planInfo?.planName ?? null;
    try {
      const groups = quotaGroups(await call(d, 'RetrieveUserQuotaSummary'));
      if (groups.length) return { available: true, plan, groups };
    } catch { /* older Antigravity: fall back to per-model quota */ }
    return { available: true, plan, models: quotaPools(status) };
  } catch (e) {
    return { available: false, reason: `No se pudo leer la cuota de Antigravity (${e.message})` };
  }
}
