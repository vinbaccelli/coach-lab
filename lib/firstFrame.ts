/**
 * First frame after a video is loaded into /analysis (KNOWN_ISSUES 055).
 *
 * iOS Safari does not decode a frame of a paused, never-played video by
 * itself: it stops at HAVE_METADATA and the picture stays black until Play.
 * Desktop browsers decode the first frame on their own. Only strategies that
 * cannot affect LOADING are used, after the element already has metadata, and
 * each stops as soon as a frame is there:
 *
 *   S1  tiny seek  currentTime = 0.001
 *   S4  prime      muted play() → pause() → seek back to 0.001, with the media
 *       events of that play/pause swallowed before any app listener sees them
 *       (no pose loop, no playing UI, no A/B sync) and the muted state restored
 *   S5  tap        the first tap on the video area retries S1 + S4 inside the
 *       user gesture
 *
 * NEVER here: changing `src` (no media fragment), `preload`, or calling
 * `load()`. The page sets the src exactly once, as on main. The PR #94 round 2
 * fragment (`blob:…#t=0.001`) made iOS refuse the file ("Could not load this
 * video file", KNOWN_ISSUES 055 round 3).
 *
 * "Decoded" means readyState ≥ HAVE_CURRENT_DATA and a drawImage of the video
 * paints something (any alpha). Nothing here changes how the video plays once
 * it has a frame.
 */

// ── Per-element state (read by the page's error handler and ?vdebug=1) ──────

export type FirstFrameState = {
  /** A strategy has touched the element (seek / play / pause). */
  touched: boolean;
  /** The element reached readyState ≥ 1 (HAVE_METADATA) at some point. */
  reachedMetadata: boolean;
  /** A picture was on the screen (or the coach played it): a later error is about the film, not about a strategy. */
  shown?: boolean;
  /** The last strategy step that ran, for the diagnostic. */
  last: string;
};
const states = new WeakMap<HTMLVideoElement, FirstFrameState>();
export function firstFrameState(v: HTMLVideoElement): FirstFrameState | null {
  return states.get(v) ?? null;
}

/**
 * Safety net for the page's 'error' handler: ignore an error only when one of
 * our strategies had touched the element AND it had loaded metadata before (so
 * the file itself loads; the error can only be about what we did). Anything
 * else is shown exactly as on main.
 */
export function ignoreLoadError(state: Pick<FirstFrameState, 'touched' | 'reachedMetadata'> | null): boolean {
  return Boolean(state && state.touched && state.reachedMetadata);
}

/** What an error of the film means for the coach, or null when it is only the trace of a first-frame strategy. */
export function filmErrorText(state: Pick<FirstFrameState, 'touched' | 'reachedMetadata' | 'shown'> | null, decodeError: boolean): string | null {
  if (state?.shown) return 'The film could not be read any further: the file may be damaged or cut off. Open it again, or export it once more and open the new file.';
  if (ignoreLoadError(state)) return null;
  return decodeError ? 'This video format is not supported. Try exporting as MP4 (H.264).' : 'Could not load this video file. Try a different MP4 or WebM.';
}

/** The browser opened the sound but cannot decode the pictures (iPhone HEVC film on many computers): it reports no error at all. */
export const NO_PICTURE_TEXT = 'This browser can only play the sound of this film, not its pictures. Export it as MP4 (H.264) and open that file. Filming on an iPhone: Settings, Camera, Formats, “Most Compatible”.';
export const soundOnly = (v: Pick<HTMLVideoElement, 'readyState' | 'videoWidth' | 'error'>) => v.readyState >= 2 && v.videoWidth === 0 && !v.error;

/**
 * Should the "tap the video" hint be on screen? Only in the S5 state (the strategies ran, no frame yet, a tap is
 * awaited): never while the video is still loading, and never over the page's own error or "Tap to Play" screens.
 */
