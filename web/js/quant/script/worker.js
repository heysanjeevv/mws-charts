// MWS Script - module Web Worker. Runs one script on the bars it is sent and posts the result back.
// The main thread terminates this worker after a hard 2-second timeout. Network and storage globals are
// removed before any script runs; the interpreter itself can only reach its whitelisted built-ins.
import { runScript } from './interp.js';

for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'Worker', 'SharedWorker']) {
  try { Object.defineProperty(self, k, { value: undefined, configurable: false, writable: false }); } catch { try { self[k] = undefined; } catch { /* ignore */ } }
}

self.onmessage = (e) => {
  const { id, source, bars, inputs, budget } = e.data || {};
  const t0 = Date.now();
  try {
    const r = runScript(String(source || ''), bars, { inputs: inputs || {}, budget });
    const plots = r.plots.map((p) => ({ ...p, values: p.values }));
    self.postMessage({ id, ok: true, ms: Date.now() - t0, result: { ...r, plots } });
  } catch (err) {
    self.postMessage({ id, ok: false, ms: Date.now() - t0, error: { message: err.rawMessage || err.message || String(err), line: err.line || 0, col: err.col || 0, full: err.message || String(err) } });
  }
};
