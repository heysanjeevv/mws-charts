// Economic calendar panel. No licensed economic-calendar source is configured, so this shows a clear
// "not connected" state and the provider contract. The NSE holiday list is shown only if the operator has
// placed the official file at /static/data/holidays-2026.json (never created or guessed here).

const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="13" height="12" rx="1"/><path d="M2.5 7h13M6 2v3M12 2v3"/></svg>';
const HOLIDAYS = '/static/data/holidays-2026.json';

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

/** Accepts [{date, description|name|holiday, day?}] or {holidays:[...]} or {"YYYY-MM-DD": "name"}. */
function normalise(j) {
  let arr = Array.isArray(j) ? j : Array.isArray(j?.holidays) ? j.holidays : Array.isArray(j?.CM) ? j.CM : null;
  if (!arr && j && typeof j === 'object') arr = Object.entries(j).filter(([k]) => /^\d{4}-\d{2}-\d{2}$/.test(k)).map(([date, name]) => ({ date, name }));
  return (arr || []).map(x => (typeof x === 'string' ? { date: x, name: '' } : { date: x.date || x.tradingDate || '', name: x.description || x.name || x.holiday || '' }))
    .filter(x => x.date).sort((a, b) => (a.date < b.date ? -1 : 1));
}

export default {
  id: 'calendar',
  title: 'Calendar',
  area: 'right',
  icon: ICON,
  mount(el) {
    el.classList.add('calendar');
    const hol = h('div', { class: 'calendar-sec' });
    el.append(
      h('div', { class: 'card col calendar-state' },
        h('b', { text: 'Economic calendar: not connected' }),
        h('div', { class: 'muted', text: 'No licensed economic-calendar source is configured on this server, so no events are shown. Events are never invented.' })),
      h('div', { class: 'calendar-sec' }, h('b', { text: 'A licensed provider must supply, per event' }),
        h('ul', { class: 'calendar-list' },
          h('li', null, h('b', { text: 'Event' }), ' name and scheduled date / time (with time zone; shown in IST)'),
          h('li', null, h('b', { text: 'Country' }), ' / currency'),
          h('li', null, h('b', { text: 'Actual, forecast, previous' }), ' values with units (actual filled after release)'),
          h('li', null, h('b', { text: 'Impact' }), ' (low / medium / high) as rated by the provider'),
          h('li', null, 'A stable event id and the source of the release'))),
      h('div', { class: 'calendar-sec muted' }, h('b', { text: 'Provider adapter' }),
        h('div', { text: 'A server-side adapter would fetch from the licensed API with the operator\'s key and expose GET /api/calendar?from=&to= returning [{id, event, country, time (unix s), actual, forecast, previous, unit, impact}]. This panel will render that list once the endpoint exists.' })),
      hol);
    let loaded = false;
    async function loadHolidays() {
      try {
        const r = await fetch(HOLIDAYS, { credentials: 'same-origin' });
        if (!r.ok) { hol.replaceChildren(); return; }               // file absent: omit the section
        const list = normalise(await r.json());
        if (!list.length) { hol.replaceChildren(); return; }
        const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
        hol.replaceChildren(h('b', { text: 'NSE trading holidays 2026' }),
          h('table', { class: 'tbl calendar-tbl' }, h('tbody', null, list.map(x => {
            const d = new Date(x.date + 'T00:00:00Z');
            const wd = isNaN(d) ? '' : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
            return h('tr', { class: x.date < today ? 'muted' : '' }, h('td', { text: x.date }), h('td', { text: wd }), h('td', { text: x.name }));
          }))),
          h('div', { class: 'muted', text: 'From the holiday file published with this server (exchange circular). Past dates are dimmed.' }));
        loaded = true;
      } catch (_) { hol.replaceChildren(); }
    }
    return { show() { if (!loaded) loadHolidays(); }, hide() {}, destroy() { el.replaceChildren(); } };
  },
};