export function tapHintVisible(s: { waitingForTap: boolean; hasVideo: boolean; loadError: boolean; tapToPlay: boolean }): boolean {
  return s.waitingForTap && s.hasVideo && !s.loadError && !s.tapToPlay;
}

/** Is there a decoded frame to show? (readyState ≥ 2 and drawImage paints pixels.) */
export function frameDecoded(v: HTMLVideoElement): boolean {
  if (v.readyState < 2 || !(v.videoWidth > 0) || !(v.videoHeight > 0)) return false;
  try {
    const c = document.createElement('canvas');
    c.width = 8; c.height = 8;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return true;
    ctx.drawImage(v, 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
    return false;
  } catch {
    // A cross-origin stream cannot be read back: trust readyState.
    return true;
  }
}

// ── Diagnostic log (?vdebug=1) ───────────────────────────────────────────────

export type FirstFrameLogLine = { t: number; slot: string; text: string };
const logLines: FirstFrameLogLine[] = [];
const logListeners = new Set<() => void>();
let logT0 = 0;

/** Lines kept in the log, other than the export analysis' own. */
const MAX_LOG_LINES = 80;
/** Slots with their own quota (the export's skeleton analysis, KNOWN_ISSUES 061). */
const KEPT_SLOTS = new Set(['analysis']);
const MAX_KEPT_LINES = 60;

/** Slot 'trace' (the export's diagnostic, KNOWN_ISSUES 069) has a third quota of its own, so it neither pushes out nor is pushed out by the others. */
const TRACE_SLOT = 'trace';
const MAX_TRACE_LINES = 100;
const bucketOf = (slot: string): 0 | 1 | 2 => (slot === TRACE_SLOT ? 2 : KEPT_SLOTS.has(slot) ? 1 : 0);
const bucketMax = [MAX_LOG_LINES, MAX_KEPT_LINES, MAX_TRACE_LINES] as const;

export function firstFrameLog(slot: string, text: string): void {
  if (!logT0) logT0 = performance.now();
  logLines.push({ t: Math.round(performance.now() - logT0), slot, text });
  // The export analysis' own lines have their own quota: the per-seek 'seeked'
  // event lines above would otherwise push them out (KNOWN_ISSUES 061).
  const b = bucketOf(slot);
  const same = logLines.filter((l) => bucketOf(l.slot) === b).length;
  if (same > bucketMax[b]) {
    logLines.splice(logLines.findIndex((l) => bucketOf(l.slot) === b), 1);
  }
  logListeners.forEach((fn) => fn());
}
export function firstFrameLogLines(): readonly FirstFrameLogLine[] { return logLines; }
export function subscribeFirstFrameLog(fn: () => void): () => void {
  logListeners.add(fn);
  return () => { logListeners.delete(fn); };
}

/** blob (upload) / stream (URL) / none, plus "#frag" if the src carries a fragment. */
export function srcKind(src: string | null | undefined): string {
  const s = src || '';
  return `${s.startsWith('blob:') ? 'blob' : s ? 'stream' : 'none'}${s.includes('#') ? '#frag' : ''}`;
}

export function videoStateText(v: HTMLVideoElement): string {
  const err = v.error ? ` ERROR code=${v.error.code}${v.error.message ? ` "${v.error.message}"` : ''}` : '';
  return `rs=${v.readyState} ns=${v.networkState} ${v.videoWidth}x${v.videoHeight} t=${v.currentTime.toFixed(3)} `
    + `${v.paused ? 'paused' : 'playing'} src=${srcKind(v.getAttribute('src') || v.currentSrc)} muted=${v.muted}${err}`;
}

/** The extra state a stuck video is told apart by (lib/seekWait.ts): seeking, duration, seekable/buffered ranges, rate, ended, strategy. */
export function videoDetailText(v: HTMLVideoElement): string {
  const ranges = (r: TimeRanges) => {
    const out: string[] = [];
    try { for (let i = 0; i < r.length; i++) out.push(`${r.start(i).toFixed(2)}-${r.end(i).toFixed(2)}`); } catch { /* noop */ }
    return out.length ? out.join(',') : 'none';
  };
  const st = states.get(v);
  return `seeking=${v.seeking} ended=${v.ended} dur=${Number.isFinite(v.duration) ? v.duration.toFixed(3) : String(v.duration)} `
    + `rate=${v.playbackRate} seekable=${ranges(v.seekable)} buffered=${ranges(v.buffered)} strategy=${st ? st.last : 'none'}`;
}

// ── S4: swallow the media events of the prime's own play/pause ──────────────

/** Media events a play() → pause() can fire. */
const PRIME_EVENTS = ['play', 'playing', 'pause', 'timeupdate', 'waiting', 'ratechange', 'volumechange'] as const;

/**
 * While active, stops these events for `video` in the window's capture phase,
 * i.e. before any listener on the element (the app's pose loop, playback UI,
 * A/B sync, timeline) runs. Returns the off switch.
 */
function swallowMediaEvents(video: HTMLVideoElement): () => void {
  const stop = (e: Event) => { if (e.target === video) e.stopImmediatePropagation(); };
  for (const type of PRIME_EVENTS) window.addEventListener(type, stop, true);
  return () => { for (const type of PRIME_EVENTS) window.removeEventListener(type, stop, true); };
}

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

// The last time the person touched or pressed anything (any page): a play that follows it is theirs.
let lastGestureTime = 0;
let gestureHooked = false;
const lastGestureAt = () => lastGestureTime;
function hookGestures(): void {
  if (gestureHooked || typeof window === 'undefined') return;
  gestureHooked = true;
  for (const t of ['pointerdown', 'touchstart', 'keydown'] as const) window.addEventListener(t, () => { lastGestureTime = Date.now(); }, true);
}

/**
 * After the prime (a muted play, then pause, with the media events hidden from the app) the video must be PAUSED. If the pause did not hold
 * (real iPhone: the clip played by itself with the timeline's ball stuck at the start, because the app never heard "play"), pause it
 * and tell the app. Never when the coach pressed something after the prime ended: that is their play.
 */
export function shouldForcePause(s: { paused: boolean; lastGestureAt: number; settleStartedAt: number }): boolean {
  return !s.paused && s.lastGestureAt < s.settleStartedAt;
}

/** Seek to 0.001 and wait for 'seeked' (or `ms`). */
function nudge(v: HTMLVideoElement, ms = 700): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const fin = () => { if (!done) { done = true; v.removeEventListener('seeked', fin); resolve(); } };
    v.addEventListener('seeked', fin);
    window.setTimeout(fin, ms);
    try { v.currentTime = 0.001; } catch { fin(); }
  });
}

