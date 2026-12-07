// MWS Script - recursive-descent parser. Produces a plain-object AST; every node carries line/col.
//
// Grammar (informal):
//   program   := { statement NEWLINE }
//   statement := 'fn' ID '(' [ID {',' ID}] ')' '=>' (expr | NEWLINE INDENT block DEDENT)
//              | ID ('=' | ':=') expr
//              | expr
//   expr      := ifexpr | ternary
//   ifexpr    := 'if' expr NEWLINE INDENT block DEDENT [ 'else' (ifexpr | NEWLINE INDENT block DEDENT) ]
//   ternary   := or [ '?' expr ':' expr ]
//   or        := and { ('or' | '||') and }       and := not { ('and' | '&&') not }
//   not       := ('not' | '!') not | cmp         cmp := add { ('=='|'!='|'<'|'>'|'<='|'>=') add }
//   add       := mul { ('+'|'-') mul }           mul := unary { ('*'|'/'|'%') unary }
//   unary     := ('-'|'+') unary | postfix
//   postfix   := primary { '[' expr ']' | '(' args ')' | '.' ID }
//   primary   := NUMBER | STRING | 'true' | 'false' | 'na' | ID | '(' expr ')' | ifexpr
//   args      := [arg {',' arg}]   arg := [ID '='] expr

import { tokenize, ScriptError } from './lexer.js';

