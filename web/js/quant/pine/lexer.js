// Pine Script (v4/v5/v6 subset) - lexer for MWS Charts. Turns source into tokens with 1-based line:col,
// joins wrapped lines into logical lines (Pine rules: inside () / [], after a trailing operator or comma, or
// when a line is indented by a non-multiple of 4 spaces) and emits NEWLINE / INDENT / DEDENT for blocks.
// Never uses eval / new Function.

export class PineError extends Error {
  constructor(message, line = 0, col = 0) {
    super(line ? `${line}:${col} ${message}` : message);
    this.name = 'PineError';
    this.rawMessage = message;
    this.line = line;
    this.col = col;
  }
}

export const KEYWORDS = new Set(['and', 'or', 'not', 'if', 'else', 'for', 'while', 'switch', 'var', 'varip', 'true', 'false',
  'break', 'continue', 'import', 'export']);
// contextual words (also valid identifiers in some places)
export const SOFT_KEYWORDS = new Set(['to', 'by', 'in', 'type', 'method', 'enum']);

const OPS2 = new Set(['==', '!=', '<=', '>=', ':=', '=>', '+=', '-=', '*=', '/=', '%=']);
const OPS1 = new Set(['+', '-', '*', '/', '%', '<', '>', '=', '?', ':', '(', ')', '[', ']', ',', '.']);
// a logical line that ends with one of these continues on the next physical line
const TRAIL_CONT = new Set(['+', '-', '*', '/', '%', '<', '>', '==', '!=', '<=', '>=', '?', ':', ',', 'and', 'or', 'not', '=', ':=', '+=', '-=', '*=', '/=', '%=', '(', '[']);
// a physical line that starts with one of these (and is indented deeper) continues the previous one
const LEAD_CONT = new Set(['and', 'or', '?', ':', '+', '*', '/', '%', '==', '!=', '<=', '>=', '.', ')', ']', ',']);

/**
 * tokenize(src) -> { tokens, meta }.
 * Token: { type: 'num'|'str'|'color'|'id'|'kw'|'op'|'nl'|'indent'|'dedent'|'eof', value, line, col, int? }.
 * meta: { version, annotations: {key: value} } from //@version=5, //@description ... lines.
 */
