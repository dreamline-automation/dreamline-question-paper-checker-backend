// Starts and stops the same backend that is used everywhere else, with its own copy of Node.js.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app } from 'electron';

const base = app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '../stage');
const node = [join(base, 'node.exe'), join(base, 'node')].find((f) => existsSync(f));
const cwd = join(base, 'backend');
const clean = () => {
  const { NODE_OPTIONS, ELECTRON_RUN_AS_NODE, ...rest } = process.env;
  return rest;
};

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

export async function testSettings(values) {
  const child = spawn(node, ['scripts/check-settings.js'], { cwd, env: clean(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(values));
  const timer = setTimeout(() => child.kill(), 60_000);
  await new Promise((done) => { child.once('close', done).once('error', done); });
  clearTimeout(timer);
  try {
    return JSON.parse(output);
  } catch {
    return { message: 'The settings could not be tested. Check your internet and try again.' };
  }
}

let current = null;
export async function startBackend(settings, onStopped) {
  const port = await freePort();
  const address = `http://127.0.0.1:${port}`;
  const child = spawn(node, ['src/server.js'], {
    cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env: { ...clean(), ...settings, PORT: String(port), APP_ORIGIN: address, NODE_ENV: 'development', TRUST_PROXY: '0' },
  });
  let log = '';
  child.stderr.on('data', (d) => { log = (log + d).slice(-20_000); });
  const me = { child, address, stopping: false, lastLines: () => log.trim() };
  current = me;
  let ended = false;
  child.once('exit', () => {
    ended = true;
    if (current === me) current = null;
    if (me.ready && !me.stopping) onStopped(me.lastLines());
  });
  for (let i = 0; i < 120 && !ended; i++) {
    const ok = await fetch(`${address}/healthz`).then((r) => r.ok, () => false);
    if (ok) {
      me.ready = true;
      return address;
    }
    await sleep(250);
  }
  await stopBackend();
  throw new Error(log.trim() || 'The app could not start.');
}

export async function stopBackend() {
  const me = current;
  if (!me) return;
  me.stopping = true;
  const gone = new Promise((done) => { me.child.once('exit', done); });
  if (me.child.connected) me.child.disconnect(); // asks it to finish and close
  if ((await Promise.race([gone.then(() => true), sleep(6000)])) !== true) {
    me.child.kill('SIGKILL');
    await gone;
  }
}
