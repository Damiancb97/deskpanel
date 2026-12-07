// Antigravity model quotas from its local language server (only while Antigravity is open).
// Finds language_server.exe, reads its CSRF token from the command line, finds its listening
// ports and calls LanguageServerService/GetUserStatus on localhost.
import { execFile } from 'node:child_process';
import https from 'node:https';
import http from 'node:http';
import { promisify } from 'node:util';

const run = promisify(execFile);
const RPC = '/exa.language_server_pb.LanguageServerService/GetUserStatus';
let known = null; // { pid, csrf, port, proto }

async function findServer() {
  const ps = `Get-CimInstance Win32_Process -Filter "Name like 'language_server%'" | ` +
    `Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true });
  if (!stdout.trim()) return null;
  const procs = [].concat(JSON.parse(stdout)).filter((p) => /antigravity/i.test(p.CommandLine ?? ''));
  for (const p of procs) {
    const m = /--csrf_token[= ](\S+)/.exec(p.CommandLine ?? '');
    if (m) return { pid: p.ProcessId, csrf: m[1] };
  }
  return null;
}

async function listeningPorts(pid) {
  const { stdout } = await run('netstat', ['-ano', '-p', 'TCP'], { windowsHide: true });
  const ports = new Set();
  for (const line of stdout.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols[3] === 'LISTENING' && cols[4] === String(pid)) {
      const m = /:(\d+)$/.exec(cols[1]);
      if (m) ports.add(Number(m[1]));
    }
  }
  return [...ports];
}

function call(proto, port, csrf) {
  const body = JSON.stringify({ metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' } });
  const lib = proto === 'https' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      host: '127.0.0.1', port, path: RPC, method: 'POST', timeout: 3000,
      rejectUnauthorized: false, // self-signed localhost cert
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'X-Codeium-Csrf-Token': csrf,
        'x-antigravity-csrf-token': csrf,
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('end', () => (res.statusCode === 200 ? resolve(JSON.parse(data)) : reject(new Error(`HTTP ${res.statusCode}`))));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

// Walk the response for any object that carries quotaInfo (shape varies between versions).
function extractQuotas(json) {
  const out = [];
  const visit = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.quotaInfo && typeof o.quotaInfo === 'object') {
      const q = o.quotaInfo;
      const frac = q.remainingFraction ?? (q.remainingFraction === undefined ? 1 : 0);
      out.push({
        label: o.label ?? o.displayName ?? o.modelName ?? o.model ?? 'model',
        usedPercent: Math.round((1 - Number(frac)) * 1000) / 10,
        resetsAt: q.resetTime ? Date.parse(q.resetTime) : null,
      });
    }
    for (const v of Object.values(o)) visit(v);
  };
  visit(json);
  return out;
}

export async function collectAntigravity() {
  try {
    if (known) {
      try {
        const json = await call(known.proto, known.port, known.csrf);
        return { available: true, models: extractQuotas(json), plan: json.userStatus?.planStatus?.planInfo?.planName ?? null };
      } catch { known = null; }
    }
    const srv = await findServer();
    if (!srv) return { available: false, reason: 'Antigravity no está abierto' };
    for (const port of await listeningPorts(srv.pid)) {
      for (const proto of ['https', 'http']) {
        try {
          const json = await call(proto, port, srv.csrf);
          known = { ...srv, port, proto };
          return { available: true, models: extractQuotas(json), plan: json.userStatus?.planStatus?.planInfo?.planName ?? null };
        } catch { /* try next */ }
      }
    }
    return { available: false, reason: 'No se pudo leer la cuota de Antigravity' };
  } catch (e) {
    return { available: false, reason: e.message };
  }
}
