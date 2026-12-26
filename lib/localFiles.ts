/**
 * The File behind a blob: address this page made. Asking the address for its file (`fetch(url).blob()`) copies the WHOLE video into memory: on
 * a phone a match of a few GB then fails without a word. The File itself is only a handle; its parts are read with `slice`.
 * Held weakly: a video the page has let go of is not kept in memory by this list (its address is then read in ranges).
 */
const known = new Map<string, WeakRef<Blob>>();
const KEEP = 4;
export function rememberLocalFile(url: string, file: Blob): void {
  if (typeof WeakRef === 'undefined') return;
  known.delete(url); known.set(url, new WeakRef(file));
  if (known.size > KEEP) known.delete(known.keys().next().value as string);
}
export function localFile(url: string): Blob | null { return known.get(url)?.deref() ?? null; }
