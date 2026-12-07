import http from 'node:http';
import os from 'node:os';
import { WebSocketServer } from 'ws';
import { Bonjour } from 'bonjour-service';
import { loadConfig } from './config.js';
import { collectClaude } from './collectors/claude.js';
import { collectCodex, stopCodex } from './collectors/codex.js';
import { collectAntigravity } from './collectors/antigravity.js';
import { collectDevices } from './collectors/devices.js';
import { WinHelper } from './winhelper.js';
import { DiscordRpc } from './discord.js';

const cfg = loadConfig();
const once = process.argv.includes('--once');

async function collectUsage() {
  const [claude, codex, antigravity, devices] = await Promise.all([
    collectClaude(cfg).catch((e) => ({ available: false, reason: e.message })),
    collectCodex().catch((e) => ({ available: false, reason: e.message })),
    collectAntigravity().catch((e) => ({ available: false, reason: e.message })),
    collectDevices(),
  ]);
  return { claude, codex, antigravity, devices, updatedAt: Date.now() };
}

if (once) {
  const helper = new WinHelper();
  const usage = await collectUsage();
  const media = await helper.send('state').catch((e) => ({ error: e.message }));
  if (media.media?.art) media.media.art = `<${media.media.art.length} b64 chars>`;
  console.log(JSON.stringify({ usage, media }, null, 2));
  helper.stop();
  process.exit(0);
}

const helper = new WinHelper();
const state = { type: 'state', host: os.hostname(), usage: null, media: null, discord: null };
let lastArtKey = null;

// Discord: RPC (real state) when a Discord app is configured, otherwise global shortcuts.
const discord = cfg.discord.clientId && cfg.discord.clientSecret
  ? new DiscordRpc({ clientId: cfg.discord.clientId, clientSecret: cfg.discord.clientSecret })
  : null;
if (discord) {
  discord.on('state', (s) => {
    state.discord = s;
    broadcast({ type: 'discord', discord: s });
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.searchParams.get('token') !== cfg.token) { res.writeHead(401).end(); return; }
  if (url.pathname === '/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(state));
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(msg, except) {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === 1 && c !== except) c.send(data);
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://x');
  if (url.searchParams.get('token') !== cfg.token) { ws.close(4001, 'bad token'); return; }
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify(state)); // full state incl. album art

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type !== 'cmd') return;
    if (discord && (msg.cmd === 'discord-mute' || msg.cmd === 'discord-deafen')) {
      try {
        await discord.toggle(msg.cmd === 'discord-deafen' ? 'deafen' : 'mute');
        ws.send(JSON.stringify({ type: 'ack', cmd: msg.cmd, ok: true }));
      } catch (e) {
        ws.send(JSON.stringify({ type: 'ack', cmd: msg.cmd, ok: false, error: e.message }));
      }
      return;
    }
    if (msg.cmd === 'volume') {
      const v = Math.min(1, Math.max(0, Number(msg.value)));
      if (Number.isNaN(v)) return;
      const r = await helper.send(`setvolume ${v.toFixed(3)}`).catch((e) => ({ ok: false, error: e.message }));
      ws.send(JSON.stringify({ type: 'ack', cmd: msg.cmd, ...r }));
      return;
    }
    const map = {
      playpause: 'playpause',
      next: 'next',
      prev: 'prev',
      'discord-mute': `key ${cfg.discord.mute}`,
      'discord-deafen': `key ${cfg.discord.deafen}`,
    };
    const cmd = map[msg.cmd];
    if (!cmd) return;
    const r = await helper.send(cmd).catch((e) => ({ ok: false, error: e.message }));
    ws.send(JSON.stringify({ type: 'ack', cmd: msg.cmd, ...r }));
    if (msg.cmd in { playpause: 1, next: 1, prev: 1 }) setTimeout(pollMedia, 400);
  });
});

// Heartbeat so the phone notices quickly when the PC goes away (and dead sockets get cleaned).
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 10000);

async function pollUsage() {
  state.usage = await collectUsage();
  broadcast({ type: 'usage', usage: state.usage });
}

async function pollMedia() {
  const r = await helper.send('state').catch(() => null);
  if (!r?.ok) return;
  state.media = r.media;
  const m = r.media ? { ...r.media } : null;
  // Send the album art once per track, as soon as it is available (it can arrive a bit late).
  if (m?.art && m.artKey !== lastArtKey) lastArtKey = m.artKey;
  else if (m) delete m.art;
  broadcast({ type: 'media', media: m });
}

await pollUsage();
await pollMedia();
setInterval(pollUsage, cfg.pollSeconds.usage * 1000);
setInterval(pollMedia, cfg.pollSeconds.media * 1000);

server.listen(cfg.port, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log(`deskpanel agent listening on ${ips.map((ip) => `${ip}:${cfg.port}`).join(', ')}`);
  console.log(`token: ${cfg.token}`);
});

const bonjour = new Bonjour();
bonjour.publish({ name: `deskpanel-${os.hostname()}`, type: 'deskpanel', port: cfg.port });

const shutdown = () => {
  broadcast({ type: 'bye' }); // tells the phone the PC is going away -> screen off sooner
  bonjour.unpublishAll(() => bonjour.destroy());
  stopCodex();
  helper.stop();
  setTimeout(() => process.exit(0), 300);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
