import http from 'node:http';
import { createCanvas, PDFDocument } from '@napi-rs/canvas';
import mongoose from 'mongoose';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteOldFiles } from '../src/jobs/cleanup.js';
import { processNextUpload } from '../src/jobs/pages.js';
import { Page } from '../src/models/Page.js';
import { Upload } from '../src/models/Upload.js';
import { User } from '../src/models/User.js';
import { app, clearDb, login, ORIGIN, send, signup, startDb, stopDb } from './helpers.js';

beforeAll(startDb);
afterAll(stopDb);

let teacher;
let photo;
let test;

function draw(ctx, text) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 1200, 1600);
  ctx.fillStyle = '#123';
  for (let y = 100; y < 1500; y += 60) for (let x = 80; x < 1100; x += 40) ctx.fillRect(x, y, 6 + (text.length % 5), 30);
}
function makePdf(count) {
  const doc = new PDFDocument();
  for (let i = 0; i < count; i++) {
    draw(doc.beginPage(1200, 1600), `page ${i}`);
    doc.endPage();
  }
  return doc.close();
}

beforeEach(async () => {
  await clearDb();
  await signup();
  await signup({ name: 'Teacher', email: 't@example.com' }).expect(201);
  await User.updateMany({}, { status: 'approved' });
  teacher = request.agent(app);
  await login('t@example.com', undefined, teacher).expect(200);
  test = (await send('post', '/api/tests', { className: '10', subject: 'Maths', testNumber: '1' }, teacher).expect(201)).body.test;
  const canvas = createCanvas(1200, 1600);
  draw(canvas.getContext('2d'), 'photo');
  photo = await canvas.encode('jpeg', 90);
});

const upload = (body, query = {}, agent = teacher) =>
  agent.post(`/api/tests/${test.id}/uploads`).query({ kind: 'answers', name: 'a.jpg', ...query })
    .set('Origin', ORIGIN).set('Content-Type', 'application/octet-stream').send(body);
const work = async () => { while (await processNextUpload()); };
const view = async () => (await teacher.get(`/api/tests/${test.id}`).expect(200)).body;
const answers = async () => (await view()).pages.filter((p) => p.kind === 'answers');
const storedFiles = () => mongoose.connection.db.collection('private.files').countDocuments();
const storedChunks = () => mongoose.connection.db.collection('private.chunks').countDocuments();
const groupsOf = (pages) => pages.reduce((g, p, i) => {
  if (i === 0 || p.startsStudent) g.push([]);
  g.at(-1).push(p.id);
  return g;
}, []);

