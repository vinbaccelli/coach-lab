/** The optional email box on Academy articles. Pure checks; app/api/leads sends the result to the CRM sheet. */
export interface Lead {
  email: string;
  name: string;
  article: string;
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i;

/** A valid, consented sign-up, or null. `website` is a hidden trap field that only bots fill in. */
export function parseLead(body: unknown): Lead | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  if (b.consent !== true || text(b.website, 100)) return null;
  const email = text(b.email, 254).toLowerCase();
  if (!EMAIL.test(email)) return null;
  return { email, name: text(b.name, 80), article: text(b.article, 120).replace(/[^a-z0-9-]/g, '') };
}

/** Both must be set in the host's settings, or the box is not shown. Never in the repository. */
export function leadsConfigured(): boolean {
  return !!process.env.LEADS_WEBHOOK_URL && !!process.env.LEADS_SECRET;
}