export function tokenize(src) {
  src = String(src ?? '').replace(/\r\n?/g, '\n');
  const meta = { version: null, annotations: {} };
  // ---------------------------------------------------------------- pass 1: raw tokens grouped by physical line
  const lines = [];               // [{indent, toks: [...], line}]
  let cur = null;
  let i = 0, line = 1, col = 1;
  const n = src.length;
  let atLineStart = true, indent = 0;
  const startLine = () => { cur = { indent, toks: [], line }; lines.push(cur); };
  while (i < n) {
    const ch = src[i];
    if (atLineStart) {
      // measure indentation
      indent = 0;
      while (i < n && (src[i] === ' ' || src[i] === '\t')) { indent += src[i] === '\t' ? 4 : 1; i++; col++; }
      atLineStart = false;
      cur = null;
      continue;
    }
    if (ch === '\n') { i++; line++; col = 1; atLineStart = true; continue; }
    if (ch === ' ' || ch === '\t') { i++; col++; continue; }
    if (ch === '/' && src[i + 1] === '/') {
      let j = i; while (j < n && src[j] !== '\n') j++;
      const text = src.slice(i, j);
      const m = /^\/\/\s*@(\w+)\s*(?:=\s*)?(.*)$/.exec(text);
      if (m) {
        if (m[1] === 'version') meta.version = parseInt(m[2], 10) || null;
        else meta.annotations[m[1]] = (meta.annotations[m[1]] ? meta.annotations[m[1]] + '\n' : '') + m[2].trim();
      }
      col += j - i; i = j; continue;
    }
    if (!cur) startLine();
    const tl = line, tc = col;
    const push = (type, value, extra) => { const t = { type, value, line: tl, col: tc }; if (extra) Object.assign(t, extra); cur.toks.push(t); };
    // numbers
    if ((ch >= '0' && ch <= '9') || (ch === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i, isInt = true;
      while (j < n && src[j] >= '0' && src[j] <= '9') j++;
      if (src[j] === '.' && !(src[j + 1] && /[A-Za-z_]/.test(src[j + 1]))) { isInt = false; j++; while (j < n && src[j] >= '0' && src[j] <= '9') j++; }
      if ((src[j] === 'e' || src[j] === 'E') && /[-+0-9]/.test(src[j + 1] || '')) {
        let k = j + 1; if (src[k] === '+' || src[k] === '-') k++;
        if (src[k] >= '0' && src[k] <= '9') { isInt = false; j = k; while (j < n && src[j] >= '0' && src[j] <= '9') j++; }
      }
      const text = src.slice(i, j);
      push('num', Number(text), { int: isInt });
      col += j - i; i = j; continue;
    }
    // strings
    if (ch === '"' || ch === "'") {
      let j = i + 1, s = '';
      while (j < n && src[j] !== ch) {
        if (src[j] === '\n') throw new PineError('unterminated string', tl, tc);
        if (src[j] === '\\' && j + 1 < n) {
          const e = src[j + 1];
          if (e === 'n') s += '\n'; else if (e === 't') s += '\t'; else if (e === 'r') s += '\r';
          else if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(src.slice(j + 2, j + 6))) { s += String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16)); j += 4; }
          else s += e;
          j += 2; continue;
        }
        s += src[j]; j++;
      }
      if (j >= n) throw new PineError('unterminated string', tl, tc);
      push('str', s);
      col += j + 1 - i; i = j + 1; continue;
    }
    // colour literal #RRGGBB / #RRGGBBAA
    if (ch === '#') {
      const m = /^#([0-9a-fA-F]{8}|[0-9a-fA-F]{6})(?![0-9a-zA-Z_])/.exec(src.slice(i, i + 10));
      if (!m) throw new PineError('bad colour literal (expected #RRGGBB or #RRGGBBAA)', tl, tc);
      push('color', '#' + m[1].toLowerCase());
      col += m[0].length; i += m[0].length; continue;
    }
    // identifiers / keywords
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      const w = src.slice(i, j);
      if (w === 'true' || w === 'false') push('kw', w);
      else push(KEYWORDS.has(w) ? 'kw' : 'id', w);
      col += j - i; i = j; continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.has(two)) { push('op', two); i += 2; col += 2; continue; }
    if (OPS1.has(ch)) { push('op', ch); i++; col++; continue; }
    if (ch === '&' && src[i + 1] === '&') throw new PineError("use 'and' instead of '&&'", tl, tc);
    if (ch === '|' && src[i + 1] === '|') throw new PineError("use 'or' instead of '||'", tl, tc);
    if (ch === '!') throw new PineError("use 'not' instead of '!'", tl, tc);
    throw new PineError(`unexpected character '${ch}'`, tl, tc);
  }

  // ---------------------------------------------------------------- pass 2: logical lines
  const logical = [];   // [{indent, toks}]
  let depth = 0, last = null;
  const tv = (t) => (t.type === 'op' || t.type === 'kw' ? t.value : null);
  for (const pl of lines) {
    if (!pl.toks.length) continue;
    const first = pl.toks[0];
    let cont = false;
    if (last) {
      const lastTok = last.toks[last.toks.length - 1];
      if (depth > 0) cont = true;
      else if (TRAIL_CONT.has(tv(lastTok)) && !(lastTok.value === '=>')) cont = true;
      else if (pl.indent > last.indent && pl.indent % 4 !== 0) cont = true;
      else if (pl.indent > last.indent && LEAD_CONT.has(tv(first))) cont = true;
    }
    if (cont) last.toks.push(...pl.toks);
    else { last = { indent: pl.indent, toks: pl.toks.slice(), line: pl.line }; logical.push(last); }
    for (const t of pl.toks) {
      if (t.type !== 'op') continue;
      if (t.value === '(' || t.value === '[') depth++;
      else if (t.value === ')' || t.value === ']') depth = Math.max(0, depth - 1);
    }
  }

  // ---------------------------------------------------------------- pass 3: INDENT / DEDENT
  const tokens = [];
  const stack = [0];
  for (const ll of logical) {
    const f = ll.toks[0];
    if (ll.indent > stack[stack.length - 1]) { stack.push(ll.indent); tokens.push({ type: 'indent', value: '', line: f.line, col: 1 }); }
    else {
      while (ll.indent < stack[stack.length - 1]) { stack.pop(); tokens.push({ type: 'dedent', value: '', line: f.line, col: 1 }); }
      if (ll.indent !== stack[stack.length - 1]) throw new PineError('inconsistent indentation (blocks are indented by 4 spaces or a tab)', f.line, 1);
    }
    tokens.push(...ll.toks);
    const lt = ll.toks[ll.toks.length - 1];
    tokens.push({ type: 'nl', value: '', line: lt.line, col: lt.col + String(lt.value).length });
  }
  const endLine = line;
  while (stack.length > 1) { stack.pop(); tokens.push({ type: 'dedent', value: '', line: endLine, col: 1 }); }
  tokens.push({ type: 'eof', value: '', line: endLine, col: 1 });
  return { tokens, meta };
}
