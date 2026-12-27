'use client';

import { useState } from 'react';

/** A thumbnail and a button. YouTube's frame and scripts load only when the reader presses play. */
export default function YouTubeFacade({ id, title }: { id: string; title: string }) {
  const [playing, setPlaying] = useState(false);
  if (playing) {
    return (
      <iframe
        className="blog-video"
        src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`}
        title={title}
        allow="autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        // Every page sends COEP (next.config.js), which blocks a plain YouTube frame.
        {...{ credentialless: '' }}
      />
    );
  }
  return (
    <button type="button" className="blog-video blog-video-facade" onClick={() => setPlaying(true)} aria-label={`Play video: ${title}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt={`Video thumbnail: ${title}`} width={480} height={360} loading="lazy" />
      <span aria-hidden="true">▶</span>
    </button>
  );
}