describe('uploading', () => {
  it('saves the file first, then makes pages in order', async () => {
    await upload(makePdf(3), { newStudent: '1' }).expect(201);
    expect(await storedFiles()).toBe(1);
    expect((await view()).pages).toHaveLength(0);
    await work();
    const pages = await answers();
    expect(pages.map((p) => p.startsStudent)).toEqual([true, false, false]);
    expect((await view()).uploads).toHaveLength(0);
    expect(await storedFiles()).toBe(6); // original removed; page + preview kept
  });
  it('continues after a crash without losing or repeating pages', async () => {
    await upload(makePdf(3)).expect(201);
    await work();
    const last = await Page.findOne({ uploadPage: 3 });
    const doc = await Upload.findOne();
    // Put things back to the moment after page 2, with the server having stopped.
    await Page.deleteOne({ _id: last._id });
    const { saveFile } = await import('../src/services/files.js');
    const original = await saveFile(Buffer.from(makePdf(3)), 'original', doc.expiresAt);
    await Upload.updateOne({ _id: doc._id }, { status: 'working', pagesDone: 2, original, availableAt: new Date(0) });
    await work();
    expect((await Page.find().sort({ order: 1 })).map((p) => p.uploadPage)).toEqual([1, 2, 3]);
  });
  it('refuses other file types, whatever their name says', async () => {
    await upload(Buffer.from('<script>alert(1)</script>'), { name: 'x.pdf' }).expect(415);
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(2000)]);
    expect((await upload(heic).expect(415)).body.code).toBe('HEIC');
    expect(await storedFiles()).toBe(0);
    expect(await storedChunks()).toBe(0);
  });
  it('leaves nothing behind when an upload stops halfway or is too big', async () => {
    const cookie = (await login('t@example.com')).headers['set-cookie'].at(-1).split(';')[0];
    const server = app.listen(0);
    const sendPieces = (megabytes, stop) => new Promise((resolve) => {
      const req = http.request({
        port: server.address().port, method: 'POST', path: `/api/tests/${test.id}/uploads?kind=answers`,
        headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/octet-stream' },
      }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('error', () => resolve('stopped'));
      // A refused upload may break the connection while this side is still sending.
      req.on('socket', (socket) => socket.on('error', () => {}));
      req.write('%PDF-1.7');
      let sent = 0;
      const more = () => {
        if (sent++ < megabytes) req.write(Buffer.alloc(1 << 20), () => setTimeout(more, 1));
        else if (stop) req.destroy();
        else req.end();
      };
      more();
    });
    expect(await sendPieces(5, true)).toBe('stopped');
    expect(await sendPieces(52, false)).toBe(413);
    await expect.poll(storedChunks, { timeout: 5000 }).toBe(0);
    expect(await storedFiles()).toBe(0);
    server.close();
  });
  it('explains a damaged file and lets the teacher remove the message', async () => {
    await upload(Buffer.from('%PDF-1.7 broken'), { name: 'bad.pdf' }).expect(201);
    await upload(photo.subarray(0, 3000)).expect(201);
    await work();
    const { uploads } = await view();
    expect(uploads.map((u) => u.status)).toEqual(['failed', 'failed']);
    expect(uploads[0].message).toMatch(/damaged/);
    await send('delete', `/api/tests/${test.id}/uploads/${uploads[0].id}`, undefined, teacher).expect(204);
    expect((await view()).uploads).toHaveLength(1);
    expect(await storedFiles()).toBe(0);
  });
  it('limits the number of pages', async () => {
    await upload(makePdf(41), { kind: 'paper' }).expect(201);
    await work();
    expect((await view()).uploads[0].message).toMatch(/40 pages/);
  });
  it('removes hidden photo details and uses the camera direction', async () => {
    const turned = await sharp(photo).withExif({ IFD0: { Artist: 'secret-place' } }).withMetadata({ orientation: 6 }).toBuffer();
    await upload(turned).expect(201);
    await work();
    const [p] = await answers();
    const res = await teacher.get(`/api/tests/${test.id}/pages/${p.id}/image?size=full`).expect(200);
    const meta = await sharp(res.body).metadata();
    expect([meta.width, meta.height, meta.exif]).toEqual([1600, 1200, undefined]);
  });
  it('warns about blurred, blank and small pages', async () => {
    await upload(photo);
    await upload(await sharp(photo).blur(8).toBuffer());
    await upload(await sharp({ create: { width: 1200, height: 1600, channels: 3, background: '#eee' } }).jpeg().toBuffer());
    await upload(await sharp(photo).resize(500).toBuffer());
    await work();
    expect((await answers()).map((p) => p.warnings)).toEqual([[], ['blurred'], ['blank'], ['small']]);
  });
});

describe('arranging pages', () => {
  it('rotates, reorders and deletes', async () => {
    await upload(makePdf(3), { newStudent: '1' });
    await work();
    let pages = await answers();
    const url = `/api/tests/${test.id}`;
    await send('patch', `${url}/pages/${pages[0].id}`, { rotation: 90 }, teacher).expect(200);
    await send('patch', `${url}/pages/${pages[0].id}`, { rotation: 45 }, teacher).expect(400);
    const ids = pages.map((p) => p.id).reverse();
    await send('put', `${url}/order`, { kind: 'answers', ids }, teacher).expect(204);
    expect((await answers()).map((p) => p.id)).toEqual(ids);
    await send('put', `${url}/order`, { kind: 'answers', ids: ids.slice(1) }, teacher).expect(409);
    // Later uploads still come after the pages already arranged.
    await upload(photo);
    await work();
    pages = await answers();
    expect(pages.slice(0, 3).map((p) => p.id)).toEqual(ids);
    await send('delete', `${url}/pages/${pages[0].id}`, undefined, teacher).expect(204);
    expect(await answers()).toHaveLength(3);
    expect(await storedFiles()).toBe(6);
  });
  it('passes "new student" to the next page when the first page is deleted', async () => {
    await upload(makePdf(2), { newStudent: '1' });
    await upload(makePdf(2), { newStudent: '1' });
    await work();
    const pages = await answers();
    await send('delete', `/api/tests/${test.id}/pages/${pages[2].id}`, undefined, teacher).expect(204);
    expect((await answers()).map((p) => p.startsStudent)).toEqual([true, false, true]);
  });
});

