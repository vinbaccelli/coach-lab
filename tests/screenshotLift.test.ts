// The toolbar Screenshot lifts the part of the drawing layer that sits over the video onto the video frame
// (lib/drawingTools.ts overlayLiftRects). After a zoom or a drag the video's rectangle extends past the canvas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlayLiftRects } from '@/lib/drawingTools';

/** Where a canvas point ends up in the output frame, through the lift. */
const mapPoint = (r: NonNullable<ReturnType<typeof overlayLiftRects>>, x: number, y: number) => ({ x: r.dx + (x - r.sx) * (r.dw / r.sw), y: r.dy + (y - r.sy) * (r.dh / r.sh) });

test('screenshot lift: no zoom, the whole video rectangle maps onto the whole frame', () => {
  const r = overlayLiftRects({ dx: 0, dy: 114, dw: 990, dh: 557 }, 990, 1992, 1280, 720)!;
  assert.deepEqual([r.sx, r.sy, r.sw, r.sh], [0, 114, 990, 557]);
  assert.deepEqual([r.dx, r.dy, r.dw, r.dh], [0, 0, 1280, 720]);
});

test('screenshot lift: zoomed in and dragged, a canvas point lands at the same place on the video as it is drawn on screen', () => {
  // The video is 2x as big as the canvas and shifted: it starts 300 px left of and 100 px above the canvas.
  const b = { dx: -300, dy: -100, dw: 1980, dh: 1114 };
  const r = overlayLiftRects(b, 990, 664 * 3, 1280, 720)!;
  assert.ok(r.sx === 0 && r.sy === 0, 'the source starts at the canvas edge');
  assert.ok(r.dx > 0 && r.dy > 0, 'the part of the frame that is off screen is left clear');
  // A mark drawn at canvas (500, 400) sits at (500 - b.dx) / b.dw of the video's width.
  const p = mapPoint(r, 500, 400);
  assert.ok(Math.abs(p.x - ((500 - b.dx) / b.dw) * 1280) < 1e-6, `x ${p.x}`);
  assert.ok(Math.abs(p.y - ((400 - b.dy) / b.dh) * 720) < 1e-6, `y ${p.y}`);
});

test('screenshot lift: the visible part is clipped on every side, and a video entirely off the canvas gives nothing', () => {
  const r = overlayLiftRects({ dx: -50, dy: -20, dw: 1000, dh: 500 }, 400, 300, 200, 100)!;
  assert.deepEqual([r.sx, r.sy, r.sw, r.sh], [0, 0, 400, 300]);
  assert.ok(Math.abs(r.dx - 10) < 1e-9 && Math.abs(r.dy - 4) < 1e-9 && Math.abs(r.dw - 80) < 1e-9 && Math.abs(r.dh - 60) < 1e-9);
  assert.equal(overlayLiftRects({ dx: 500, dy: 0, dw: 100, dh: 100 }, 400, 300, 200, 100), null);
  assert.equal(overlayLiftRects({ dx: 0, dy: 0, dw: 0, dh: 100 }, 400, 300, 200, 100), null);
});
