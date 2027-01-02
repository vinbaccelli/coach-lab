import { localFile } from '@/lib/localFiles';

/** Tidy a measured rate: 29.97 and 30 stay what they are, noise goes. */
export const cleanFps = (fps: number): number | null => (Number.isFinite(fps) && fps >= 5 && fps <= 1000 ? Math.round(fps * 100) / 100 : null);

/**
 * Pictures per second of an opened film, read from the file itself (the first 240 pictures, no decoding). Null for a film
 * that is not a file of this page, or that cannot be read. Measuring while playing (the old way) never sees more than the
 * screen shows, so a 240 fps film read as 50 or 60.
 */
export async function fileFps(url: string): Promise<number | null> {
  const file = localFile(url);
  if (!file) return null;
  const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    return track ? cleanFps((await track.computePacketStats(240)).averagePacketRate) : null;
  } catch { return null; } finally { input.dispose?.(); }
}
