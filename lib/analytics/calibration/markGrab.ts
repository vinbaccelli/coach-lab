/**
 * Court / net marking (components/aiAnalytics/CourtMarkDialog.tsx): which placed mark a new touch grabs to drag, if any.
 *
 * While marks are still to be placed, only the mark just placed may be grabbed (to fine-tune it), and only by a direct touch
 * (mouse, or touch with Precision off). With Precision on, a new one-finger touch ALWAYS moves the crosshair: the crosshair
 * starts where the last one was, i.e. right on the mark just placed, so grabbing there made the next mark impossible to place
 * (KNOWN_ISSUES 106: the 6th net-clearance mark followed the finger and the 7th could never be placed). To adjust a placed mark
 * with Precision on, pick it in the list or Undo. When everything is placed, any mark near the touch can be dragged.
 */
export function markToGrab<M>(opts: { next: unknown; picked: unknown; precise: boolean; last: M | null; marks: readonly M[]; dist: (m: M) => number }): M | null {
  const { next, picked, precise, last, marks, dist } = opts;
  if (next) return !precise && last && !picked && dist(last) < 16 ? last : null;
  return marks.find((m) => dist(m) < 22) ?? null;
}
