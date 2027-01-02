import test from 'node:test';
import assert from 'node:assert/strict';
import { guardVideoUrl, proxiedMediaType } from '@/lib/security/videoUrlGuard';

// Which addresses the video proxy may fetch, and what it may answer with (docs/KNOWN_ISSUES.md 160). Nothing is fetched here.

const REFUSE = [
  // names and addresses of the server's own network
  'http://localhost/a.mp4', 'http://LOCALHOST/a.mp4', 'http://a.localhost/a.mp4', 'http://intranet/a.mp4', 'http://printer.local/a.mp4', 'http://x.internal/a.mp4',
  'http://127.0.0.1/a.mp4', 'http://127.1/a.mp4', 'http://2130706433/a.mp4', 'http://0x7f000001/a.mp4', 'http://0177.0.0.1/a.mp4', 'http://0.0.0.0/a.mp4',
  'http://10.0.0.5/a.mp4', 'http://172.20.1.1/a.mp4', 'http://192.168.1.1/a.mp4', 'http://169.254.169.254/a.mp4', 'http://100.64.0.1/a.mp4',
  // the same names written in full, with the final dot
  'http://localhost./a.mp4', 'http://printer.local./a.mp4', 'http://x.internal./a.mp4', 'http://intranet./a.mp4',
  // IPv6, including the forms that carry an IPv4 address
  'http://[::1]/a.mp4', 'http://[::]/a.mp4', 'http://[fd00::1]/a.mp4', 'http://[fe80::1]/a.mp4',
  'http://[::ffff:10.0.0.1]/a.mp4', 'http://[::7f00:1]/a.mp4', 'http://[64:ff9b::a00:1]/a.mp4', 'http://[2002:a00:1::]/a.mp4',
  // other schemes, passwords in the address, not a video file, look-alike names
  'file:///etc/hosts', 'ftp://a.test/a.mp4', 'data:video/mp4,x', 'http://u:p@a.test/a.mp4', 'https://a.test/page.html', 'https://a.test/?f=a.mp4', 'https://evilyoutube.com/x', '',
];
const ALLOW = [
  'https://rr1---sn-h5q7dnl6.googlevideo.com/videoplayback?x=1', 'https://abc.supabase.co/storage/v1/object/public/a',
  'https://videos.example.test/serve.mp4', 'https://videos.example.test./serve.mp4', 'https://videos.example.test:8443/Serve.WEBM?token=1', 'http://93.184.216.34/a.mov',
];

test('addresses inside the server\'s network are refused however they are written; real video addresses still work', () => {
  assert.deepEqual(REFUSE.filter((u) => guardVideoUrl(u).ok), []);
  assert.deepEqual(ALLOW.filter((u) => !guardVideoUrl(u).ok), []);
});

test('the proxy only ever answers with a media type', () => {
  for (const t of ['video/mp4', 'video/webm', 'video/quicktime', 'audio/mp4']) assert.equal(proxiedMediaType(t), t);
  assert.equal(proxiedMediaType('video/mp4; codecs="avc1.42E01E"'), 'video/mp4');
  for (const t of [null, '', 'application/octet-stream', 'binary/octet-stream', 'application/mp4']) assert.equal(proxiedMediaType(t), 'video/mp4', String(t));
  for (const t of ['text/html', 'TEXT/HTML; charset=utf-8', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/xml', 'text/javascript', 'application/json', 'application/pdf', 'text/plain', 'multipart/x-mixed-replace', 'video/mp4\r\nX: y'.replace('\r\n', ' ')]) {
    assert.equal(proxiedMediaType(t), null, t);
  }
});
