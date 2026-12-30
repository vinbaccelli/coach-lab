/**
 * AI models outside the page, one worker per model, closed when its step is done (docs/IPHONE_MEMORY.md).
 *
 * Closing a model inside the page gives back little of its memory: WebAssembly memory never shrinks, and the page keeps the graphics
 * context. Ending the worker that owns both gives back all of it. Measured 2026-12-30 with the skeleton model: 459 MB stay after
 * close() in the page, 174 MB after the worker ends (124 MB before anything was loaded), and nothing adds up over repeated runs.
 *
 * On phones by default; other devices keep the models in the page. /analysis?workers=on or ?workers=off decides it for the tab.
 * A worker that cannot start (no graphics in workers: iPhones before iOS 17) or that dies makes the caller use the page again.
 */
import { isPhoneBudgetActive } from '@/lib/stroMotionDraft/phoneBudget';

const KEY = 'am_workers';

/** Pure: the address wins, then what the tab remembers, then whether this is a phone. */
export function workersWanted(search: string, stored: string | null, phone: boolean): boolean {
  const asked = new URLSearchParams(search).get('workers') ?? stored;
  return asked === 'on' ? true : asked === 'off' ? false : phone;
}

export function modelWorkersOn(): boolean {
  if (typeof window === 'undefined' || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return false;
  let stored: string | null = null;
  try {
    const asked = new URLSearchParams(window.location.search).get('workers');
    if (asked) window.sessionStorage.setItem(KEY, asked);
    stored = window.sessionStorage.getItem(KEY);
  } catch { /* storage blocked */ }
  return workersWanted(window.location.search, stored, isPhoneBudgetActive());
}

export interface ModelWorker {
  call<T>(msg: Record<string, unknown>, transfer?: Transferable[]): Promise<T>;
  /**
   * Ends the worker. It gives back its graphics memory ITSELF first (ending it alone left 720 MB waiting for the browser's own
   * clean-up, 2026-12-30); await this before the next model is loaded. Calls still waiting are refused at once.
   */
  close(): Promise<void>;
  readonly dead: boolean;
}

/** What a worker answers: `ok` with a value, or the reason it could not. */
export interface WorkerAnswer { id: number; ok: boolean; value?: unknown; error?: string }

/** Loading a 30 MB model over a slow connection counts too. */
const ANSWER_MS = 120_000;
/** A worker that does not say it gave its memory back is ended anyway. */
const CLOSE_MS = 4_000;

export function openModelWorker(name: string, make: () => Worker, answerMs = ANSWER_MS): ModelWorker {
  const worker = make();
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  let next = 1, dead = false, closed: Promise<void> = Promise.resolve();
  const end = (why: string, tidy = false) => {
    if (dead) return;
    dead = true;
    if (tidy) closed = new Promise<void>((done) => {
      const over = () => { clearTimeout(timer); worker.terminate(); done(); };
      const timer = setTimeout(over, CLOSE_MS);
      worker.onerror = over;
      worker.onmessage = (e: MessageEvent<WorkerAnswer>) => { if (e.data?.id === 0) over(); };
      try { worker.postMessage({ op: 'end', id: 0 }); } catch { over(); }
    });
    else worker.terminate();
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error(why)); }
    waiting.clear();
  };
  worker.onmessage = (e: MessageEvent<WorkerAnswer>) => {
    const w = waiting.get(e.data?.id);
    if (!w) return;
    waiting.delete(e.data.id); clearTimeout(w.timer);
    if (e.data.ok) w.resolve(e.data.value); else w.reject(new Error(e.data.error ?? `${name}: failed`));
  };
  worker.onerror = (e) => { console.warn(`[model worker] ${name} stopped:`, e.message); end(`${name} worker stopped: ${e.message || 'unknown error'}`); };
  return {
    get dead() { return dead; },
    call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []) {
      if (dead) return Promise.reject(new Error(`${name} worker is closed`));
      const id = next++;
      return new Promise<T>((resolve, reject) => {
        // No answer at all: the worker hangs. It is ended, so the caller's next step runs in the page.
        const timer = setTimeout(() => end(`${name} worker did not answer`), answerMs);
        waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
        try { worker.postMessage({ ...msg, id }, transfer); } catch (e) { waiting.delete(id); clearTimeout(timer); reject(e as Error); }
      });
    },
    close: () => { end(`${name} worker closed`, true); return closed; },
  };
}

/** The phone took the worker's graphics memory away: its answers would be empty from then on, so it says so and is ended. */
export const GRAPHICS_LOST = 'graphics lost';

/** Worker side: hand a graphics context's memory back now, not when the browser gets round to it. */
export function dropGraphics(gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined): void {
  try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* already gone */ }
}

/** Worker side: answer every message with what `handle` returns (the transferables come from `transfer`); `free` runs once, at the end. */
export function answerCalls(handle: (msg: any) => Promise<{ value?: unknown; transfer?: Transferable[] }>, free: () => void): void { // eslint-disable-line @typescript-eslint/no-explicit-any
  const ctx = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage(m: unknown, t?: Transferable[]): void };
  ctx.onmessage = async (e: MessageEvent) => {
    const id = e.data?.id as number;
    if (e.data?.op === 'end') { try { free(); } catch { /* the end frees it */ } ctx.postMessage({ id, ok: true }); return; }
    try { const r = await handle(e.data); ctx.postMessage({ id, ok: true, value: r.value }, r.transfer ?? []); }
    catch (x) { ctx.postMessage({ id, ok: false, error: x instanceof Error ? x.message : String(x) }); }
  };
}
