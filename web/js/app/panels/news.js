// News panel. No licensed news feed is configured on this server, so this panel shows a clear "not connected"
// state and the contract a provider adapter must satisfy. It never shows invented or scraped headlines.

const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="2" y="3" width="11" height="12" rx="1"/><path d="M13 6h2.5v8a1 1 0 0 1-2 0"/><path d="M4.5 6h6M4.5 9h6M4.5 12h4"/></svg>';

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}

export default {
  id: 'news',
  title: 'News',
  area: 'right',
  icon: ICON,
  mount(el) {
    el.classList.add('news');
    el.append(
      h('div', { class: 'card col news-state' },
        h('b', { text: 'News: not connected' }),
        h('div', { class: 'muted', text: 'No licensed news source is configured on this server, so no headlines are shown. Headlines are never invented or scraped.' })),
      h('div', { class: 'news-sec' }, h('b', { text: 'A licensed provider must supply, per item' }),
        h('ul', { class: 'news-list' },
          h('li', null, h('b', { text: 'Headline' }), ' (and optional summary / body permitted by the licence)'),
          h('li', null, h('b', { text: 'Source' }), ' (publisher name, original URL)'),
          h('li', null, h('b', { text: 'Publication timestamp' }), ' (with time zone; shown in IST)'),
          h('li', null, h('b', { text: 'Symbols' }), ' (NSE / BSE tickers or ISINs the story is tagged with)'),
          h('li', null, 'A stable item id (for de-duplication) and the redistribution terms for display in this app'))),
      h('div', { class: 'news-sec muted' }, h('b', { text: 'Provider adapter' }),
        h('div', { text: 'A server-side adapter (beside server/providers/) would fetch from the licensed API with the operator\'s key, store items, and expose an endpoint such as GET /api/news?symbols=... returning [{id, headline, source, url, published (unix s), symbols[]}]. This panel will list those items and open the tagged symbol on click once that endpoint exists.' })));
    return { show() {}, hide() {}, destroy() { el.replaceChildren(); } };
  },
};
