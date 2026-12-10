/**
 * Send one email through Resend's HTTP API (no SDK). Reads RESEND_API_KEY and,
 * optionally, EMAIL_FROM (default "AngleMotion <contracts@anglemotion.com>", a
 * sender on the domain verified in Resend). Without a key nothing is sent and
 * the result says so. Never throws: callers decide what a failure means.
 */
export type EmailResult = { ok: true } | { ok: false; reason: 'not_configured' | 'rejected' | 'network'; detail?: string };

export const DEFAULT_FROM = 'AngleMotion <contracts@anglemotion.com>';

export async function sendEmail(
  msg: { to: string; subject: string; html: string; text: string },
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<EmailResult> {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) return { ok: false, reason: 'not_configured' };
  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM?.trim() || DEFAULT_FROM, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    return { ok: false, reason: 'rejected', detail: body.message ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, reason: 'network', detail: e instanceof Error ? e.message : String(e) };
  }
}
