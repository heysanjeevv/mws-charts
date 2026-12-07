// Alert sounds: original tones synthesised with WebAudio (no audio files), TradingView-like behaviour:
// - the first ring starts the moment the alert arrives (the audio context is unlocked on the first click / key press,
//   so a later alert never waits for a gesture);
// - it repeats on a fixed beat (scheduled on the audio clock, not on setTimeout, so there is no drift or bunching)
//   until stop() is called (popup OK / Stop sound) or `duration` seconds have passed (0 = ring once);
// - one ringer at a time: a new alert replaces the ring that is playing, so sounds never overlap or double;
// - volume 0..1 is applied on one master gain per ring.
export const ALERT_SOUNDS = [['chime', 'Chime'], ['bell', 'Bell'], ['beep', 'Beep'], ['ping', 'Ping'], ['none', 'No sound']];

let AC = null;
function ctx() {
  const C = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext); if (!C) return null;
  if (!AC) AC = new C({ latencyHint: 'interactive' });
  return AC;
}
// unlock on the first user gesture (browsers start the context suspended until then)
if (typeof window !== 'undefined') {
  const unlock = () => { const ac = ctx(); if (ac && ac.state === 'suspended') ac.resume().catch(() => {}); if (ac?.state === 'running') ['pointerdown', 'keydown'].forEach(e => removeEventListener(e, unlock, true)); };
  ['pointerdown', 'keydown'].forEach(e => addEventListener(e, unlock, true));
}

// one partial: fast 3 ms attack (crisp onset), exponential decay, stopped right after it is inaudible
function tone(ac, out, t, freq, dur, type = 'sine', gain = 1) {
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.02);
  return o;
}
// each pattern plays one ring at time t; `every` = the fixed repeat beat in seconds (ring length + a short gap)
const PATTERNS = {
  chime: { every: 1.6, play: (ac, out, t) => [[1046.5, 0], [1318.5, 0.15], [1568, 0.3]].flatMap(([f, d]) => [tone(ac, out, t + d, f, 0.7, 'sine', 0.5), tone(ac, out, t + d, f * 2, 0.25, 'sine', 0.1)]) },
  bell: { every: 2.0, play: (ac, out, t) => [[880, 0.55, 1.5], [880 * 2.76, 0.16, 0.8], [880 * 5.4, 0.07, 0.4], [440, 0.18, 1.3]].map(([f, g, d]) => tone(ac, out, t, f, d, 'sine', g)) },
  beep: { every: 1.0, play: (ac, out, t) => [tone(ac, out, t, 1000, 0.12, 'square', 0.16), tone(ac, out, t + 0.2, 1000, 0.12, 'square', 0.16)] },
  ping: { every: 1.0, play: (ac, out, t) => [tone(ac, out, t, 1760, 0.35, 'triangle', 0.5)] },
};

let current = null;   // the one ring that is playing: { stop }
const LOOKAHEAD = 0.3, TICK = 100;   // schedule rings up to 0.3 s ahead, checked every 100 ms

/** start ringing; returns stop(). duration = seconds to keep repeating (0 = once). */
export function playAlertSound({ name = 'chime', volume = 0.7, duration = 10 } = {}) {
  const pat = PATTERNS[name], ac = name !== 'none' && pat && ctx();
  if (!ac) return () => {};
  current?.stop();                                   // never two rings at once
  const out = ac.createGain(); out.gain.value = Math.max(0, Math.min(1, +volume || 0)); out.connect(ac.destination);
  const dur = Math.max(0, +duration || 0), nodes = [];
  let stopped = false, timer = null, start = null, k = 0;
  const pump = () => {
    if (stopped) return;
    if (start == null) start = ac.currentTime + 0.005;              // first ring: now (once the context runs)
    while (k * pat.every <= dur + 1e-6 && start + k * pat.every < ac.currentTime + LOOKAHEAD) { nodes.push(...pat.play(ac, out, start + k * pat.every)); k++; }
    if (nodes.length > 64) nodes.splice(0, nodes.length - 32);
    if (k * pat.every <= dur + 1e-6) timer = setTimeout(pump, TICK);
    else timer = setTimeout(() => me.stop(true), Math.max(0, start + (k - 1) * pat.every + 2.2 - ac.currentTime) * 1000);   // after the last ring fades
  };
  const me = {
    stop(natural = false) {
      if (stopped) return; stopped = true; clearTimeout(timer);
      if (!natural) { try { out.gain.cancelScheduledValues(ac.currentTime); out.gain.setTargetAtTime(0, ac.currentTime, 0.015); } catch (_) { /* closed */ } for (const o of nodes) { try { o.stop(ac.currentTime + 0.08); } catch (_) { /* already stopped */ } } }
      setTimeout(() => { try { out.disconnect(); } catch (_) { /* gone */ } }, 300);
      if (current === me) current = null;
    },
  };
  current = me;
  if (ac.state === 'suspended') ac.resume().then(pump, pump); else pump();
  return () => me.stop();
}
/** silence whatever is ringing (e.g. every alert popup closed) */
export function stopAlertSound() { current?.stop(); }
