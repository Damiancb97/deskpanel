// Wraps helper/winhelper.ps1 (media session control + key presses) as a persistent child process.
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'helper', 'winhelper.ps1');

export class WinHelper {
  constructor() { this.queue = []; this.start(); }

  start() {
    this.proc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
    });
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      const waiter = this.queue.shift();
      if (!waiter) return;
      try { waiter.resolve(JSON.parse(line)); } catch (e) { waiter.reject(e); }
    });
    this.proc.on('exit', () => {
      for (const w of this.queue.splice(0)) w.reject(new Error('helper exited'));
      setTimeout(() => this.start(), 2000);
    });
  }

  send(cmd) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`helper timeout: ${cmd}`)), 10000);
      this.queue.push({
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.proc.stdin.write(`${cmd}\n`);
    });
  }

  stop() { this.proc.removeAllListeners('exit'); this.proc.kill(); }
}
