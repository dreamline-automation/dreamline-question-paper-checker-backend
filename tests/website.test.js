import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { app, startDb, stopDb } from './helpers.js';

beforeAll(startDb);
afterAll(stopDb);

it('opens the website on every screen address, with strict safety headers', async () => {
  for (const path of ['/', '/login', '/tests/0123456789abcdef01234567/check']) {
    const res = await request(app).get(path).set('Accept', 'text/html').expect(200);
    expect(res.text).toContain('<div id="root">');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).not.toContain('unsafe');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers['strict-transport-security']).toBeTruthy();
  }
});
it('sends the website files, and nothing else from the server', async () => {
  const { text } = await request(app).get('/');
  const script = /src="(\/assets\/[^"]+)"/.exec(text)[1];
  expect((await request(app).get(script).expect(200)).headers['cache-control']).toContain('immutable');
  await request(app).get('/logo.png').expect(200);
  const app1 = await request(app).get('/app.webmanifest').expect(200);
  expect(app1.headers['content-type']).toContain('manifest+json');
  for (const { src } of JSON.parse(app1.text ?? app1.body).icons) await request(app).get(src).expect(200);
  for (const path of ['/.env', '/package.json', '/src/app.js', '/assets/old.js', '/assets/../../.env', '/assets/%2e%2e/%2e%2e/package.json', '/assets/..%2f..%2fpackage.json']) {
    expect([path, [403, 404].includes((await request(app).get(path)).status)]).toEqual([path, true]);
  }
  expect((await request(app).get('/api/nothing').set('Accept', 'text/html')).status).toBe(401);
});
