// Cross-panel hand-off (builder/script -> tester). In-memory only.
const listeners = new Set();
let current = null;
export const bus = {
  get strategy() { return current; },
  /** s = {kind:'rules', name, strategy} | {kind:'script', name, source, inputs} */
  send(s) { current = s; for (const f of listeners) { try { f(s); } catch (e) { console.error(e); } } },
  on(f) { listeners.add(f); return () => listeners.delete(f); },
};

/** Open another panel if the app exposes it; returns false when it could not. */
export function openPanel(app, id, area = 'bottom') {
  const fn = area === 'right' ? app.openRight : app.openBottom;
  if (typeof fn === 'function') { fn.call(app, id); return true; }
  return false;
}