/**
 * S4: muted play() then pause(), events swallowed, muted restored, then the
 * normal seek back to 0.001 (its 'seeked' reaches the app as the S1 nudge's
 * does). `startPlay` lets a tap call play() synchronously inside its gesture.
 */
async function prime(
  v: HTMLVideoElement,
  log: (s: string) => void,
  startPlay?: Promise<void> | null,
  wasMuted: boolean = v.muted,
): Promise<void> {
  const release = swallowMediaEvents(v);
  let result = 'ok';
  try {
    v.muted = true;
    const p = startPlay ?? v.play();
    await Promise.race([p, wait(800).then(() => { throw new Error('play() did not start in 800 ms'); })]);
  } catch (e) {
    result = `play() rejected: ${e instanceof Error ? `${e.name} ${e.message}` : String(e)}`.slice(0, 120);
  } finally {
    try { v.pause(); } catch { /* noop */ }
    // The pause/timeupdate events are queued tasks: keep swallowing until they are out.
    await wait(60);
    v.muted = wasMuted;
    await wait(30); // its volumechange, if muted changed
    release();
  }
  log(`S4 prime: ${result}`);
  await nudge(v);
  await settlePaused(v, log, lastGestureAt);
}

/** How long after the prime a self-started play is still undone (a real iPhone started it late, after the first checks). */
export const SETTLE_WATCH_MS = 6000;

