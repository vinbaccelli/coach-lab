/**
 * Drawing tool helpers for Fabric.js canvas.
 * Tools: pen, angle, circle, arrow, arrowAngle, bodyCircle, text
 */
import type { Canvas as FabricCanvas, Object as FabricObject } from 'fabric';

export type ToolType =
  | 'select'
  | 'pen'
  | 'line'
  | 'angle'
  | 'circle'
  | 'rect'
  | 'triangle'
  | 'arrow'
  | 'arrowAngle'
  | 'bodyCircle'
  | 'text'
  | 'skeleton'
  | 'ballShadow'
  | 'swingPath'
  | 'manualSwing'
  | 'jointChain'
  | 'erase'
  | 'zoom'
  /**
   * Explicit pan/hand mode. Panning used to be an implicit consequence of being
   * zoomed in, which silently stole drags from anything that was not a drawing
   * tool (most visibly the data column). It is a tool you enter and leave.
   */
  | 'pan'
  | 'objectMultiplier'
  | 'ruler';

export interface DrawingOptions {
  color: string;
  lineWidth: number;
  fontSize: number;
  dashed: boolean;
  /** When true, manual/auto swing paths draw an arrowhead at the final segment (like the Arrow tool). */
  arrowAtEnd?: boolean;
}

/**
 * Bearing of the arrow p1->p2, in degrees, 0..360, clockwise from +x.
 *
 * ONE convention for every consumer. The on-canvas pill used
 * `Math.abs(atan2(dy,dx))` (0..180, direction-blind) while the value committed
 * to the data column used `(atan2(dy,dx)+360)%360` (0..360), so the SAME arrow
 * showed two different numbers — an arrow drawn up-and-right read 30 on the
 * video and 330 in the column. 0..360 is the one that keeps direction, which is
 * what an arrow means, so that is the one both now use.
 *
 * Canvas Y grows DOWNWARD, so a positive bearing tilts down-right: 0 = left to
 * right, 90 = straight down, 180 = right to left.
 */
export function arrowBearingDeg(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
): number {
  const deg = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
  return Math.round((deg + 360) % 360);
}

/**
 * Smallest angle between two bearings, 0..180.
 *
 * A plain `Math.abs(a - b)` on 0..360 bearings wraps: two arrows 20 apart that
 * straddle 0 (350 and 10) differ by 340 that way. The differential a coach
 * wants is always the short way round.
 */
export function angleDifferenceDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return Math.round(d > 180 ? 360 - d : d);
}

/** Calculate the angle (in degrees) between three points: vertex at b */
export function calcAngleDeg(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
): number {
  const ab = { x: a.x - b.x, y: a.y - b.y };
  const cb = { x: c.x - b.x, y: c.y - b.y };
  const dot = ab.x * cb.x + ab.y * cb.y;
  const magAB = Math.sqrt(ab.x ** 2 + ab.y ** 2);
  const magCB = Math.sqrt(cb.x ** 2 + cb.y ** 2);
  if (magAB === 0 || magCB === 0) return 0;
  const cosAngle = Math.max(-1, Math.min(1, dot / (magAB * magCB)));
  return Math.round((Math.acos(cosAngle) * 180) / Math.PI);
}

/** Longest arc radius of a measured angle, in drawing px. */
export const ANGLE_ARC_MAX_R = 30;

/**
 * How a measured angle (vertex v, arm ends p1 and p2) is drawn: the arc is the SHORT way round between the arms (the one the
 * degrees describe), as large as the drawn arms allow (a short arm gets a short arc, never one longer than the arm), and the
 * degrees label sits just outside the arc on the bisector. The arc used to be drawn clockwise from arm 1 to arm 2 whatever the
 * side, so a second arm on the other side drew the long way round (a 37 degree angle as a 323 degree wedge), and its radius
 * was a fixed 30 px however short the arms were.
 */
export function angleArcGeometry(
  v: { x: number; y: number }, p1: { x: number; y: number }, p2: { x: number; y: number },
): { a1: number; a2: number; anticlockwise: boolean; midA: number; r: number; labelDist: number } {
  const a1 = Math.atan2(p1.y - v.y, p1.x - v.x);
  const a2 = Math.atan2(p2.y - v.y, p2.x - v.x);
  let d = a2 - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const shortest = Math.min(Math.hypot(p1.x - v.x, p1.y - v.y), Math.hypot(p2.x - v.x, p2.y - v.y));
  const r = Math.max(6, Math.min(ANGLE_ARC_MAX_R, 0.6 * shortest));
  return { a1, a2, anticlockwise: d < 0, midA: a1 + d / 2, r, labelDist: r + 16 };
}

