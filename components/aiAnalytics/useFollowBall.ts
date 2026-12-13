'use client';

/**
 * AI Analytics "Fix the ball": follow the ball from a point the user clicked (rule: lib/analytics/ball/follow.ts).
 * Reads frames from its OWN video element (never the main video, so playback, the canvas and every other tool are untouched),
 * runs the frame-difference ball finder on them and keeps the candidate that continues the ball's motion. Cancelable.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { DETECT_W, type AnalyticsResult } from '@/lib/analytics/runAnalysis';
import { detectMovingBalls } from '@/lib/analytics/ball/motionDetect';
import { detectionLag } from '@/lib/analytics/ball/frameSampling';
import { followBall, type FollowFrame, type FollowPoint } from '@/lib/analytics/ball/follow';

/** Most frames one follow run visits (about 3 s of a 30 fps clip). */
const MAX_FRAMES = 90;
/** The ball counts as lost after this long (real seconds) without a fitting find. */
const LOST_AFTER_S = 0.25;

export function useFollowBall(videoSrc: string | null, result: AnalyticsResult | null) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stopRef = useRef(false);

  useEffect(() => () => { stopRef.current = true; videoRef.current = null; }, []);
  useEffect(() => { videoRef.current = null; }, [videoSrc]);

  const stop = useCallback(() => { stopRef.current = true; }, []);

  const getVideo = useCallback(async (): Promise<HTMLVideoElement | null> => {
    if (!videoSrc) return null;
    if (videoRef.current) return videoRef.current;
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = videoSrc;
    await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('video')); });
    videoRef.current = v;
    return v;
  }, [videoSrc]);

  /** Follow from `p` forward (dir 1) or backward (-1). Resolves with the points found (possibly none). */
  const run = useCallback(async (p: FollowPoint, dir: 1 | -1, slow: number, onProgress?: (found: FollowPoint[]) => void): Promise<FollowPoint[]> => {
    if (!result) return [];
    stopRef.current = false;
    setBusy(dir === 1 ? 'Following the ball…' : 'Following the ball backward…'); setNote(null);
    try {
      const v = await getVideo(); if (!v) return [];
      const seekTo = (to: number) => new Promise<void>((res) => {
        const clamped = Math.max(result.start, Math.min(result.end, to));
        if (Math.abs(v.currentTime - clamped) < 1e-4) { res(); return; }
        const done = () => { v.removeEventListener('seeked', done); res(); };
        v.addEventListener('seeked', done); window.setTimeout(done, 2500);
        v.currentTime = clamped;
      });
      const scale = Math.min(1, DETECT_W / v.videoWidth);
      const cw = Math.max(1, Math.round(v.videoWidth * scale)), ch = Math.max(1, Math.round(v.videoHeight * scale));
      const off = document.createElement('canvas'); off.width = cw; off.height = ch;
      const ctx = off.getContext('2d', { willReadFrequently: true }); if (!ctx) return [];
      const frameDt = 1 / Math.max(1, result.fps);
      const lag = detectionLag(result.fps);
      const k = Math.max(1, slow);
      const opts = { frameDiagPx: Math.hypot(result.w, result.h), maxMissed: Math.ceil((LOST_AFTER_S * k) / frameDt) };
      const grab = async (time: number) => { await seekTo(time); ctx.drawImage(v, 0, 0, cw, ch); return ctx.getImageData(0, 0, cw, ch).data; };
      const bufs: Uint8ClampedArray[] = [];
      const frames: FollowFrame[] = [];
      let found: FollowPoint[] = [];
      // The finder compares a frame with two earlier ones: take them from before the click (in visiting order).
      for (let i = -2 * lag; i <= 0; i++) bufs.push(await grab(p.t + dir * i * frameDt));
      for (let i = 1; i <= MAX_FRAMES && !stopRef.current; i++) {
        const time = p.t + dir * i * frameDt;
        if (time < result.start || time > result.end) break;
        const cur = await grab(time);
        const r = detectMovingBalls(cur, bufs[bufs.length - lag], bufs[bufs.length - 2 * lag], cw, ch);
        bufs.push(cur); if (bufs.length > 2 * lag + 1) bufs.shift();
        frames.push({ t: time, candidates: r.cameraMoved ? [] : r.candidates.map((c) => ({ x: c.x / scale, y: c.y / scale, score: c.score })) });
        if (i % 6 === 0) {
          found = followBall(p, frames, opts);
          onProgress?.(found);
          const lastT = found.length ? found[found.length - 1].t : p.t;
          if (Math.abs(time - lastT) > LOST_AFTER_S * k) break; // lost it
        }
      }
      found = followBall(p, frames, opts);
      setNote(found.length
        ? `Followed the ball for ${found.length} frame${found.length === 1 ? '' : 's'}. If it is still wrong further on, step there and click the ball again.`
        : 'The app could not follow the ball from there (it may be too slow or too small to see). Step a few frames and click it again.');
      return found;
    } catch {
      setNote('This browser could not read the video frames for following. Click the ball on each frame instead.');
      return [];
    } finally { setBusy(null); }
  }, [result, getVideo]);

  return { busy, note, setNote, run, stop };
}