/**
 * Checks right after the prime, and for SETTLE_WATCH_MS after it, that the video really is paused: on a timer, and on any 'play' the
 * element fires (which the app also hears, so its timeline state agrees with the video afterwards). A play that follows a touch or
 * key press is the coach's and is left alone.
 */
async function settlePaused(v: HTMLVideoElement, log: (s: string) => void, lastGestureAt: () => number): Promise<void> {
  const settleStartedAt = Date.now();
  const undo = (why: string) => {
    if (!shouldForcePause({ paused: v.paused, lastGestureAt: lastGestureAt(), settleStartedAt })) return;
    try { v.pause(); } catch { /* noop */ }
    try { v.dispatchEvent(new Event('pause')); } catch { /* noop */ }
    log(`the video was still playing after the prime: paused (${why})`);
  };
  // Hold the window itself: the watch below outlives this call, and must not depend on a global that can be gone by then.
  const win = window;
  const sleep = (ms: number) => new Promise<void>((r) => win.setTimeout(r, ms));
  const onPlay = (e: Event) => { if (e.target === v) win.setTimeout(() => undo('play event'), 0); };
  win.addEventListener('play', onPlay, true);
  const stopAt = Date.now() + SETTLE_WATCH_MS;
  // The first checks hold up the caller (as before); the rest of the watch runs on its own, so "frame decoded" is not delayed by it.
  let waited = 0;
  for (const ms of [0, 250, 750]) {
    if (ms) { await wait(ms); waited += ms; }
    undo(`${waited} ms`);
  }
  void (async () => {
    try {
      for (const ms of [1500, 2000, 1500]) {
        if (Date.now() >= stopAt) break;
        await sleep(ms); waited += ms;
        undo(`${waited} ms`);
      }
      const left = stopAt - Date.now();
      if (left > 0) await sleep(left);
    } finally {
      win.removeEventListener('play', onPlay, true);
    }
  })();
}

/**
 * Runs the strategies for one video load. Returns a cancel function (call it
 * when the source changes or the page unmounts). `tapTarget` is the video's
 * panel, for S5.
 */
