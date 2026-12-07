// TradingView-style overflow arrows for a horizontal toolbar: a left / right button appears only while the strip
// overflows on that side, scrolls it smoothly, and hides at the ends. Mouse-wheel scrolling works too.
const SVG = d => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const W = 28;

export function scrollArrows(sc) {
  const host = sc?.parentElement; if (!host) return;
  host.classList.add('sa-host');
  const mk = (cls, d, title) => { let b = host.querySelector(`:scope > .${cls}`); if (!b) { b = document.createElement('button'); b.type = 'button'; b.className = 'sa ' + cls; b.title = title; b.innerHTML = SVG(d); b.hidden = true; host.append(b); } return b; };
  const l = mk('sa-l', 'M15 6l-6 6 6 6', 'Scroll left'), r = mk('sa-r', 'M9 6l6 6-6 6', 'Scroll right');
  const upd = () => {
    if (!sc.isConnected) return;
    const max = sc.scrollWidth - sc.clientWidth;
    l.style.left = sc.offsetLeft + 'px'; r.style.left = (sc.offsetLeft + sc.clientWidth - W) + 'px';
    l.hidden = !(max > 1 && sc.scrollLeft > 1);
    r.hidden = !(max > 1 && sc.scrollLeft < max - 1);
  };
  const go = dir => e => { e.preventDefault(); e.stopPropagation(); sc.scrollBy({ left: dir * Math.max(120, sc.clientWidth * 0.6), behavior: 'smooth' }); };
  l.onclick = go(-1); r.onclick = go(1);
  sc.addEventListener('scroll', upd, { passive: true });
  sc.addEventListener('wheel', e => {
    if (sc.scrollWidth <= sc.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    sc.scrollLeft += e.deltaY; e.preventDefault();
  }, { passive: false });
  host._saRO?.disconnect();
  host._saRO = new ResizeObserver(upd); host._saRO.observe(sc); host._saRO.observe(host);
  upd(); requestAnimationFrame(upd);
  return upd;
}
