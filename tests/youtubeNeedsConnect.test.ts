// Regression: a revoked YouTube grant ("not connected", no way to connect). The upload queue threw the file away on
// needsConnect and offered nothing to click; the status endpoint still said "connected" for a revoked grant, so no
// Connect button ever appeared anywhere. See KNOWN_ISSUES 088.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUploadQueue, type UploadResult } from '../lib/uploads/backgroundUploads';
import { clearYouTubeGrantStale, isYouTubeGrantStale, markYouTubeGrantStale, subscribeYouTubeGrant } from '../lib/youtube/grantState';

const tick = () => new Promise((r) => setTimeout(r, 5));

test('needsConnect: the job waits as needs_connect and KEEPS its file; after a connect it runs again with the same file', async () => {
  const file = new Blob(['video-bytes']);
  const seen: Blob[] = [];
  let connected = false;
  const q = createUploadQueue(async (f): Promise<UploadResult> => {
    seen.push(f);
    return connected ? { ok: true, url: 'https://youtu.be/ok' } : { ok: false, needsConnect: true, error: 'YouTube not connected' };
  });
  let added = '';
  q.enqueue({ file, title: 't', label: 'Video for Alex', afterUpload: async (u) => { added = u; } });
  await tick();

  const j = q.getSnapshot()[0];
  assert.equal(j.status, 'needs_connect');
  assert.match(j.error ?? '', /Connect YouTube/);
  assert.equal(q.hasActive(), true, 'the file is in memory: closing the tab must still warn');

  connected = true;                    // the coach clicked Connect in the tray and finished the popup
  q.retryAllNeedingConnect();
  await tick(); await tick();

  assert.equal(q.getSnapshot()[0].status, 'done');
  assert.equal(added, 'https://youtu.be/ok');
  assert.equal(seen.length, 2);
  assert.equal(seen[0], file);
  assert.equal(seen[1], file, 'the SAME file was uploaded again, nothing was re-picked');
});

test('a job waiting for a connect does not block the next one', async () => {
  const a = new Blob(['a']); const b = new Blob(['b']);
  const q = createUploadQueue(async (f): Promise<UploadResult> => (f === a ? { ok: false, needsConnect: true } : { ok: true, url: 'https://youtu.be/b' }));
  q.enqueue({ file: a, title: 'A', label: 'A' });
  q.enqueue({ file: b, title: 'B', label: 'B' });
  await tick(); await tick();
  const [ja, jb] = q.getSnapshot();
  assert.equal(ja.status, 'needs_connect');
  assert.equal(jb.status, 'done');
});

test('dismissing a needs_connect job drops it (and its file); retry then does nothing', async () => {
  let calls = 0;
  const q = createUploadQueue(async (): Promise<UploadResult> => { calls++; return { ok: false, needsConnect: true }; });
  const id = q.enqueue({ file: new Blob(['x']), title: 't', label: 'a' });
  await tick();
  assert.equal(calls, 1);
  q.dismiss(id);
  assert.equal(q.getSnapshot().length, 0);
  q.retryAllNeedingConnect();
  await tick();
  assert.equal(calls, 1, 'nothing was uploaded again');
});

test('retry with nothing waiting is a no-op', async () => {
  const q = createUploadQueue(async (): Promise<UploadResult> => ({ ok: true, url: 'u' }));
  q.retryAllNeedingConnect();
  assert.equal(q.getSnapshot().length, 0);
});

test('a real failure (not needsConnect) is still an error and drops the file', async () => {
  let calls = 0;
  const q = createUploadQueue(async (): Promise<UploadResult> => { calls++; return { ok: false, error: 'quota' }; });
  q.enqueue({ file: new Blob(['x']), title: 't', label: 'a' });
  await tick();
  assert.equal(q.getSnapshot()[0].status, 'error');
  q.retryAllNeedingConnect();
  await tick();
  assert.equal(calls, 1);
});

test('grant state: marking it stale / clearing it notifies listeners and is idempotent', () => {
  clearYouTubeGrantStale();
  let n = 0;
  const off = subscribeYouTubeGrant(() => { n++; });
  assert.equal(isYouTubeGrantStale(), false);
  markYouTubeGrantStale(); markYouTubeGrantStale();
  assert.equal(isYouTubeGrantStale(), true);
  assert.equal(n, 1);
  clearYouTubeGrantStale(); clearYouTubeGrantStale();
  assert.equal(isYouTubeGrantStale(), false);
  assert.equal(n, 2);
  off();
});
