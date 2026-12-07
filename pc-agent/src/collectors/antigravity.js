// Antigravity model quotas from its local language server (only while Antigravity is open).
// The server writes ~/.gemini/antigravity/daemon/hub_<port>.json with its pid, ports and CSRF token.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';

const DAEMON_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
const RPC = '/exa.language_server_pb.LanguageServerService/GetUserStatus';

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

function call(d) {
  const body = JSON.stringify({ metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' } });
  const useHttp = Boolean(d.httpPort);
  const lib = useHttp ? http : https;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      host: '127.0.0.1', port: useHttp ? d.httpPort : d.httpsPort, path: RPC, method: 'POST', timeout: 4000,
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

export async function collectAntigravity() {
  const d = findDaemon();
  if (!d) return { available: false, reason: 'Antigravity no está abierto' };
  try {
    const json = await call(d);
    return {
      available: true,
      plan: json.userStatus?.planStatus?.planInfo?.planName ?? null,
      models: quotaPools(json),
    };
  } catch (e) {
    return { available: false, reason: `No se pudo leer la cuota de Antigravity (${e.message})` };
  }
}
