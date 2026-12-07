// Battery of Logitech wireless devices from Logitech G HUB's local websocket (ws://127.0.0.1:9010).
// Only while G HUB is running. Keychron keyboards on the Keychron Link receiver don't expose their
// battery to the PC in any documented way, so they are not covered here.
import WebSocket from 'ws';

const URL = 'ws://127.0.0.1:9010';

function ghubRequest(paths) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL, ['json'], { headers: { Origin: 'file://' }, handshakeTimeout: 3000 });
    const results = new Map();
    let id = 0;
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('timeout de G HUB')); }, 6000);
    const done = (v) => { clearTimeout(timer); ws.close(); resolve(v); };
    ws.on('error', (e) => { clearTimeout(timer); reject(new Error(`G HUB no está abierto (${e.code ?? e.message})`)); });
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg.msgId || !results.has(msg.msgId)) return;
      results.get(msg.msgId).resolve(msg);
    });
    ws.on('open', async () => {
      const send = (path) => new Promise((res) => {
        const msgId = `dp${++id}`;
        results.set(msgId, { resolve: res });
        ws.send(JSON.stringify({ msgId, verb: 'GET', path }));
      });
      try { done(await paths(send)); } catch (e) { clearTimeout(timer); ws.close(); reject(e); }
    });
  });
}

export async function collectDevices() {
  try {
    const devices = await ghubRequest(async (send) => {
      const list = await send('/devices/list');
      const infos = (list.payload?.deviceInfos ?? []).filter((d) => d.state === 'ACTIVE' && !d.isSubdevice);
      const out = [];
      for (const d of infos) {
        const b = await send(`/battery/${d.id}/state`);
        if (b.result?.code !== 'SUCCESS' || b.payload?.percentage == null) continue;
        out.push({
          name: d.displayName,
          type: String(d.deviceType ?? '').toLowerCase(), // mouse | headset | keyboard ...
          percent: b.payload.percentage,
          charging: !!b.payload.charging,
          critical: !!b.payload.criticalLevel,
        });
      }
      return out;
    });
    return { available: true, devices };
  } catch (e) {
    return { available: false, reason: e.message, devices: [] };
  }
}
