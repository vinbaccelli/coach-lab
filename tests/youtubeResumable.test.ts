import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { uploadToResumableSession } from '@/lib/export/youtubeResumableUpload';
import { createUploadQueue } from '@/lib/uploads/backgroundUploads';

// docs/KNOWN_ISSUES.md 176. A stand-in for Google's resumable upload that refuses a piece whose numbers and bytes do not agree.
const MB = 1024 * 1024, total = 20 * MB;
const src = Buffer.alloc(total);
for (let i = 0; i < total; i += 4) src.writeUInt32LE((i * 2654435761) >>> 0, i);

async function run(fault: (n: number) => { keep?: number; downMs?: number } | null) {
  let stored = Buffer.alloc(0), n = 0, downUntil = 0, refused = 0;
  const srv = http.createServer((q, r) => {
    if (Date.now() < downUntil) { q.socket.destroy(); return; }
    const parts: Buffer[] = [];
    q.on('data', (d) => parts.push(d));
    q.on('end', () => {
      const body = Buffer.concat(parts), range = String(q.headers['content-range']);
      const answer = () => {
        if (stored.length === total) { r.writeHead(200); r.end('{"id":"abcdefghijk"}'); return; }
        r.writeHead(308, stored.length ? { range: `bytes=0-${stored.length - 1}` } : {}); r.end();
      };
      if (range.includes('*/')) { answer(); return; }
      const [, s, e] = range.match(/bytes (\d+)-(\d+)\//)!.map(Number);
      if (e - s + 1 !== body.length || s !== stored.length) { refused++; r.writeHead(400); r.end('{}'); return; }
      const f = fault(++n);
      stored = Buffer.concat([stored, body.subarray(0, f?.keep ?? body.length)]);
      if (f) { downUntil = Date.now() + (f.downMs ?? 0); q.socket.destroy(); return; }
      answer();
    });
  });
  await new Promise<void>((z) => srv.listen(0, () => z()));
  const result = await uploadToResumableSession(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/u`, new Blob([src]));
  srv.closeAllConnections(); srv.close();
  return { result, same: stored.equals(src), refused };
}
const done = { ok: true, videoId: 'abcdefghijk', url: 'https://www.youtube.com/watch?v=abcdefghijk' };

for (const [name, fault] of [
  ['no fault', () => null],
  ['half a piece stored, then the connection is lost', (n: number) => (n === 2 ? { keep: 3 * MB } : null)],
  ['a whole piece stored, its answer lost', (n: number) => (n === 2 ? {} : null)],
  ['no network for 2.5 s', (n: number) => (n === 2 ? { keep: 0, downMs: 2500 } : null)],
  ['the last answer lost', (n: number) => (n === 3 ? {} : null)],
] as const) {
  test(`YouTube upload: ${name}`, async () => {
    assert.deepEqual(await run(fault), { result: done, same: true, refused: 0 });
  });
}

test('a failed upload keeps its file and can be sent again', async () => {
  let ok = false; const files: Blob[] = [];
  const q = createUploadQueue(async (f) => { files.push(f); return ok ? { ok: true, url: 'https://youtu.be/x' } : { ok: false, error: 'The connection was lost during the upload.' }; });
  const file = new Blob(['film']);
  const id = q.enqueue({ file, title: 't', label: 'l' });
  const settle = () => new Promise((r) => setTimeout(r, 5));
  await settle();
  assert.equal(q.getSnapshot()[0].status, 'error');
  assert.equal(q.getSnapshot()[0].canRetry, true);
  ok = true; q.retry(id); await settle();
  assert.equal(q.getSnapshot()[0].status, 'done');
  assert.deepEqual(files, [file, file]);
});
