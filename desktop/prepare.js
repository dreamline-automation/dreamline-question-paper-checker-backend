// Collects what the Windows app needs into "stage": the backend, the website and Node.js itself.
import { execSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('..', import.meta.url));
const stage = fileURLToPath(new URL('stage', import.meta.url));
rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, 'backend/scripts'), { recursive: true });
for (const name of ['src', 'web', 'assets', 'package.json', 'package-lock.json', 'scripts/check-settings.js']) {
  cpSync(join(from, name), join(stage, 'backend', name), { recursive: true });
}
execSync('npm ci --omit=dev --no-audit --no-fund', { cwd: join(stage, 'backend'), stdio: 'inherit' });
copyFileSync(process.execPath, join(stage, process.platform === 'win32' ? 'node.exe' : 'node'));