/** Add an arrowhead at the end of a line */
export function makeArrowHead(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  headLen = 16,
) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const points = [
    { x: x2, y: y2 },
    {
      x: x2 - headLen * Math.cos(angle - Math.PI / 7),
      y: y2 - headLen * Math.sin(angle - Math.PI / 7),
    },
    {
      x: x2 - headLen * Math.cos(angle + Math.PI / 7),
      y: y2 - headLen * Math.sin(angle + Math.PI / 7),
    },
    { x: x2, y: y2 },
  ];
  return points;
}

/** Serialize all canvas objects (for undo/redo stack) */
export function serializeCanvas(canvas: FabricCanvas): string {
  return JSON.stringify(canvas.toJSON());
}

/** Restore canvas from a serialized JSON string */
export async function deserializeCanvas(
  canvas: FabricCanvas,
  json: string,
): Promise<void> {
  await canvas.loadFromJSON(JSON.parse(json));
  canvas.renderAll();
}

/**
 * Take a snapshot of the merged video + canvas as a PNG data URL, at the
 * video's NATIVE resolution.
 *
 * `videoBounds` is the video's rect inside `overlayCanvas`, in BACKING-STORE
 * pixels with zoom/pan applied — get it from `CanvasOverlay.getVideoBounds()`,
 * never by recomputing it here.
 *
 * Why it is required: the overlay canvas is CONTAINER-sized and the video is
 * letterboxed within it (plus DPR scaling, plus a zoom/pan transform), so the
 * annotations occupy only a sub-rect of the canvas. Blitting the whole canvas
 * over the frame — which this function used to do — stretches the letterbox
 * bars onto the video and shifts every annotation by the letterbox offset,
 * scaled by canvasSize/videoRectSize. It only looked right when the container
 * aspect happened to match the video's.
 *
 * When bounds are unavailable we return the clean video frame rather than a
 * knowingly misaligned composite.
 */
/**
 * Which part of the overlay canvas to copy onto the output frame, and where. `bounds` is the video's rectangle in the
 * overlay canvas's pixels (it can start before the canvas or end after it when zoomed in); the output frame is outW x outH.
 * Returns the source rect clipped to the canvas and the destination rect that matches it, or null when nothing is visible.
 */
export function overlayLiftRects(
  bounds: { dx: number; dy: number; dw: number; dh: number },
  canvasW: number, canvasH: number, outW: number, outH: number,
): { sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number } | null {
  if (!(bounds.dw > 0 && bounds.dh > 0 && canvasW > 0 && canvasH > 0 && outW > 0 && outH > 0)) return null;
  const x0 = Math.max(0, bounds.dx), y0 = Math.max(0, bounds.dy);
  const x1 = Math.min(canvasW, bounds.dx + bounds.dw), y1 = Math.min(canvasH, bounds.dy + bounds.dh);
  if (!(x1 > x0 && y1 > y0)) return null;
  const kx = outW / bounds.dw, ky = outH / bounds.dh;
  return { sx: x0, sy: y0, sw: x1 - x0, sh: y1 - y0, dx: (x0 - bounds.dx) * kx, dy: (y0 - bounds.dy) * ky, dw: (x1 - x0) * kx, dh: (y1 - y0) * ky };
}

export function captureFrame(
  videoEl: HTMLVideoElement,
  overlayCanvas: HTMLCanvasElement,
  videoBounds?: { dx: number; dy: number; dw: number; dh: number } | null,
): string {
  const w = videoEl.videoWidth || videoEl.clientWidth;
  const h = videoEl.videoHeight || videoEl.clientHeight;

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d')!;

  // Draw current video frame
  ctx.drawImage(videoEl, 0, 0, w, h);

  // Lift ONLY the region of the overlay that sits over the video, and map it
  // onto the full output frame. When the video is zoomed in, its rectangle extends past the edge of the overlay canvas;
  // the part inside the canvas and its matching part of the frame are computed here (overlayLiftRects) instead of
  // leaving it to drawImage's out-of-range handling, which differs between browsers (drawings landed shifted after a
  // zoom or a drag on a phone).
  const lift = videoBounds ? overlayLiftRects(videoBounds, overlayCanvas.width, overlayCanvas.height, w, h) : null;
  if (lift) ctx.drawImage(overlayCanvas, lift.sx, lift.sy, lift.sw, lift.sh, lift.dx, lift.dy, lift.dw, lift.dh);

  return tmp.toDataURL('image/png');
}

/** Download a data URL as a file */
export function downloadDataURL(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  a.click();
}

// ── Arrowheads (Canvas: Arrow / Arrow+angle tools, swing path "arrow at end") ──

/** Half the angle at an arrowhead's tip. */
export const ARROW_HEAD_HALF_ANGLE = Math.PI / 7;

/** Head length for a line width: `min`, or `perWidth` × the width once that is larger. */
/**
 * Head size (screen px) of the arrow tool and of the swing-path arrow: a small minimum, then growing
 * with the line width. The old minimums (14 and 12 px) were too big for a thin line on a phone.
 */
export const ARROW_HEAD = { arrow: { min: 8, per: 2.5 }, swing: { min: 7, per: 3 } } as const;

