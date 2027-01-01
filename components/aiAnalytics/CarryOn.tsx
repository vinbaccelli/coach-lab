'use client';
/**
 * Phones: "Your analysis was cut off. Carry on?" after the phone closed the page. The video, the drawings and the finished steps are on
 * the device (lib/analytics/checkpoints.ts), also after a finished analysis; nothing comes back by itself, only when the coach presses Carry on. Discard deletes the copy from the device.
 */
import { useEffect, useState } from 'react';
import { forgetJob, forgetVideo, loadVideo, unfinishedJob, worthOffering, type Job, type OpenWork } from '@/lib/analytics/checkpoints';
import { loadLastAnalysis } from '@/lib/analytics/lastResult';

const button = { minHeight: 44, padding: '0 16px', borderRadius: 10, border: '1px solid #D1D1D6', background: '#fff', font: 'inherit', fontWeight: 600, cursor: 'pointer', color: '#1D1D1F' } as const;

/** `closed`: the page was closed by the phone (its restart notice): the kept video is offered even with no analysis yet. */
export default function CarryOn({ closed, onCarryOn }: { closed: boolean; onCarryOn: (w: OpenWork) => void }) {
  const [work, setWork] = useState<{ w: OpenWork; unfinished: Job | null } | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const w = await loadVideo();
      if (!w) return;
      const unfinished = await unfinishedJob(w.fp);
      const finished = !unfinished && !!(await loadLastAnalysis(w.fp));
      if (live && worthOffering(!!unfinished, finished, closed)) setWork({ w, unfinished });
    })();
    return () => { live = false; };
  }, [closed]);
  if (!work) return null;
  return (
    <div role="dialog" aria-label="Carry on" data-testid="aa-carry-on" style={{ position: 'fixed', left: 8, right: 8, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)', zIndex: 100000, maxWidth: 460, margin: '0 auto', padding: 14, borderRadius: 12, background: '#fff', color: '#1D1D1F', border: '1px solid #D1D1D6', boxShadow: '0 4px 18px rgba(0,0,0,0.25)', fontSize: 15, lineHeight: 1.4 }}>
      <div style={{ marginBottom: 10 }}>{work.unfinished ? 'Your AI analysis was cut off. The finished steps, the video and your drawings are saved on this phone.' : 'The page was closed. Your video, drawings and finished analysis are saved on this phone.'}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" onClick={() => { const { w } = work; setWork(null); onCarryOn(w); }} style={{ ...button, flex: 1, background: 'var(--cl-accent)', borderColor: 'var(--cl-accent)', color: '#fff' }}>Carry on</button>
        <button type="button" onClick={() => { const { unfinished } = work; setWork(null); void forgetVideo(); if (unfinished) void forgetJob(unfinished.key); }} style={button}>Discard</button>
      </div>
    </div>
  );
}