export function parse(src) {
  const { tokens, meta } = tokenize(src);
  let p = 0;
  const peek = (k = 0) => tokens[Math.min(p + k, tokens.length - 1)];
  const next = () => tokens[p++];
  const is = (type, value) => { const t = peek(); return t.type === type && (value === undefined || t.value === value); };
  const isOp = (v) => is('op', v);
  const isKw = (v) => is('kw', v);
  const fail = (msg, t = peek()) => { throw new ScriptError(msg, t.line, t.col); };
  const describe = (t) => (t.type === 'eof' ? 'end of script' : t.type === 'nl' ? 'end of line' : t.type === 'indent' ? 'indentation' : t.type === 'dedent' ? 'end of block' : `"${t.value}"`);
  const expectOp = (v) => { if (!isOp(v)) fail(`expected "${v}" but found ${describe(peek())}`); return next(); };
  const at = (t, o) => Object.assign(o, { line: t.line, col: t.col });

  function skipNl() { while (is('nl')) next(); }

  function program() {
    const body = [];
    skipNl();
    while (!is('eof')) {
      if (is('indent')) fail('unexpected indentation');
      body.push(statement());
      endStatement();
      skipNl();
    }
    return { type: 'Program', body, meta };
  }

  function endStatement() {
    if (is('nl')) { next(); return; }
    if (is('eof') || is('dedent') || (p > 0 && tokens[p - 1].type === 'dedent')) return;
    fail(`expected end of line but found ${describe(peek())}`);
  }

  function block() {
    const t = peek();
    if (!is('nl')) fail('expected a new line and an indented block');
    next(); skipNl();
    if (!is('indent')) fail('expected an indented block');
    next();
    const body = [];
    while (!is('dedent') && !is('eof')) {
      body.push(statement());
      endStatement();
      skipNl();
    }
    if (is('dedent')) next();
    if (!body.length) fail('empty block', t);
    return at(t, { type: 'Block', body });
  }

  function statement() {
    const t = peek();
    if (isKw('var')) fail('"var" (persistent variables) is not supported: MWS Script is evaluated a whole series at a time');
    if (isKw('fn')) {
      next();
      const nameT = next();
      if (nameT.type !== 'id') fail('expected a function name after "fn"', nameT);
      expectOp('(');
      const params = [];
      if (!isOp(')')) {
        for (;;) {
          const pt = next();
          if (pt.type !== 'id') fail('expected a parameter name', pt);
          if (params.includes(pt.value)) fail(`duplicate parameter "${pt.value}"`, pt);
          params.push(pt.value);
          if (isOp(',')) { next(); continue; }
          break;
        }
      }
      expectOp(')');
      expectOp('=>');
      const body = is('nl') ? block() : expr();
      return at(t, { type: 'FnDef', name: nameT.value, params, body });
    }
    if (t.type === 'id' && tokens[p + 1] && tokens[p + 1].type === 'op' && (tokens[p + 1].value === '=' || tokens[p + 1].value === ':=')) {
      next(); const op = next().value;
      return at(t, { type: 'Assign', name: t.value, op, value: expr() });
    }
    return at(t, { type: 'ExprStmt', expr: expr() });
  }

  function expr() {
    if (isKw('if')) return ifExpr();
    return ternary();
  }

  function ifExpr() {
    const t = next(); // 'if'
    const test = ternary();
    const cons = block();
    let alt = null;
    if (isKw('else')) {
      next();
      alt = isKw('if') ? ifExpr() : block();
    }
    return at(t, { type: 'If', test, cons, alt });
  }

  function ternary() {
    const test = or();
    if (isOp('?')) {
      const t = next();
      const cons = expr();
      expectOp(':');
      const alt = expr();
      return at(t, { type: 'Ternary', test, cons, alt });
    }
    return test;
  }

  function binLevel(sub, ops) {
    return () => {
      let left = sub();
      for (;;) {
        const t = peek();
        const v = (t.type === 'op' || t.type === 'kw') ? t.value : null;
        if (v === null || !ops.includes(v)) return left;
        next();
        const op = v === '&&' ? 'and' : v === '||' ? 'or' : v;
        left = at(t, { type: 'Binary', op, left, right: sub() });
      }
    };
  }

  function notExpr() {
    if (isKw('not') || isOp('!')) { const t = next(); return at(t, { type: 'Unary', op: 'not', arg: notExpr() }); }
    return cmp();
  }

  function unary() {
    if (isOp('-') || isOp('+')) { const t = next(); return at(t, { type: 'Unary', op: t.value, arg: unary() }); }
    return postfix();
  }

  function postfix() {
    let e = primary();
    for (;;) {
      const t = peek();
      if (isOp('[')) {
        next();
        const index = expr();
        expectOp(']');
        e = at(t, { type: 'Index', object: e, index });
      } else if (isOp('(')) {
        next();
        const args = [];
        if (!isOp(')')) {
          for (;;) {
            const at0 = peek();
            if (at0.type === 'id' && tokens[p + 1]?.type === 'op' && tokens[p + 1].value === '=') {
              next(); next();
              args.push({ name: at0.value, value: expr(), line: at0.line, col: at0.col });
            } else args.push({ name: null, value: expr(), line: at0.line, col: at0.col });
            if (isOp(',')) { next(); continue; }
            break;
          }
        }
        expectOp(')');
        e = at(t, { type: 'Call', callee: e, args });
      } else if (isOp('.')) {
        next();
        const nt = next();
        if (nt.type !== 'id' && nt.type !== 'kw') fail('expected a name after "."', nt);
        e = at(t, { type: 'Member', object: e, prop: nt.value });
      } else return e;
    }
  }

  function primary() {
    const t = peek();
    if (t.type === 'num') { next(); return at(t, { type: 'Num', value: t.value }); }
    if (t.type === 'str') { next(); return at(t, { type: 'Str', value: t.value }); }
    if (t.type === 'kw') {
      if (t.value === 'true' || t.value === 'false') { next(); return at(t, { type: 'Bool', value: t.value === 'true' }); }
      if (t.value === 'na') { next(); return at(t, { type: 'Ident', name: 'na' }); }
      if (t.value === 'if') return ifExpr();
      fail(`unexpected keyword "${t.value}"`);
    }
    if (t.type === 'id') { next(); return at(t, { type: 'Ident', name: t.value }); }
    if (isOp('(')) { next(); const e = expr(); expectOp(')'); return e; }
    fail(`unexpected ${describe(t)}`);
  }

  const mul = binLevel(unary, ['*', '/', '%']);
  const add = binLevel(mul, ['+', '-']);
  const cmp = binLevel(add, ['==', '!=', '<', '>', '<=', '>=']);
  const and = binLevel(notExpr, ['and', '&&']);
  const or = binLevel(and, ['or', '||']);

  return program();
}