export function arrowHeadLength(lineWidth: number, min: number, perWidth: number): number {
  return Math.max(min, (Number.isFinite(lineWidth) ? lineWidth : 0) * perWidth);
}

export type ArrowHeadGeometry = {
  tip: { x: number; y: number };
  left: { x: number; y: number };
  right: { x: number; y: number };
  /** Middle of the head's back edge. */
  base: { x: number; y: number };
  /** Where the line must stop: the head's base, or null when the line is not longer than the head. */
  shaftEnd: { x: number; y: number } | null;
};

/**
 * The head of an arrow pointing from `from` to `tip`, `length` long, and where its line
 * must end (the base) so the line never shows through or past the head. Null when the
 * two points coincide (no direction).
 */
export function arrowHeadGeometry(
  from: { x: number; y: number },
  tip: { x: number; y: number },
  length: number,
): ArrowHeadGeometry | null {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 0) || !(length > 0)) return null;
  const a = Math.atan2(dy, dx);
  const h = ARROW_HEAD_HALF_ANGLE;
  const back = length * Math.cos(h);
  const ux = dx / len;
  const uy = dy / len;
  const base = { x: tip.x - ux * back, y: tip.y - uy * back };
  return {
    tip: { x: tip.x, y: tip.y },
    left: { x: tip.x - length * Math.cos(a - h), y: tip.y - length * Math.sin(a - h) },
    right: { x: tip.x - length * Math.cos(a + h), y: tip.y - length * Math.sin(a + h) },
    base,
    shaftEnd: len > back ? base : null,
  };
}

// ── Swing path timing ────────────────────────────────────────────────────────

/** Tolerance (s) at both ends of a swing path's time range (the same 1 ms the snapshot holds use). */
export const SWING_TIME_EPS = 0.001;

/**
 * Is a finished swing path drawn at video time `t`? From its earliest to its latest
 * click time (inclusive). A path without click times (drawn before times were stored,
 * or on a source with no video clock) is always drawn, as before; so is every path when
 * no time is known for the frame.
 */
export function swingPathVisibleAt(times: readonly number[] | undefined, t: number | undefined): boolean {
  if (t === undefined || !Number.isFinite(t)) return true;
  if (!times || times.length === 0) return true;
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of times) {
    if (!Number.isFinite(x)) continue;
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  if (lo === Infinity) return true;
  return t >= lo - SWING_TIME_EPS && t <= hi + SWING_TIME_EPS;
}

// ── Data column: touch targets and placement (Canvas) ────────────────────────

/** Smallest touch target (px), Apple HIG. */
export const TOUCH_TARGET_PX = 44;

type Box = { x: number; y: number; w: number; h: number };

/**
 * What a press at `p` grabs on the data column at `r`: its resize corner (only while the
 * column is selected, as only then the grip shows), its header (drag), or nothing. On a
 * finger both targets are at least TOUCH_TARGET_PX: the header band is extended downward
 * into the column, the corner is a 44 px square centred on it.
 */
export function dataColumnHit(
  p: { x: number; y: number },
  r: Box,
  o: { headerH: number; touch: boolean; selected: boolean; /** A press anywhere on the column grabs it, like the webcam picture (a tap without a move still presses the row). */ body?: boolean },
): 'resize' | 'header' | 'body' | null {
  // Mouse: the original box (22 px in, 6 px out). Finger: a 44 px square centred on the corner.
  const inside = o.touch ? TOUCH_TARGET_PX / 2 : 22;
  const outside = o.touch ? TOUCH_TARGET_PX / 2 : 6;
  const cx = r.x + r.w;
  const cy = r.y + r.h;
  if (o.selected && p.x >= cx - inside && p.x <= cx + outside && p.y >= cy - inside && p.y <= cy + outside) return 'resize';
  const headerH = Math.min(r.h, o.touch ? Math.max(o.headerH, TOUCH_TARGET_PX) : o.headerH);
  if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + headerH) return 'header';
  if (o.body && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return 'body';
  return null;
}

/**
 * The column's top-left as fractions of the canvas, kept fully inside the canvas (black bars included: the
 * coach moves it into the empty space above or below the video). `_video` is kept for the callers' signature.
 */
export function clampColumnPos(
  frac: { x: number; y: number },
  size: { w: number; h: number },
  canvas: { w: number; h: number },
  _video?: { dx: number; dy: number; dw: number; dh: number } | null,
): { x: number; y: number } {
  if (!(canvas.w > 0) || !(canvas.h > 0)) return frac;
  // The whole canvas, black bars included: the coach puts the column in the empty space above or below a
  // video that does not fill the screen. (The generated video keeps it inside the video frame itself.)
  const px = Math.max(0, Math.min(canvas.w - size.w, frac.x * canvas.w));
  const py = Math.max(0, Math.min(canvas.h - size.h, frac.y * canvas.h));
  return { x: px / canvas.w, y: py / canvas.h };
}
