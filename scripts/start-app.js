// Used by "Start Paper Checker.bat": prepares everything, starts the app and opens the browser.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const HOME = dirname(dirname(fileURLToPath(import.meta.url)));
const PORT = '4000';
const ADDRESS = `http://localhost:${PORT}`;
const windows = process.platform === 'win32';
process.chdir(HOME);

const stop = (message) => {
  console.error(`\n${message}\n`);
  process.exit(1);
};

function openBrowser() {
  const [command, args] = windows ? ['cmd', ['/c', 'start', '', ADDRESS]]
    : process.platform === 'darwin' ? ['open', [ADDRESS]] : ['xdg-open', [ADDRESS]];
  spawn(command, args, { stdio: 'ignore', detached: !windows, windowsHide: true })
    .on('error', () => console.log(`Open this address in your browser: ${ADDRESS}`)).unref();
}

async function running() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(3000) });
    return await res.json();
  } catch {
    return null;
  }
}

// Installs the needed packages the first time, and again after an update that changed them.
function install() {
  const mark = join('node_modules', '.installed-for');
  const wanted = createHash('sha256').update(readFileSync('package-lock.json')).digest('hex');
  if (existsSync(mark) && readFileSync(mark, 'utf8') === wanted) return;
  console.log('Getting the app ready. This can take a few minutes the first time...\n');
  const { status } = spawnSync('npm install --omit=dev --no-audit --no-fund', { stdio: 'inherit', shell: true });
  if (status !== 0) stop('The app could not be installed. Check your internet and open it again.');
  writeFileSync(mark, wanted);
}

// Puts an icon on the Windows desktop, once. If this fails, the app still works.
function addDesktopIcon() {
  const mark = join('node_modules', '.icon-made');
  if (!windows || existsSync(mark)) return;
  const script = `$s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Dreamline Paper Checker.lnk'))
$s.TargetPath = Join-Path $env:APP_HOME 'Start Paper Checker.bat'
$s.WorkingDirectory = $env:APP_HOME
$s.IconLocation = Join-Path $env:APP_HOME 'assets\\logo.ico'
$s.Save()`;
  const { status } = spawnSync('powershell', ['-NoProfile', '-Command', script], { env: { ...process.env, APP_HOME: HOME }, windowsHide: true });
  if (status !== 0) return;
  writeFileSync(mark, '');
  console.log('An icon named "Dreamline Paper Checker" is now on your Desktop.');
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) stop('Node.js on this computer is too old. Install the newest LTS version from https://nodejs.org and open the app again.');

const already = await running();
if (already?.address === ADDRESS) {
  console.log('The app is already running. Opening it in your browser.');
  openBrowser();
  await sleep(1500);
  process.exit(0);
}
if (already) stop('The backend is already running in another window. Close that window and open the app again.');

install();
if (!existsSync('.env')) {
  const { status } = spawnSync(process.execPath, ['scripts/setup.js'], { stdio: 'inherit' });
  if (status !== 0 || !existsSync('.env')) stop('The setup is not finished. Open the app again to continue.');
}
addDesktopIcon();

console.log('\nStarting the app...');
// The website and the backend share one address here, so only one window is needed.
const server = spawn(process.execPath, ['--env-file=.env', 'src/server.js'], {
  stdio: ['inherit', 'ignore', 'inherit'],
  env: { ...process.env, PORT, APP_ORIGIN: ADDRESS, NODE_ENV: 'development' },
});
let ended = false;
server.on('exit', (code) => {
  ended = true;
  process.exit(code ?? 0);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal)); // the server finishes its work first

for (let i = 0; i < 60 && !ended; i++) {
  if ((await running())?.ok) {
    openBrowser();
    console.log(`\nThe app is open in your browser: ${ADDRESS}\n\nKEEP THIS WINDOW OPEN while you use the app.\nTo stop the app, close this window.\n`);
    break;
  }
  await sleep(500);
}
