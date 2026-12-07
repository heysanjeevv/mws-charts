// Developer console / execution logs: every API call, live connection events, errors.
import { ICON } from '../ui.js';
import { esc } from '../../core/util.js';
import { log, logLines } from '../api.js';
import { panelHead, menu, textBtn, iconBtn, TI } from '../../quant/ui.js';

const LEVELS = [['all', 'All levels'], ['error', 'Errors'], ['warn', 'Warnings']];

export default {
  id: 'console', title: 'Logs', area: 'bottom', icon: ICON.console,
  mount(el, app) {
    let level = 'all';
    el.classList.add('logs', 'tvp');
    const lvBtn = textBtn('All levels', () => menu(lvBtn, LEVELS.map(([v, l]) => ({ label: l, checked: v === level, onclick: () => { level = v; lvBtn.setLabel(l); draw(); } }))), { caret: true, title: 'Filter by level' });
    const statEl = document.createElement('span'); statEl.className = 'tvp-note logs-stat';
    const head = panelHead({ title: 'Logs', left: [Object.assign(document.createElement('span'), { className: 'tvp-vsep' }), lvBtn], right: [statEl, iconBtn(TI.x, 'Clear view', () => { cleared = Date.now(); draw(); })] });
    const pre = document.createElement('div'); pre.className = 'tvp-body logs-body';
    el.replaceChildren(head, pre);
    let cleared = 0;
    const line = e => `<div class="logs-line ${e.level === 'error' ? 'down' : e.level === 'warn' ? 'warn' : ''}"><span class="logs-t">${new Date(e.ts).toLocaleTimeString()}</span><span class="logs-lv">${esc(e.level)}</span><span class="logs-m">${esc(e.msg)}</span></div>`;
    const draw = () => { pre.innerHTML = logLines().filter(e => e.ts > cleared && (level === 'all' || e.level === level)).map(line).join('') || '<div class="empty">No log lines.</div>'; pre.scrollTop = 1e9; stat(); };
    const stat = () => { statEl.textContent = `live: ${app.live.state} · feed: ${app.live.feed || 'n/a'} · subscribed: ${app.live.refs.size} · ticks cached: ${app.live.ticks.size}`; };
    const off = log.on('line', e => { if (!el.offsetParent || e.ts <= cleared || (level !== 'all' && e.level !== level)) return; pre.querySelector('.empty')?.remove(); pre.insertAdjacentHTML('beforeend', line(e)); pre.scrollTop = 1e9; stat(); });
    return { show: draw, destroy: off };
  },
};
