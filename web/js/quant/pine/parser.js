// Pine Script subset - recursive-descent parser. Produces a plain-object AST; every node carries line/col.
import { tokenize, PineError } from './lexer.js';

const TYPE_WORDS = new Set(['int', 'float', 'bool', 'string', 'color', 'line', 'label', 'box', 'table', 'linefill', 'polyline', 'chart.point', 'array', 'matrix', 'map']);
const QUALIFIERS = new Set(['const', 'simple', 'series', 'input']);
const ASSIGN_OPS = new Set([':=', '+=', '-=', '*=', '/=', '%=']);

export function parse(src) {
  const { tokens, meta } = tokenize(src);
  let p = 0;
  const peek = (k = 0) => tokens[Math.min(p + k, tokens.length - 1)];
  const next = () => tokens[p++];
  const err = (msg, t = peek()) => { throw new PineError(msg, t.line, t.col); };
  const isOp = (v, t = peek()) => t.type === 'op' && t.value === v;
  const isKw = (v, t = peek()) => t.type === 'kw' && t.value === v;
  const isId = (v, t = peek()) => t.type === 'id' && t.value === v;
  const expectOp = (v) => { if (!isOp(v)) err(`expected '${v}' but found ${desc(peek())}`); return next(); };
  const expectId = () => { const t = peek(); if (t.type !== 'id') err(`expected a name but found ${desc(t)}`); return next(); };
  const node = (t, type, props) => ({ type, line: t.line, col: t.col, ...props });
  const userTypes = new Set();

  function desc(t) {
    if (t.type === 'eof') return 'end of script';
    if (t.type === 'nl') return 'end of line';
    if (t.type === 'indent') return 'an indented block';
    if (t.type === 'dedent') return 'end of block';
    return `'${t.value}'`;
  }
  function skipNl() { while (peek().type === 'nl') next(); }

  // ---------------------------------------------------------------- types
  // Returns {name, args?} or null without consuming when the tokens at p do not form a type followed by a name.
  function tryType() {
    const save = p;
    while (peek().type === 'id' && QUALIFIERS.has(peek().value) && (peek(1).type === 'id')) next();
    const t = peek();
    if (t.type !== 'id') { p = save; return null; }
    let name = t.value;
    if (!(TYPE_WORDS.has(name) || userTypes.has(name) || /^[A-Z]/.test(name))) { p = save; return null; }
    next();
    if (isOp('.') && peek(1).type === 'id') { // chart.point or Lib.Type
      next(); name += '.' + next().value;
    }
    let args = null;
    if (isOp('<')) {
      const s2 = p;
      next();
      args = [];
      let ok = true;
      for (;;) {
        const a = tryType();
        if (!a) { ok = false; break; }
        args.push(a);
        if (isOp(',')) { next(); continue; }
        if (isOp('>')) { next(); break; }
        ok = false; break;
      }
      if (!ok) { p = s2; p = save; return null; }
    }
    if (isOp('[') && isOp(']', peek(1))) { next(); next(); args = [{ name }]; name = 'array'; }
    return { name, args };
  }

  // ---------------------------------------------------------------- program / statements
  function program() {
    const body = [];
    skipNl();
    while (peek().type !== 'eof') {
      if (peek().type === 'indent') err('unexpected indentation');
      body.push(statement(true));
      skipNl();
    }
    return { type: 'Program', body, meta };
  }

  function block() {
    // after a header line: NEWLINE INDENT stmts DEDENT
    if (peek().type !== 'nl') err(`expected end of line but found ${desc(peek())}`);
    next();
    if (peek().type !== 'indent') err('expected an indented block (4 spaces or a tab)');
    const t = next();
    const body = [];
    while (peek().type !== 'dedent' && peek().type !== 'eof') {
      body.push(statement(false));
      skipNl();
    }
    if (peek().type === 'dedent') next();
    return node(t, 'Block', { body });
  }

  function endStmt() {
    const t = peek();
    if (t.type === 'nl') { next(); return; }
    if (t.type === 'dedent' || t.type === 'eof') return;
    err(`unexpected ${desc(t)}`);
  }

  function statement(top) {
    const t = peek();
    if (isKw('import')) err('import of libraries is not supported in MWS Charts (paste the library functions into the script instead)');
    if (isKw('export')) { next(); return statement(top); }
    if (t.type === 'id' && t.value === 'type' && peek(1).type === 'id' && peek(2).type === 'nl') return typeDef();
    if (t.type === 'id' && t.value === 'enum' && peek(1).type === 'id' && peek(2).type === 'nl') return enumDef();
    if (t.type === 'id' && t.value === 'method' && peek(1).type === 'id' && isOp('(', peek(2))) { next(); return funcDef(true); }
    if (t.type === 'id' && isOp('(', peek(1)) && isFuncDef()) return funcDef(false);
    if (isKw('if')) { const s = ifExpr(); endStmtAfterBlock(); return s; }
    if (isKw('for')) { const s = forExpr(); endStmtAfterBlock(); return s; }
    if (isKw('while')) { const s = whileExpr(); endStmtAfterBlock(); return s; }
    if (isKw('switch')) { const s = switchExpr(); endStmtAfterBlock(); return s; }
    if (isKw('break')) { next(); endStmt(); return node(t, 'Break'); }
    if (isKw('continue')) { next(); endStmt(); return node(t, 'Continue'); }
    // tuple declaration [a, b] = expr
    if (isOp('[') && isTupleDecl()) {
      next();
      const names = [];
      for (;;) { names.push(expectId().value); if (isOp(',')) { next(); continue; } break; }
      expectOp(']');
      const eq = peek();
      if (!isOp('=') && !isOp(':=')) err("expected '=' after the tuple");
      next();
      const init = rhs();
      endStmtIfNeeded(init);
      return node(t, 'TupleDecl', { names, init, reassign: eq.value === ':=' });
    }
    // declarations: [var|varip] [type] name = expr
    let mode = '';
    if (isKw('var') || isKw('varip')) { mode = next().value; }
    const save = p;
    const typ = tryType();
    if (typ && peek().type === 'id' && isOp('=', peek(1))) {
      const nm = next(); next();
      const init = rhs();
      endStmtIfNeeded(init);
      return node(nm, 'VarDecl', { mode, typ, name: nm.value, init });
    }
    p = save;
    if (peek().type === 'id' && isOp('=', peek(1))) {
      const nm = next(); next();
      const init = rhs();
      endStmtIfNeeded(init);
      return node(nm, 'VarDecl', { mode, typ: null, name: nm.value, init });
    }
    if (mode) err(`expected a variable declaration after '${mode}'`);
    // expression or reassignment
    const e = expr();
    if (peek().type === 'op' && ASSIGN_OPS.has(peek().value)) {
      const op = next();
      if (e.type !== 'Ident' && e.type !== 'Member') throw new PineError(`cannot assign to this expression`, e.line, e.col);
      const value = rhs();
      endStmtIfNeeded(value);
      return node(op, 'Assign', { target: e, op: op.value, value });
    }
    if (isOp('=')) err("'=' declares a new variable; use ':=' to change an existing one");
    endStmt();
    return node(t, 'ExprStmt', { expr: e });
  }
  function endStmtAfterBlock() { /* blocks consume their own DEDENT; nothing to do */ }
  function endStmtIfNeeded(e) { if (e && (e.type === 'If' || e.type === 'Switch' || e.type === 'For' || e.type === 'ForIn' || e.type === 'While') && e.blockForm) return; endStmt(); }

  // right-hand side of = / := : an expression or an if/switch/for/while block expression
  function rhs() {
    if (isKw('if')) return ifExpr();
    if (isKw('switch')) return switchExpr();
    if (isKw('for')) return forExpr();
    if (isKw('while')) return whileExpr();
    return expr();
  }

  function isTupleDecl() {
    let k = 1, d = 0;
    for (;;) {
      const t = peek(k);
      if (t.type === 'eof' || t.type === 'nl') return false;
      if (t.type === 'op' && (t.value === '[' || t.value === '(')) d++;
      if (t.type === 'op' && (t.value === ']' || t.value === ')')) { if (d === 0) return isOp('=', peek(k + 1)) || isOp(':=', peek(k + 1)); d--; }
      k++;
    }
  }
  function isFuncDef() {
    // name ( ... ) =>
    let k = 2, d = 1;
    for (;;) {
      const t = peek(k);
      if (t.type === 'eof') return false;
      if (t.type === 'op' && (t.value === '(' || t.value === '[')) d++;
      if (t.type === 'op' && (t.value === ')' || t.value === ']')) { d--; if (d === 0) return isOp('=>', peek(k + 1)); }
      k++;
    }
  }

  function funcDef(isMethod) {
    const nm = expectId();
    expectOp('(');
    const params = [];
    while (!isOp(')')) {
      let typ = null;
      const save = p;
      const ty = tryType();
      if (ty && peek().type === 'id') typ = ty; else p = save;
      const pn = expectId();
      let def = null;
      if (isOp('=')) { next(); def = expr(); }
      params.push({ name: pn.value, typ, def, line: pn.line, col: pn.col });
      if (isOp(',')) next(); else if (!isOp(')')) err(`expected ',' or ')' in the parameter list`);
    }
    next();
    expectOp('=>');
    let body;
    if (peek().type === 'nl') body = block();
    else { const e = rhs(); body = e; endStmtIfNeeded(e); }
    return node(nm, 'FuncDef', { name: nm.value, params, body, method: isMethod });
  }

  function typeDef() {
    const t = next(); const nm = next();
    userTypes.add(nm.value);
    const fields = [];
    next(); // nl
    if (peek().type !== 'indent') err('expected the indented field list of the type');
    next();
    while (peek().type !== 'dedent' && peek().type !== 'eof') {
      const ty = tryType();
      if (!ty) err('expected a field type (int, float, string, ...)');
      const fn = expectId();
      let def = null;
      if (isOp('=')) { next(); def = expr(); }
      fields.push({ name: fn.value, typ: ty, def });
      endStmt();
    }
    if (peek().type === 'dedent') next();
    return node(t, 'TypeDef', { name: nm.value, fields });
  }

  function enumDef() {
    const t = next(); const nm = next();
    userTypes.add(nm.value);
    const members = [];
    next();
    if (peek().type !== 'indent') err('expected the indented member list of the enum');
    next();
    while (peek().type !== 'dedent' && peek().type !== 'eof') {
      const fn = expectId();
      let title = fn.value;
      if (isOp('=')) { next(); const s = next(); if (s.type !== 'str') err('enum titles must be strings', s); title = s.value; }
      members.push({ name: fn.value, title });
      endStmt();
    }
    if (peek().type === 'dedent') next();
    return node(t, 'EnumDef', { name: nm.value, members });
  }

  // ---------------------------------------------------------------- block expressions
  function ifExpr() {
    const t = next(); // if
    const cond = expr();
    const then = block();
    let els = null;
    if (isKw('else')) {
      next();
      if (isKw('if')) els = ifExpr();
      else els = block();
    }
    return node(t, 'If', { cond, then, else: els, blockForm: true });
  }
  function forExpr() {
    const t = next();
    if (isOp('[')) {
      next(); const a = expectId().value; expectOp(','); const b = expectId().value; expectOp(']');
      if (!isId('in')) err("expected 'in'");
      next();
      const iter = expr();
      return node(t, 'ForIn', { idx: a, item: b, iter, body: block(), blockForm: true });
    }
    const v = expectId();
    if (isId('in')) { next(); const iter = expr(); return node(t, 'ForIn', { idx: null, item: v.value, iter, body: block(), blockForm: true }); }
    expectOp('=');
    const from = expr();
    if (!isId('to')) err("expected 'to' in the for loop");
    next();
    const to = expr();
    let by = null;
    if (isId('by')) { next(); by = expr(); }
    return node(t, 'For', { var: v.value, from, to, by, body: block(), blockForm: true });
  }
  function whileExpr() {
    const t = next();
    const cond = expr();
    return node(t, 'While', { cond, body: block(), blockForm: true });
  }
  function switchExpr() {
    const t = next();
    let subject = null;
    if (peek().type !== 'nl') subject = expr();
    next(); // nl
    if (peek().type !== 'indent') err('expected the indented cases of the switch');
    next();
    const arms = [];
    while (peek().type !== 'dedent' && peek().type !== 'eof') {
      const at = peek();
      let cond = null;
      if (!isOp('=>')) cond = expr();
      expectOp('=>');
      let body;
      if (peek().type === 'nl') body = block();
      else { body = rhs(); endStmtIfNeeded(body); }
      arms.push({ cond, body, line: at.line, col: at.col });
      skipNl();
    }
    if (peek().type === 'dedent') next();
    return node(t, 'Switch', { subject, arms, blockForm: true });
  }

  // ---------------------------------------------------------------- expressions
  function expr() { return ternary(); }
  function ternary() {
    const c = orExpr();
    if (isOp('?')) {
      const t = next();
      const a = ternary();
      expectOp(':');
      const b = ternary();
      return node(t, 'Ternary', { cond: c, a, b });
    }
    return c;
  }
  function orExpr() {
    let l = andExpr();
    while (isKw('or')) { const t = next(); l = node(t, 'Logical', { op: 'or', l, r: andExpr() }); }
    return l;
  }
  function andExpr() {
    let l = eqExpr();
    while (isKw('and')) { const t = next(); l = node(t, 'Logical', { op: 'and', l, r: eqExpr() }); }
    return l;
  }
  function eqExpr() {
    let l = relExpr();
    while (isOp('==') || isOp('!=')) { const t = next(); l = node(t, 'Binary', { op: t.value, l, r: relExpr() }); }
    return l;
  }
  function relExpr() {
    let l = addExpr();
    while (isOp('<') || isOp('>') || isOp('<=') || isOp('>=')) { const t = next(); l = node(t, 'Binary', { op: t.value, l, r: addExpr() }); }
    return l;
  }
  function addExpr() {
    let l = mulExpr();
    while (isOp('+') || isOp('-')) { const t = next(); l = node(t, 'Binary', { op: t.value, l, r: mulExpr() }); }
    return l;
  }
  function mulExpr() {
    let l = unary();
    while (isOp('*') || isOp('/') || isOp('%')) { const t = next(); l = node(t, 'Binary', { op: t.value, l, r: unary() }); }
    return l;
  }
  function unary() {
    if (isOp('-') || isOp('+')) { const t = next(); return node(t, 'Unary', { op: t.value, arg: unary() }); }
    if (isKw('not')) { const t = next(); return node(t, 'Unary', { op: 'not', arg: unary() }); }
    return postfix(primary());
  }
  function genericArgs() {
    // at '<': try to read <Type, Type> followed by '('
    const save = p;
    next();
    const args = [];
    for (;;) {
      const ty = tryType();
      if (!ty) { p = save; return null; }
      args.push(ty);
      if (isOp(',')) { next(); continue; }
      if (isOp('>')) { next(); break; }
      p = save; return null;
    }
    if (!isOp('(')) { p = save; return null; }
    return args;
  }
  function postfix(e) {
    for (;;) {
      if (isOp('.')) {
        const t = next();
        const nm = peek();
        if (nm.type !== 'id' && nm.type !== 'kw') err('expected a name after "."');
        next();
        e = node(t, 'Member', { obj: e, prop: nm.value });
        continue;
      }
      if (isOp('<') && (e.type === 'Member' || e.type === 'Ident')) {
        const g = genericArgs();
        if (g) { e = call(e, g); continue; }
        return e;
      }
      if (isOp('(')) { e = call(e, null); continue; }
      if (isOp('[')) {
        const t = next();
        const idx = expr();
        expectOp(']');
        e = node(t, 'History', { obj: e, idx });
        continue;
      }
      return e;
    }
  }
  function call(callee, generic) {
    const t = expectOp('(');
    const args = [], named = [];
    while (!isOp(')')) {
      if ((peek().type === 'id' || peek().type === 'kw') && isOp('=', peek(1))) {
        const nm = next(); next();
        named.push({ name: nm.value, value: expr(), line: nm.line, col: nm.col });
      } else {
        if (named.length) err('positional arguments cannot follow named arguments');
        args.push(expr());
      }
      if (isOp(',')) next(); else if (!isOp(')')) err(`expected ',' or ')' in the argument list but found ${desc(peek())}`);
    }
    next();
    return { type: 'Call', line: callee.line, col: callee.col, callee, args, named, generic, pline: t.line, pcol: t.col };
  }
  function primary() {
    const t = peek();
    if (t.type === 'num') { next(); return node(t, 'Num', { value: t.value, int: t.int }); }
    if (t.type === 'str') { next(); return node(t, 'Str', { value: t.value }); }
    if (t.type === 'color') { next(); return node(t, 'Color', { value: t.value }); }
    if (isKw('true') || isKw('false')) { next(); return node(t, 'Bool', { value: t.value === 'true' }); }
    if (t.type === 'id') { next(); return node(t, 'Ident', { name: t.value }); }
    if (isOp('(')) { next(); const e = expr(); expectOp(')'); return e; }
    if (isOp('[')) {
      next();
      const items = [];
      while (!isOp(']')) { items.push(expr()); if (isOp(',')) next(); else if (!isOp(']')) err("expected ',' or ']'"); }
      next();
      return node(t, 'TupleLit', { items });
    }
    if (isKw('if')) return ifExpr();
    if (isKw('switch')) return switchExpr();
    err(`unexpected ${desc(t)}`);
  }

  return program();
}
