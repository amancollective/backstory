// Emails a brief through Resend (resend.com), with your own key and a sending address on a domain
// you've verified there. Optional: briefs are always in the app.
export class MailError extends Error {}

export async function sendBrief({ key, from, to, fetch: doFetch = fetch, apiBase }, subject, text) {
  if (!key || !from || !to) throw new MailError('Set up email in Settings first.');
  let res;
  try {
    res = await doFetch(`${apiBase ?? 'https://api.resend.com'}/emails`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject: subject.slice(0, 200), text }) });
  } catch (e) { throw new MailError(`Backstory couldn't reach Resend: ${e.message}`); }
  if (!res.ok) {
    let msg = '';
    try { const d = await res.json(); msg = d?.message ?? d?.error ?? ''; } catch { /* not JSON */ }
    throw new MailError(`Email: ${msg || `Resend answered ${res.status}`}`);
  }
  return true;
}
