// MWS Script - main-thread helpers: run in a dedicated module worker with a hard timeout, or synchronously.
import { runScript, scriptToIndicatorDef, compileScript, DEFAULT_BUDGET, ScriptError } from './interp.js';

export const WORKER_TIMEOUT_MS = 2000;

/**
 * Run a script in a fresh module Worker (worker.js). Resolves with the interpreter result; rejects with
 * {message, line, col} on script errors, or a timeout error after `timeoutMs` (the worker is terminated).
 */
export function runInWorker(source, bars, inputs = {}, { timeoutMs = WORKER_TIMEOUT_MS, budget = DEFAULT_BUDGET } = {}) {
  return new Promise((resolve, reject) => {
    let w;
    try { w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch (e) { reject({ message: `could not start the script worker: ${e.message || e}`, line: 0, col: 0 }); return; }
    const plain = {};
    for (const k of ['time', 'open', 'high', 'low', 'close', 'volume']) plain[k] = Float64Array.from(bars[k], Number);
    const timer = setTimeout(() => { w.terminate(); reject({ message: `script stopped: exceeded the ${timeoutMs / 1000}-second time limit`, line: 0, col: 0, timeout: true }); }, timeoutMs);
    w.onmessage = (e) => { clearTimeout(timer); w.terminate(); if (e.data.ok) resolve({ ...e.data.result, ms: e.data.ms }); else reject(e.data.error); };
    w.onerror = (e) => { clearTimeout(timer); w.terminate(); reject({ message: e.message || 'worker error', line: 0, col: 0 }); };
    w.postMessage({ id: 1, source, bars: plain, inputs, budget });
  });
}

/** Synchronous run on the main thread (same budget) - used for chart recalculation. */
export function runSync(source, bars, inputs = {}, budget = DEFAULT_BUDGET) {
  return runScript(source, bars, { inputs, budget });
}

export { scriptToIndicatorDef, compileScript, ScriptError };
