// Discord voice control over Discord's local RPC (named pipe \\?\pipe\discord-ipc-N).
// Needs a Discord application of your own (client id + secret, redirect http://localhost).
// First run: Discord shows an "authorize" dialog; the token is then saved in discord-token.json.
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

const TOKEN_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'discord-token.json');
const SCOPES = ['rpc', 'rpc.voice.read', 'rpc.voice.write'];
const REDIRECT_URI = 'http://localhost';
const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

function encode(op, data) {
  const json = Buffer.from(JSON.stringify(data));
  const header = Buffer.alloc(8);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

function connectPipe() {
  return new Promise((resolve, reject) => {
    const tryN = (n) => {
      if (n > 9) { reject(new Error('Discord no está abierto')); return; }
      const sock = net.createConnection(`\\\\?\\pipe\\discord-ipc-${n}`);
      sock.once('connect', () => resolve(sock));
      sock.once('error', () => tryN(n + 1));
    };
    tryN(0);
  });
}

export class DiscordRpc extends EventEmitter {
  constructor({ clientId, clientSecret }) {
    super();
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.state = { connected: false, mute: false, deaf: false, error: null };
    this.pending = new Map();
    this.sock = null;
    this.connecting = false;
    this.connect();
    setInterval(() => { if (!this.sock && !this.connecting) this.connect(); }, 15000);
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.state);
  }

  async connect() {
    this.connecting = true;
    try {
      const sock = await connectPipe();
      this.sock = sock;
      let buf = Buffer.alloc(0);
      sock.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 8) {
          const op = buf.readInt32LE(0);
          const len = buf.readInt32LE(4);
          if (buf.length < 8 + len) break;
          const msg = JSON.parse(buf.subarray(8, 8 + len).toString());
          buf = buf.subarray(8 + len);
          this.onMessage(op, msg);
        }
      });
      const lost = () => {
        if (this.sock !== sock) return;
        this.sock = null;
        for (const p of this.pending.values()) p.reject(new Error('Discord desconectado'));
        this.pending.clear();
        this.setState({ connected: false });
      };
      sock.on('close', lost);
      sock.on('error', lost);

      const ready = new Promise((resolve) => this.once('_ready', resolve));
      sock.write(encode(OP.HANDSHAKE, { v: 1, client_id: this.clientId }));
      await ready;
      await this.authenticate();
      const vs = await this.request('GET_VOICE_SETTINGS');
      await this.request('SUBSCRIBE', {}, 'VOICE_SETTINGS_UPDATE');
      this.setState({ connected: true, mute: !!vs.mute, deaf: !!vs.deaf, error: null });
    } catch (e) {
      this.sock?.destroy();
      this.sock = null;
      this.setState({ connected: false, error: e.message });
    } finally {
      this.connecting = false;
    }
  }

  onMessage(op, msg) {
    if (op === OP.PING) { this.sock?.write(encode(OP.PONG, msg)); return; }
    if (op === OP.CLOSE) { this.sock?.destroy(); return; }
    if (msg.cmd === 'DISPATCH' && msg.evt === 'READY') { this.emit('_ready'); return; }
    if (msg.cmd === 'DISPATCH' && msg.evt === 'VOICE_SETTINGS_UPDATE') {
      this.setState({ mute: !!msg.data.mute, deaf: !!msg.data.deaf });
      return;
    }
    const p = msg.nonce && this.pending.get(msg.nonce);
    if (!p) return;
    this.pending.delete(msg.nonce);
    if (msg.evt === 'ERROR') p.reject(new Error(msg.data?.message ?? 'error de Discord'));
    else p.resolve(msg.data);
  }

  request(cmd, args = {}, evt) {
    if (!this.sock) return Promise.reject(new Error('Discord no conectado'));
    const nonce = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      // AUTHORIZE waits for the user to click in Discord, so give it time.
      const timer = setTimeout(() => { this.pending.delete(nonce); reject(new Error(`timeout ${cmd}`)); },
        cmd === 'AUTHORIZE' ? 120000 : 10000);
      this.pending.set(nonce, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.sock.write(encode(OP.FRAME, { cmd, args, evt, nonce }));
    });
  }

  async oauth(params) {
    const res = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...params }),
    });
    if (!res.ok) throw new Error(`OAuth de Discord HTTP ${res.status}`);
    const t = await res.json();
    const saved = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + t.expires_in * 1000 };
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(saved, null, 2));
    return saved;
  }

  async authenticate() {
    let tok = null;
    try { tok = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8')); } catch { /* first run */ }
    if (tok && tok.expires_at - Date.now() < 24 * 3600_000) {
      try { tok = await this.oauth({ grant_type: 'refresh_token', refresh_token: tok.refresh_token }); } catch { tok = null; }
    }
    if (tok) {
      try { await this.request('AUTHENTICATE', { access_token: tok.access_token }); return; } catch { /* re-authorize */ }
    }
    this.setState({ error: 'Autoriza DeskPanel en la ventana de Discord' });
    const { code } = await this.request('AUTHORIZE', { client_id: this.clientId, scopes: SCOPES, redirect_uri: REDIRECT_URI });
    tok = await this.oauth({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI });
    await this.request('AUTHENTICATE', { access_token: tok.access_token });
  }

  async toggle(which) {
    const key = which === 'deafen' ? 'deaf' : 'mute';
    const vs = await this.request('SET_VOICE_SETTINGS', { [key]: !this.state[key] });
    this.setState({ mute: !!vs.mute, deaf: !!vs.deaf });
  }
}
