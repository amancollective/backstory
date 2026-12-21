// Looks people and companies up on the web with your own key: Brave Search or Tavily.
export class SearchError extends Error {}

const keep = (url) => /^https:\/\/[^\s]+$/.test(String(url ?? ''));
const clean = (v, max) => String(v ?? '').replace(/<[^>]+>/g, '').replace(/&(amp|quot|#39|lt|gt);/g, (m, e) => ({ amp: '&', quot: '"', '#39': '\'', lt: '<', gt: '>' }[e])).replace(/\s+/g, ' ').trim().slice(0, max);

/** Up to `count` results ({ title, url, snippet, age }) for one query. */
export async function search({ provider, key, fetch: doFetch = fetch, apiBase }, q, { count = 5 } = {}) {
  if (!key) throw new SearchError('Add a search key in Settings for research. Backstory uses your own Brave Search or Tavily key.');
  let res;
  try {
    if (provider === 'tavily') {
      res = await doFetch(`${apiBase ?? 'https://api.tavily.com'}/search`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: key, query: q, max_results: count, search_depth: 'basic', include_answer: false }) });
    } else {
      res = await doFetch(`${apiBase ?? 'https://api.search.brave.com'}/res/v1/web/search?count=${count}&q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json', 'X-Subscription-Token': key } });
    }
  } catch (e) { throw new SearchError(`Backstory couldn't reach the search service: ${e.message}`); }
  if (!res.ok) {
    let msg = '';
    try { const d = await res.json(); msg = d?.error?.detail ?? d?.error?.message ?? d?.detail?.error ?? d?.message ?? ''; } catch { /* not JSON */ }
    throw new SearchError(`Search: ${msg || `answered ${res.status}`}`);
  }
  const d = await res.json();
  const items = provider === 'tavily'
    ? (d.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: r.content, age: r.published_date ?? '' }))
    : (d.web?.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: r.description, age: r.age ?? r.page_age ?? '' }));
  return items.filter((r) => keep(r.url)).slice(0, count).map((r) => ({ title: clean(r.title, 200), url: String(r.url).slice(0, 500), snippet: clean(r.snippet, 500), age: clean(r.age, 40) }));
}