export function ensureFirstFrame(
  v: HTMLVideoElement,
  { slot, tapTarget, debug, onFrame, onTapNeeded }: { slot: string; tapTarget: () => HTMLElement | null; debug: boolean; onFrame?: () => void; onTapNeeded?: (needed: boolean) => void },
): () => void {
  let cancelled = false;
  let running = false;
  let finished = false;
  // One state per load: the page's effect calls this again for each new src.
  hookGestures();
  const state: FirstFrameState = { touched: false, reachedMetadata: v.readyState >= 1, last: 'waiting for metadata' };
  states.set(v, state);
  const log = (s: string) => {
    state.last = s;
    if (debug) firstFrameLog(slot, `${s} | ${videoStateText(v)}`);
  };
  const cleanups: Array<() => void> = [];
  const onMetaSeen = () => { state.reachedMetadata = true; };
  v.addEventListener('loadedmetadata', onMetaSeen);
  cleanups.push(() => v.removeEventListener('loadedmetadata', onMetaSeen));

  if (debug) {
    for (const type of ['loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'seeked', 'error', 'abort', 'emptied', 'stalled'] as const) {
      const fn = () => firstFrameLog(slot, `event ${type} | ${videoStateText(v)}`);
      v.addEventListener(type, fn);
      cleanups.push(() => v.removeEventListener(type, fn));
    }
    firstFrameLog(slot, `new load, src=${srcKind(v.getAttribute('src'))} | ${videoStateText(v)}`);
  }

  // The S5 state, reported to the page so it can show a hint: true while a tap is awaited, false from the moment
  // the tap arrives, a frame shows, the coach plays, or this load is cancelled. Reporting only: no strategy reads it.
  let tapNeeded = false;
  const setTapNeeded = (needed: boolean) => {
    if (tapNeeded === needed) return;
    tapNeeded = needed;
    onTapNeeded?.(needed);
  };

  const succeed = (by: string) => {
    if (finished) return;
    finished = true;
    state.shown = true;
    setTapNeeded(false);
    log(`frame decoded (${by})`);
    onFrame?.();
  };
  // Not ours to touch once the coach plays or has moved the playhead.
  const untouched = () => v.paused && v.currentTime < 0.05;

  const run = async () => {
    if (running || finished || cancelled) return;
    running = true;
    try {
      // Only on an element that has loaded metadata: nothing here may touch a load in progress.
      if (v.readyState < 1 || v.error) return;
      state.reachedMetadata = true;
      if (frameDecoded(v)) { succeed('already'); return; }
      // S1: tiny seek.
      if (untouched()) { state.touched = true; log('S1 seek 0.001'); await nudge(v); log('S1 seek 0.001 done'); }
      if (cancelled) return;
      if (frameDecoded(v)) { succeed('S1'); return; }
      // S4: prime.
      if (untouched() && !v.error) { state.touched = true; log('S4 prime'); await prime(v, log); }
      if (cancelled) return;
      if (frameDecoded(v)) { succeed('S4'); return; }
      log('no frame yet: waiting for a tap on the video (S5)');
      armTap();
    } catch (e) {
      // Never surfaces: the video simply keeps whatever it shows.
      log(`strategy error ignored: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120));
    } finally {
      running = false;
    }
  };

  // S5: retry inside the first tap's gesture (play() must start synchronously there).
  const armTap = () => {
    const el = tapTarget();
    if (!el) { log('S5 unavailable: no video panel'); return; }
    const onTap = () => {
      el.removeEventListener('pointerdown', onTap, true);
      setTapNeeded(false);
      try {
        if (cancelled || finished || v.error || frameDecoded(v)) return;
        if (!untouched()) { log('S5 skipped: video already played or moved'); return; }
        state.touched = true;
        log('S5 tap: retry S1 + S4 in the gesture');
        const wasMuted = v.muted;
        v.muted = true; // prime() restores wasMuted
        let started: Promise<void> | null = null;
        try { started = v.play(); } catch (e) { started = Promise.reject(e); }
        void (async () => {
          try {
            await prime(v, log, started, wasMuted);
            if (!cancelled && frameDecoded(v)) succeed('S5');
            else log('S5: still no frame');
          } catch (e) { log(`S5 error ignored: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120)); }
        })();
      } catch (e) { log(`S5 error ignored: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120)); }
    };
    el.addEventListener('pointerdown', onTap, true);
    cleanups.push(() => el.removeEventListener('pointerdown', onTap, true));
    // A frame can also arrive by another route (a seek, the coach pressing Play): the hint goes with it.
    const frameCheck = () => { if (tapNeeded && frameDecoded(v)) setTapNeeded(false); };
    for (const type of ['loadeddata', 'canplay', 'seeked'] as const) {
      v.addEventListener(type, frameCheck);
      cleanups.push(() => v.removeEventListener(type, frameCheck));
    }
    setTapNeeded(true);
  };

  const onMeta = () => { log('loadedmetadata → run strategies'); void run(); };
  if (v.readyState >= 1) void run();
  else {
    v.addEventListener('loadedmetadata', onMeta, { once: true });
    cleanups.push(() => v.removeEventListener('loadedmetadata', onMeta));
  }
  const onPlayed = () => { if (!v.paused && v.videoWidth > 0) state.shown = true; if (!finished && !v.paused) { finished = true; setTapNeeded(false); log('played by the coach: done'); } };
  v.addEventListener('playing', onPlayed);
  cleanups.push(() => v.removeEventListener('playing', onPlayed));

  return () => { cancelled = true; setTapNeeded(false); cleanups.forEach((fn) => fn()); };
}
