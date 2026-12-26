import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_PATH = path.join(root, 'config.json');

const defaults = () => ({
  port: 8787,
  token: crypto.randomBytes(16).toString('hex'),
  pollSeconds: { usage: 60, media: 2 },
  claude: {
    // Opt-in: ask Anthropic for the real plan % (uses your Claude Code login token).
    // Undocumented endpoint; the agent renews the login in ~/.claude/.credentials.json when it expires.
    // Anthropic reserves that login for Claude Code and its own apps: see the README before enabling it.
    useOAuthUsage: false,
    // Optional token budgets to draw a bar from the local estimate (0 = no bar).
    fiveHourTokenBudget: 0,
    weeklyTokenBudget: 0,
  },
  discord: {
    // Preferred: your own Discord app (discord.com/developers) -> real mute/deafen state via RPC.
    clientId: '',
    clientSecret: '',
    // Fallback when clientId is empty: set these shortcuts in Discord > Settings > Keybinds.
    mute: 'ctrl+shift+f9',
    deafen: 'ctrl+shift+f10',
  },
});

function merge(base, over) {
  for (const [k, v] of Object.entries(over ?? {})) {
    base[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(base[k] ?? {}, v) : v;
  }
  return base;
}

export function loadConfig() {
  let saved = {};
  if (fs.existsSync(CONFIG_PATH)) saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const cfg = merge(defaults(), saved);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  return cfg;
}
