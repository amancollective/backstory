// Asks Claude or OpenAI, with your own key, for the meeting briefs.
export class AiError extends Error {}

async function call(doFetch, url, opts, what) {
  let res;
  try { res = await doFetch(url, opts); } catch (e) { throw new AiError(`Backstory couldn't reach ${what}: ${e.message}`); }
  if (!res.ok) {
    let msg = '';
    try { const d = await res.json(); msg = d?.error?.message ?? ''; } catch { /* not JSON */ }
    throw new AiError(msg ? `${what}: ${msg}` : `${what} answered ${res.status}.`);
  }
  return res;
}

/** Sends one ask ({ system, text, schema }) and returns the AI's answer as an object. */
export async function ask({ provider, key, model, fetch: doFetch = fetch, apiBase }, { system, text, schema }) {
  if (!key) throw new AiError('Add an AI key in Settings to write briefs. Backstory uses your own Claude or OpenAI key.');
  try {
    if (provider === 'openai') {
      const res = await call(doFetch, `${apiBase ?? 'https://api.openai.com'}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: model || 'gpt-4.1', messages: [{ role: 'system', content: system }, { role: 'user', content: text }], response_format: { type: 'json_schema', json_schema: { name: 'brief', strict: true, schema } } }) }, 'OpenAI');
      const d = await res.json();
      const msg = d.choices?.[0]?.message;
      if (msg?.refusal) throw new AiError('The AI couldn\'t write this brief.');
      return JSON.parse(msg?.content ?? '{}');
    }
    const m = model || 'claude-opus-5-5';
    const body = { model: m, max_tokens: 8000, system, messages: [{ role: 'user', content: text }], output_config: { format: { type: 'json_schema', schema } } };
    const headers = { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' };
    if (/^claude-(fable-5-[12]|opus-5-5|opus-5$|sonnet-5-5)/.test(m)) { body.fallbacks = 'default'; headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
    if (/^claude-(opus-5-5|haiku-5-5)/.test(m)) body.output_config.effort = 'low';
    const res = await call(doFetch, `${apiBase ?? 'https://api.anthropic.com'}/v1/messages`, { method: 'POST', headers, body: JSON.stringify(body) }, 'Claude');
    const d = await res.json();
    if (d.stop_reason === 'refusal') throw new AiError('The AI couldn\'t write this brief.');
    if (d.stop_reason === 'max_tokens') throw new AiError('The brief was cut short. Try again.');
    const block = (d.content ?? []).find((b) => b.type === 'text');
    if (!block) throw new AiError('The AI gave no brief. Try again.');
    return JSON.parse(block.text);
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof SyntaxError) throw new AiError('The brief couldn\'t be read. Try again.');
    throw e;
  }
}