describe('confirming students', () => {
  it('needs all files, matches the screen, and resets after a change', async () => {
    const url = `/api/tests/${test.id}`;
    await upload(makePdf(4), { newStudent: '1' });
    await work();
    let pages = await answers();
    expect((await send('post', `${url}/students`, { groups: groupsOf(pages) }, teacher).expect(400)).body.message).toMatch(/question paper/);
    await upload(photo, { kind: 'paper' });
    await upload(photo, { kind: 'key' });
    expect((await send('post', `${url}/students`, { groups: groupsOf(pages) }, teacher).expect(409)).body.code).toBe('STILL_WORKING');
    await work();
    const old = groupsOf(pages);
    await send('patch', `${url}/pages/${pages[2].id}`, { startsStudent: true }, teacher).expect(200);
    await send('post', `${url}/students`, { groups: old }, teacher).expect(409);
    pages = await answers();
    const res = await send('post', `${url}/students`, { groups: groupsOf(pages) }, teacher).expect(200);
    expect(res.body.students.map((s) => s.pages.length)).toEqual([2, 2]);
    expect((await view()).test.studentsConfirmed).toBe(true);
    await upload(photo);
    expect((await view()).test.studentsConfirmed).toBe(false);
  });
});

describe('privacy', () => {
  it('keeps tests and pages private to their teacher and the admin', async () => {
    await upload(photo);
    await work();
    const [p] = await answers();
    const url = `/api/tests/${test.id}`;
    const image = `${url}/pages/${p.id}/image`;
    await request(app).get(image).expect(401);

    await signup({ name: 'Other', email: 'o@example.com' });
    await User.updateMany({}, { status: 'approved' });
    const other = request.agent(app);
    await login('o@example.com', undefined, other).expect(200);
    await other.get(url).expect(404);
    await other.get(image).expect(404);
    await upload(photo, {}, other).expect(404);
    await send('delete', url, undefined, other).expect(404);
    // A page cannot be reached through a test the teacher does own.
    const own = (await send('post', '/api/tests', { className: '9', subject: 'X', testNumber: '1' }, other)).body.test;
    await other.get(`/api/tests/${own.id}/pages/${p.id}/image`).expect(404);

    const admin = request.agent(app);
    await login('admin@example.com', undefined, admin).expect(200);
    await admin.get(image).expect(200).expect('Content-Type', /jpeg/).expect('Cache-Control', 'no-store');
  });
  it('deletes files after the set number of days', async () => {
    await upload(photo);
    await work();
    await deleteOldFiles(new Date(Date.now() + 29 * 86_400_000));
    expect(await answers()).toHaveLength(1);
    await deleteOldFiles(new Date(Date.now() + 31 * 86_400_000));
    expect(await answers()).toHaveLength(0);
    expect([await storedFiles(), await storedChunks()]).toEqual([0, 0]);
  });
  it('deleting a test removes everything in it', async () => {
    await upload(photo);
    await work();
    await upload(photo);
    await send('delete', `/api/tests/${test.id}`, undefined, teacher).expect(204);
    await work();
    expect([await storedFiles(), await storedChunks(), await Page.countDocuments(), await Upload.countDocuments()]).toEqual([0, 0, 0, 0]);
  });
  it('refuses the same test twice', async () => {
    await send('post', '/api/tests', { className: '10', subject: 'Maths', testNumber: '1' }, teacher).expect(409);
  });
});
