/** The Academy forum: what a member may send, and which columns are sent back. */

/** Never `*`: the tables also hold the author's e-mail address, which is nobody else's business. */
export const QUESTION_COLS = 'id,user_name,title,body,category,upvotes,created_at';
export const REPLY_COLS = 'id,user_name,body,is_coach_answer,upvotes,created_at';

const CATEGORIES = ['general', 'technique', 'equipment', 'anglemotion'];
const MAX_TITLE = 200;
const MAX_BODY = 10_000;

export type ForumPost = { ok: true; title: string; body: string; category: string } | { ok: false; error: string };

/** Clean a question or a reply. The name shown is set by the server, never taken from the request. */
export function cleanPost(raw: Record<string, unknown> | null, kind: 'question' | 'reply'): ForumPost {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const title = str(raw?.title);
  const body = str(raw?.body);
  if (kind === 'question' && !title) return { ok: false, error: 'Write a title for your question.' };
  if (kind === 'reply' && !body) return { ok: false, error: 'Write your reply first.' };
  if (title.length > MAX_TITLE) return { ok: false, error: `The title is too long (${MAX_TITLE} characters at most).` };
  if (body.length > MAX_BODY) return { ok: false, error: `The text is too long (${MAX_BODY.toLocaleString('en')} characters at most).` };
  const category = str(raw?.category);
  return { ok: true, title, body, category: CATEGORIES.includes(category) ? category : 'general' };
}
