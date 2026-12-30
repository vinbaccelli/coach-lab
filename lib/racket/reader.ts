/**
 * Reads a section of the video picture by picture, frame-exact like AI Track (seek, wait until the picture is really shown), on its own
 * hidden element: the page's video is not touched. Every picture comes once, with its own time (requestVideoFrameCallback mediaTime).
 */
import { SEEK_POLL_MS, seekWaitOver } from '@/lib/trackSeek';

type Meta = { mediaTime?: number; presentedFrames?: number };
type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: Meta) => void) => number };
export const aborted = () => new DOMException('stopped', 'AbortError');

/** The time between two pictures, from the times of a few played ones (some may have been skipped). Pure. */
export function pictureTime(times: readonly number[]): number | null {
  const d = times.slice(1).map((t, i) => t - times[i]).filter((v) => v > 1e-4).sort((a, b) => a - b);
  if (d.length < 3) return null;
  const low = d[Math.floor(d.length / 5)], near = d.filter((v) => v < 1.45 * low && v > 0.6 * low);
  return near.reduce((a, b) => a + b, 0) / near.length;
}

export class PictureReader {
  readonly video: FrameVideo = document.createElement('video');
  /** Seconds between pictures. */
  step = 1 / 60;
  private givenUp = 0;
  /** The time of the picture on the element, as the browser reported it. */
  private shown = -1;
  constructor(private readonly src: string, private readonly signal: AbortSignal) {}

  async open(at: number): Promise<void> {
    const v = this.video;
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    await new Promise<void>((ok, fail) => {
      const stop = () => fail(aborted());
      if (this.signal.aborted) { stop(); return; }
      this.signal.addEventListener('abort', stop, { once: true });
      v.addEventListener('loadeddata', () => { this.signal.removeEventListener('abort', stop); ok(); }, { once: true });
      v.addEventListener('error', () => fail(new Error('the video could not be read')), { once: true });
      v.src = this.src; v.load();
    });
    await this.seek(at);
    this.step = pictureTime(await this.play(at)) ?? this.step;
  }

  /** The times of the pictures shown in a short moment of playing. */
  private async play(at: number): Promise<number[]> {
    const v = this.video, times: number[] = [];
    if (!v.requestVideoFrameCallback) return times;
    v.currentTime = Math.max(0, Math.min(at, v.duration - 0.6));
    v.playbackRate = 0.5;
    await new Promise<void>((ok) => {
      const end = window.setTimeout(ok, 2000);
      const next = () => v.requestVideoFrameCallback!((_n, m) => {
        if (typeof m.mediaTime === 'number') times.push(m.mediaTime);
        if (times.length >= 16) { window.clearTimeout(end); ok(); } else next();
      });
      next();
      v.play().catch(() => { window.clearTimeout(end); ok(); });
    });
    v.pause();
    return times;
  }

  /** Shows the picture at `t`; resolves with its own time (the asked one when the browser does not tell). */
  async seek(t: number): Promise<number> {
    const v = this.video;
    if (this.signal.aborted) throw aborted();
    t = Math.max(0, Math.min(t, v.duration - 1e-3));
    if (Math.abs(v.currentTime - t) < 5e-4) t += t > 1e-3 ? -7e-4 : 7e-4; // the same place again gives no new picture event
    const got = await new Promise<number | null>((ok) => {
      const asked = performance.now();
      let done = false, picture: number | null = null;
      const end = (m: number | null) => { if (!done) { done = true; window.clearTimeout(timer); v.removeEventListener('seeked', onSeeked); ok(m); } };
      // The picture is often reported BEFORE the seek counts as finished; a skeleton model refuses a video that is still seeking.
      const onSeeked = () => { this.givenUp = 0; if (picture !== null || !v.requestVideoFrameCallback) end(picture); };
      // Asked for before the seek (after it the picture may be there already). The old picture reported once more is not an answer yet.
      const wait = () => v.requestVideoFrameCallback?.((_n, m) => { if (done) return; if (v.seeking && m.mediaTime === this.shown) { wait(); return; } picture = m.mediaTime ?? null; if (!v.seeking) end(picture); });
      wait();
      v.addEventListener('seeked', onSeeked);
      const look = () => {
        if (this.signal.aborted) { end(null); return; }
        if (seekWaitOver(v, performance.now() - asked, this.givenUp)) { this.givenUp = v.seeking ? this.givenUp + 1 : 0; end(picture); } else timer = window.setTimeout(look, SEEK_POLL_MS);
      };
      let timer = window.setTimeout(look, SEEK_POLL_MS);
      v.currentTime = t;
    });
    if (this.signal.aborted) throw aborted();
    if (got !== null) this.shown = got;
    return got ?? t;
  }

  /** Every `stride`-th picture from `from` to `to`, in order; `see` runs while that picture is on the element. */
  async each(from: number, to: number, stride: number, see: (t: number) => Promise<void> | void): Promise<void> {
    if (!this.video.requestVideoFrameCallback) { // the browser does not tell which picture it shows: the middle of each expected one
      for (let a = Math.max(0, from) + this.step / 2; a <= Math.min(to, this.video.duration); a += this.step * stride) await see(await this.seek(a));
      return;
    }
    let t = await this.seek(Math.max(0, from)), n = 0;
    while (true) {
      if (n++ % stride === 0) await see(t);
      let next = t, reach = 1.5;
      while (next <= t + 1e-4) { // the same picture again: a longer one, look further
        if (t + reach * this.step > Math.min(to, this.video.duration) + this.step || reach > 60) return;
        next = await this.seek(t + reach * this.step); reach += reach < 4 ? 1 : 4;
      }
      while (next - t > 1.3 * this.step) { // further than one picture: is there one between?
        const mid = await this.seek(t + 0.6 * (next - t));
        if (mid <= t + 1e-4 || mid >= next - 1e-4) { await this.seek(next + 0.2 * this.step); break; }
        next = mid;
      }
      if (next > to + 1e-4) return;
      t = next;
    }
  }

  close(): void { const v = this.video; v.pause(); v.removeAttribute('src'); v.load(); }
}
