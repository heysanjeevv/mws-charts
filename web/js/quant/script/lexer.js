// MWS Script - lexer. An original small series language for MWS Charts (not compatible with, and not
// modelled as a clone of, any other platform's language). Produces tokens with 1-based line:col and
// Python-style NEWLINE / INDENT / DEDENT for block bodies. Newlines inside (), [] are ignored.

export class ScriptError extends Error {
  constructor(message, line = 0, col = 0) {
    super(line ? `${line}:${col} ${message}` : message);
    this.name = 'ScriptError';
    this.rawMessage = message;
    this.line = line;
    this.col = col;
  }
}

export const KEYWORDS = new Set(['and', 'or', 'not', 'if', 'else', 'fn', 'true', 'false', 'na', 'var']);

const OPS3 = [];
const OPS2 = ['==', '!=', '<=', '>=', '=>', ':=', '&&', '||'];
const OPS1 = ['+', '-', '*', '/', '%', '<', '>', '=', '?', ':', '(', ')', '[', ']', ',', '.', '!'];

/**
 * tokenize(src) -> {tokens, meta}. Token: {type:'num'|'str'|'id'|'kw'|'op'|'nl'|'indent'|'dedent'|'eof', value, line, col}.
 * meta collects //@key value annotations (e.g. //@name, //@overlay, //@description).
 */
export function tokenize(src) {
  const tokens = [], meta = {};
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const indents = [0];
  let depth = 0; // bracket depth
  const open = []; // positions of unclosed brackets
  for (let ln = 0; ln < lines.length; ln++) {
    const text = lines[ln];
    const lineNo = ln + 1;
    let i = 0;
    // indentation (only at bracket depth 0)
    if (depth === 0) {
      let w = 0;
      while (i < text.length && (text[i] === ' ' || text[i] === '\t')) { w += text[i] === '\t' ? 4 : 1; i++; }
      const rest = text.slice(i);
      if (rest === '' || rest.startsWith('//')) {
        const m = /^\/\/@(\w+)\s*(.*)$/.exec(rest);
        if (m) meta[m[1]] = m[2].trim();
        continue;
      }
      const top = indents[indents.length - 1];
      if (w > top) { indents.push(w); tokens.push({ type: 'indent', value: w, line: lineNo, col: 1 }); }
      else if (w < top) {
        while (indents.length > 1 && w < indents[indents.length - 1]) { indents.pop(); tokens.push({ type: 'dedent', value: w, line: lineNo, col: 1 }); }
        if (w !== indents[indents.length - 1]) throw new ScriptError('inconsistent indentation', lineNo, 1);
      }
    }
    while (i < text.length) {
      const ch = text[i], col = i + 1;
      if (ch === ' ' || ch === '\t') { i++; continue; }
      if (ch === '/' && text[i + 1] === '/') break; // comment
      if ((ch >= '0' && ch <= '9') || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) {
        const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(i));
        tokens.push({ type: 'num', value: Number(m[0]), line: lineNo, col });
        i += m[0].length;
        if (/[A-Za-z_]/.test(text[i] || '')) throw new ScriptError(`unexpected character "${text[i]}" after number`, lineNo, i + 1);
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
        const w = m[0];
        tokens.push({ type: KEYWORDS.has(w) ? 'kw' : 'id', value: w, line: lineNo, col });
        i += w.length;
        continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1, s = '';
        while (j < text.length && text[j] !== ch) {
          if (text[j] === '\\' && j + 1 < text.length) { const e = text[j + 1]; s += e === 'n' ? '\n' : e === 't' ? '\t' : e; j += 2; continue; }
          s += text[j++];
        }
        if (j >= text.length) throw new ScriptError('unterminated string', lineNo, col);
        tokens.push({ type: 'str', value: s, line: lineNo, col });
        i = j + 1;
        continue;
      }
      const two = text.slice(i, i + 2);
      let op = OPS3.find((o) => text.startsWith(o, i)) || (OPS2.includes(two) ? two : OPS1.includes(ch) ? ch : null);
      if (!op) throw new ScriptError(`unexpected character "${ch}"`, lineNo, col);
      if (op === '(' || op === '[') { depth++; open.push({ ch: op, line: lineNo, col }); }
      if (op === ')' || op === ']') {
        const o = open.pop();
        if (!o) throw new ScriptError(`unmatched "${op}"`, lineNo, col);
        if ((o.ch === '(') !== (op === ')')) throw new ScriptError(`"${op}" does not match "${o.ch}" opened at ${o.line}:${o.col}`, lineNo, col);
        depth--;
      }
      tokens.push({ type: 'op', value: op, line: lineNo, col });
      i += op.length;
    }
    if (depth === 0) tokens.push({ type: 'nl', value: '\n', line: lineNo, col: text.length + 1 });
  }
  const last = lines.length;
  if (depth > 0) { const o = open[open.length - 1]; throw new ScriptError(`"${o.ch}" is never closed`, o.line, o.col); }
  while (indents.length > 1) { indents.pop(); tokens.push({ type: 'dedent', value: 0, line: last, col: 1 }); }
  tokens.push({ type: 'eof', value: null, line: last + 1, col: 1 });
  return { tokens, meta };
}
