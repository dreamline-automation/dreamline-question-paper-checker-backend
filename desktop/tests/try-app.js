// Uses the desktop app like a person. Usage: node tests/try-app.js [path of the installed program]
// Needs MongoDB on this computer. Uses its own settings folder and never touches real ones.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const program = process.argv[2];
const root = fileURLToPath(new URL('..', import.meta.url));
const shots = join(root, 'shots');
mkdirSync(shots, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'paper checker '));
const DB = 'mongodb://127.0.0.1:27017/';
const image = readFileSync(join(root, 'app/logo.png'));

async function open() {
  const app = await electron.launch({
    executablePath: program, args: [...(program ? [] : [root]), ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : [])],
    env: { ...process.env, PAPER_CHECKER_DATA: data }, timeout: 60_000,
  });
  await app.evaluate(({ dialog }) => {
    globalThis.shown = [];
    dialog.showMessageBox = async (_win, options) => { globalThis.shown.push(options); return { response: 2 }; };
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(45_000);
  page.on('pageerror', (err) => { console.error('Page error:', err.message); process.exitCode = 1; });
  return { app, page };
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const backends = () => (process.platform === 'win32'
  ? execFileSync('tasklist', ['/fi', 'imagename eq node.exe', '/fo', 'csv', '/v']).toString().split('\n').filter((l) => /node\.exe/.test(l)).length
  : 0);
const before = backends();

let { app, page } = await open();
console.log('1. first start asks for the settings');
await page.getByRole('heading', { name: 'Set up this computer' }).waitFor();
await page.screenshot({ path: join(shots, '1-setup.png'), fullPage: true });
await page.getByLabel('MongoDB address').fill('mongodb://127.0.0.1:1/');
await page.getByLabel('Admin email').fill('admin@example.com');
await button(page, 'Test and save').click();
await page.getByText('Could not connect to the database').waitFor();
await page.getByLabel('MongoDB address').fill(DB);
await page.getByLabel('Signup code').fill('test-secret-code');
await button(page, 'Test and save').click();

console.log('2. the app opens and an account can be made');
await page.getByRole('heading', { name: 'Log in' }).waitFor();
assert.equal((await app.evaluate(() => globalThis.shown)).at(-1).message, 'Signup code: test-secret-code');
await page.getByRole('link', { name: 'Create an account' }).click();
await page.getByLabel('Your name').fill('Admin');
await page.getByLabel('Email').fill('admin@example.com');
await page.getByLabel('Password', { exact: true }).fill('long-password-1');
await page.getByLabel('Signup code').fill('test-secret-code');
await button(page, 'Create account').click();
await page.getByText('Hello, Admin').waitFor();
await page.screenshot({ path: join(shots, '2-home.png') });

console.log('3. files are opened and turned into pages');
await page.getByRole('link', { name: /New test/ }).click();
await page.getByLabel('Class').fill('10');
await page.getByLabel('Subject').fill('Maths');
await page.getByLabel('Test number').fill('1');
await button(page, 'Next').click();
const files = page.locator('input[type=file]');
await files.nth(0).setInputFiles({ name: 'paper.png', mimeType: 'image/png', buffer: image });
const pdf = join(data, 'key.pdf');
writeFileSync(pdf, '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>');
await files.nth(1).setInputFiles(pdf);
await page.locator('.pages li').nth(1).waitFor();
await page.locator('.pages img').first().waitFor();
await page.screenshot({ path: join(shots, '3-upload.png'), fullPage: true });

console.log('4. nothing else can be opened in the window, and pages cannot reach the settings');
const address = page.url();
await page.evaluate(() => { window.open('https://example.com'); location.href = 'https://example.com'; });
await page.waitForTimeout(800);
assert.equal(new URL(page.url()).origin, new URL(address).origin);
assert.equal(app.windows().length, 1);
assert.equal(await page.evaluate(() => window.setup.open()), null);
assert.equal(await page.evaluate(() => typeof window.require), 'undefined');

console.log('5. settings are encrypted, and secrets are not shown again');
const file = readFileSync(join(data, 'settings.bin'));
if (process.platform === 'win32') assert.ok(!file.includes('test-secret-code') && !file.includes('mongodb'));
await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.find((i) => i.label === 'Settings').click());
await page.getByRole('heading', { name: 'Settings' }).waitFor();
assert.equal(await page.getByLabel('MongoDB address').inputValue(), '');
assert.ok(!JSON.stringify(await page.evaluate(() => window.setup.open())).includes('mongodb'));
await page.getByLabel('Link of the sheet').fill('https://docs.google.com/spreadsheets/d/aaaaaaaaaaaaaaaaaaaaaaaa/edit');
await button(page, 'Test and save').click();
await page.getByText('give both the link and the key file').waitFor();
await button(page, 'Cancel').click();
await page.getByText('Hello, Admin').waitFor();

console.log('6. closing stops the backend; the next start opens directly');
await app.close();
await new Promise((done) => { setTimeout(done, 1500); });
assert.equal(backends(), before);
({ app, page } = await open());
await page.getByRole('heading', { name: 'Log in' }).or(page.getByText('Hello, Admin')).waitFor();
console.log('   after opening again:', await page.getByRole('heading').first().textContent());
await page.screenshot({ path: join(shots, '4-again.png') });
assert.ok(readdirSync(data).includes('settings.bin'));
await app.close();
console.log('ALL OK');
