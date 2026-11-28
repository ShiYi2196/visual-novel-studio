import type { BlueprintGraph, BlueprintPin, VariableValue } from './model';

export type ScriptType = 'number' | 'string' | 'boolean' | 'component' | 'void';
export type ScriptExpression = { line: number; column: number; type: ScriptType } & (
  { kind: 'literal'; value: VariableValue } | { kind: 'name'; name: string } |
  { kind: 'unary'; operator: string; operand: ScriptExpression } |
  { kind: 'binary'; operator: string; left: ScriptExpression; right: ScriptExpression } |
  { kind: 'conditional'; condition: ScriptExpression; yes: ScriptExpression; no: ScriptExpression } |
  { kind: 'call'; name: string; args: ScriptExpression[] }
);
export type ScriptStatement = { line: number; column: number } & (
  { kind: 'const'; name: string; expression: ScriptExpression } |
  { kind: 'return'; expression?: ScriptExpression } |
  { kind: 'if'; condition: ScriptExpression; yes: ScriptStatement[]; no: ScriptStatement[] } |
  { kind: 'expression'; expression: ScriptExpression }
);
export interface ScriptProgram { name: string; inputs: { id: string; type: Exclude<ScriptType, 'void'> }[]; output: ScriptType; body: ScriptStatement[]; operations: number }
export interface ScriptWrite { componentId: string; property: 'text' | 'numberValue'; value: VariableValue }
export interface ScriptHost { get?: (componentId: string, property: 'text' | 'numberValue') => VariableValue | undefined; step?: () => boolean; instance?: string }
interface Token { text: string; line: number; column: number; value?: VariableValue; kind: 'name' | 'literal' | 'symbol' | 'end' }
const scalarTypes = new Set(['number', 'string', 'boolean', 'component']);
const forbidden = new Set(['__proto__', 'prototype', 'constructor', 'globalThis', 'window', 'document', 'eval', 'Function', 'require', 'import', 'process', 'this', 'await', 'yield', 'while', 'for', 'do', 'new', 'function', 'export', 'const', 'let', 'var', 'if', 'else', 'return']);
const precedence: Record<string, number> = { '||': 1, '&&': 2, '===': 3, '!==': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
const numericFunctions: Record<string, number> = { round: 1, abs: 1, floor: 1, ceil: 1, min: 2, max: 2, clamp: 3 };
const defaultValue = (type: ScriptType): VariableValue => type === 'number' ? 0 : type === 'boolean' ? false : '';
export const defaultBehaviorScript = 'function format_volume(value: number): string {\n  if (value === 0) {\n    return "静音";\n  }\n  return String(round(clamp(value, 0, 1) * 100)) + "%";\n}';
export const defaultUiBehaviorScript = 'function show_volume(value: number, target: component): void {\n  const text = value === 0 ? "静音" : String(round(clamp(value, 0, 1) * 100)) + "%";\n  setText(target, text);\n}';

export class BehaviorScriptError extends Error {
  constructor(message: string, readonly line: number, readonly column: number, readonly functionName?: string, readonly instance?: string) {
    super(`${functionName ? '函数“' + functionName + '” ' : ''}第 ${line} 行，第 ${column} 列${instance ? '（实例 ' + instance + '）' : ''}：${message}`);
    this.name = 'BehaviorScriptError';
  }
}

function tokenize(source: string): Token[] {
  if (source.length > 32768) throw new BehaviorScriptError('源码不能超过 32768 个字符。', 1, 1);
  const tokens: Token[] = [];
  let offset = 0, line = 1, column = 1;
  const advance = (text: string) => { for (const char of text) { if (char === '\n') { line++; column = 1; } else column++; } offset += text.length; };
  while (offset < source.length) {
    const rest = source.slice(offset), position = { line, column };
    const whitespace = /^\s+/.exec(rest)?.[0];
    if (whitespace) { advance(whitespace); continue; }
    if (rest.startsWith('//')) { advance(rest.split('\n')[0]); continue; }
    if (rest.startsWith('/*')) { const end = rest.indexOf('*/', 2); if (end < 0) throw new BehaviorScriptError('注释没有结束。', line, column); advance(rest.slice(0, end + 2)); continue; }
    if (rest[0] === '"' || rest[0] === "'") {
      const quote = rest[0]; let consumed = 1, text = '', closed = false;
      while (consumed < rest.length) {
        const char = rest[consumed++];
        if (char === quote) { closed = true; break; }
        if (char === '\n' || char === '\r') throw new BehaviorScriptError('字符串请使用 \\n 表示换行。', line, column);
        if (char !== '\\') { text += char; continue; }
        const escaped = rest[consumed++], replacements: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"', "'": "'" };
        if (escaped === 'u' && /^[\da-f]{4}$/i.test(rest.slice(consumed, consumed + 4))) { text += String.fromCharCode(parseInt(rest.slice(consumed, consumed + 4), 16)); consumed += 4; }
        else if (Object.hasOwn(replacements, escaped)) text += replacements[escaped];
        else throw new BehaviorScriptError('字符串包含不支持的转义。', line, column);
      }
      if (!closed) throw new BehaviorScriptError('字符串没有结束。', line, column);
      tokens.push({ ...position, kind: 'literal', text: rest.slice(0, consumed), value: text }); advance(rest.slice(0, consumed));
    } else {
      const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest)?.[0];
      const name = /^[A-Za-z_][A-Za-z_0-9]*/.exec(rest)?.[0];
      const symbol = /^(?:===|!==|<=|>=|&&|\|\||[{}():;,?+*/%<>!\-=.])/.exec(rest)?.[0];
      if (number) { const value = Number(number); if (!Number.isFinite(value)) throw new BehaviorScriptError('数值必须有限。', line, column); tokens.push({ ...position, kind: 'literal', text: number, value }); advance(number); }
      else if (name) { tokens.push({ ...position, kind: name === 'true' || name === 'false' ? 'literal' : 'name', text: name, ...(name === 'true' || name === 'false' ? { value: name === 'true' } : {}) }); advance(name); }
      else if (symbol) { tokens.push({ ...position, kind: 'symbol', text: symbol }); advance(symbol); }
      else throw new BehaviorScriptError('不支持这个字符；行为只接受声明的函数、条件和引擎操作。', line, column);
    }
    if (tokens.length > 4096) throw new BehaviorScriptError('源码超过 4096 个语法单元。', line, column);
  }
  tokens.push({ kind: 'end', text: '', line, column }); return tokens;
}

export function compileBehaviorScript(source: string): ScriptProgram {
  const tokens = tokenize(source); let cursor = 0, operations = 0, depth = 0, functionName = '';
  const scope: Map<string, ScriptType>[] = [new Map()];
  const peek = () => tokens[cursor];
  const error = (message: string, token = peek()): never => { throw new BehaviorScriptError(message, token.line, token.column, functionName || undefined); };
  const take = (text?: string): Token => { const token = peek(); if (text !== undefined && token.text !== text) error('此处需要“' + text + '”。'); if (token.kind === 'end') error('函数尚未写完整。'); cursor++; return token; };
  const accept = (text: string) => { if (peek().text !== text) return false; cursor++; return true; };
  const identifier = () => { const token = take(); if (token.kind !== 'name' || forbidden.has(token.text)) error('此名称不能用作函数或参数。', token); return token; };
  const type = (allowVoid = false): ScriptType => { const token = take(); if (!scalarTypes.has(token.text) && !(allowVoid && token.text === 'void')) error('类型只能是 number、string、boolean、component' + (allowVoid ? ' 或 void' : '') + '。', token); return token.text as ScriptType; };
  const lookup = (name: string) => { for (const block of [...scope].reverse()) { const result = block.get(name); if (result) return result; } };
  const count = () => { if (++operations > 1024) error('函数超过 1024 个操作。'); };
  const sameType = (actual: ScriptType, expected: ScriptType, token: Token) => { if (actual !== expected) error('此处需要 ' + expected + '，实际是 ' + actual + '。', token); };
  const expression = (minimum = 0): ScriptExpression => {
    count(); if (++depth > 32) error('表达式嵌套不能超过 32 层。');
    const token = take(); let result: ScriptExpression;
    if (token.kind === 'literal') result = { ...token, kind: 'literal', value: token.value!, type: typeof token.value as ScriptType };
    else if (token.text === '(') { result = expression(); take(')'); }
    else if (['!', '-', '+'].includes(token.text)) { const operand = expression(7); sameType(operand.type, token.text === '!' ? 'boolean' : 'number', token); result = { ...token, kind: 'unary', type: operand.type, operator: token.text, operand }; }
    else if (token.kind === 'name' && !forbidden.has(token.text)) {
      let name = token.text;
      if (name === 'Math' && accept('.')) name = identifier().text;
      if (accept('(')) {
        const args: ScriptExpression[] = [];
        if (!accept(')')) { do { args.push(expression()); } while (accept(',')); take(')'); }
        let returned: ScriptType;
        if (Object.hasOwn(numericFunctions, name)) {
          if (args.length !== numericFunctions[name]) error(name + ' 的参数数量不正确。', token);
          for (const arg of args) sameType(arg.type, 'number', token); returned = 'number';
        } else if (name === 'String') {
          if (args.length !== 1 || !['number', 'string', 'boolean'].includes(args[0].type)) error('String 接受一个数值、文字或开关。', token); returned = 'string';
        } else if (['getText', 'getNumber', 'setText', 'setNumber'].includes(name)) {
          const write = name.startsWith('set'), valueType = name.endsWith('Text') ? 'string' : 'number';
          if (args.length !== (write ? 2 : 1)) error(name + ' 的参数数量不正确。', token);
          sameType(args[0].type, 'component', token); if (write) sameType(args[1].type, valueType, token); returned = write ? 'void' : valueType;
        } else error('不支持调用“' + name + '”；不允许递归、任意函数或宿主访问。', token);
        result = { ...token, kind: 'call', name, args, type: returned! };
      } else {
        const found = lookup(name); if (!found) error('未声明的参数或局部值“' + name + '”。', token);
        result = { ...token, kind: 'name', name, type: found! };
      }
    } else error('这里需要值、参数或受支持的函数调用。', token);
    while (Object.hasOwn(precedence, peek().text) && precedence[peek().text] >= minimum) {
      const operator = take(), right = expression(precedence[operator.text] + 1); let resultType: ScriptType;
      if (['&&', '||'].includes(operator.text)) { sameType(result!.type, 'boolean', operator); sameType(right.type, 'boolean', operator); resultType = 'boolean'; }
      else if (['===', '!=='].includes(operator.text)) { sameType(right.type, result!.type, operator); if (result!.type === 'void') error('无返回值的操作不能用于比较。', operator); resultType = 'boolean'; }
      else if (['<', '<=', '>', '>='].includes(operator.text)) { sameType(result!.type, 'number', operator); sameType(right.type, 'number', operator); resultType = 'boolean'; }
      else if (operator.text === '+' && (result!.type === 'string' || right.type === 'string')) { if (![result!.type, right.type].every(value => ['number', 'string', 'boolean'].includes(value))) error('文字不能与组件或无返回值操作拼接。', operator); resultType = 'string'; }
      else { sameType(result!.type, 'number', operator); sameType(right.type, 'number', operator); resultType = 'number'; }
      result = { ...operator, kind: 'binary', operator: operator.text, left: result!, right, type: resultType };
    }
    if (minimum === 0 && accept('?')) { sameType(result!.type, 'boolean', token); const yes = expression(); take(':'); const no = expression(); sameType(no.type, yes.type, token); result = { ...token, kind: 'conditional', condition: result!, yes, no, type: yes.type }; }
    depth--; return result!;
  };
  accept('export'); take('function'); functionName = identifier().text; take('(');
  const inputs: ScriptProgram['inputs'] = [];
  if (!accept(')')) {
    do {
      const name = identifier(); if (!/^[a-z][a-z0-9_]{0,63}$/.test(name.text)) error('输入名称使用小写字母开头的小写字母、数字和下划线，最多 64 位。', name);
      if (scope[0].has(name.text)) error('输入名称重复。', name);
      take(':'); const inputType = type() as Exclude<ScriptType, 'void'>; scope[0].set(name.text, inputType); inputs.push({ id: name.text, type: inputType });
      if (inputs.length > 64) error('一个函数最多 64 个输入。', name);
    } while (accept(',')); take(')');
  }
  take(':'); const output = type(true);
  if (output !== 'void' && inputs.some(input => input.id === 'result')) error('result 保留给返回结果，请改用其他输入名称。');
  const block = (): ScriptStatement[] => {
    count(); if (scope.length >= 32) error('条件嵌套不能超过 32 层。');
    take('{'); scope.push(new Map()); const statements: ScriptStatement[] = [];
    while (!accept('}')) {
      count(); const token = peek();
      if (accept('const')) {
        const name = identifier(); if (scope.at(-1)!.has(name.text)) error('局部值名称重复。', name);
        const declared = accept(':') ? type() : undefined; take('='); const value = expression();
        if (value.type === 'void') error('无返回值的操作不能保存为局部值。', token);
        if (declared) sameType(value.type, declared, token); take(';'); scope.at(-1)!.set(name.text, value.type);
        statements.push({ ...token, kind: 'const', name: name.text, expression: value });
      } else if (accept('if')) {
        take('('); const condition = expression(); sameType(condition.type, 'boolean', token); take(')'); const yes = block();
        const no = accept('else') ? block() : []; statements.push({ ...token, kind: 'if', condition, yes, no });
      } else if (accept('return')) {
        const returned = peek().text === ';' ? undefined : expression(); take(';'); sameType(returned?.type ?? 'void', output, token);
        statements.push({ ...token, kind: 'return', ...(returned ? { expression: returned } : {}) });
      } else {
        const value = expression(); if (value.kind !== 'call' || value.type !== 'void') error('独立语句只能是声明的引擎写入操作。', token);
        take(';'); statements.push({ ...token, kind: 'expression', expression: value });
      }
    }
    scope.pop(); return statements;
  };
  const body = block(); if (peek().kind !== 'end') error('一份行为只定义一个具名函数。');
  const returns = (statements: ScriptStatement[]): boolean => statements.some(statement => statement.kind === 'return' || statement.kind === 'if' && returns(statement.yes) && returns(statement.no));
  if (output !== 'void' && !returns(body)) error('所有条件分支都必须返回 ' + output + ' 结果。', tokens[0]);
  return { name: functionName, inputs, output, body, operations };
}

export function behaviorScriptPins(program: ScriptProgram): { exposedInputs: BlueprintPin[]; exposedOutputs: BlueprintPin[] } {
  return {
    exposedInputs: program.inputs.map(input => ({ id: input.id, name: input.id, direction: 'input', dataType: input.type, required: input.type === 'component', defaultValue: defaultValue(input.type) })),
    exposedOutputs: program.output === 'void' ? [] : [{ id: 'result', name: '结果', direction: 'output', dataType: program.output, required: false, defaultValue: defaultValue(program.output) }],
  };
}

export function behaviorScriptProblem(graph: BlueprintGraph): string | undefined {
  if (!graph.script) return;
  try {
    if (graph.kind !== 'function' || graph.nodes.length || graph.links.length || graph.timeline || graph.localVariables?.length) return '文本行为必须是单独的函数实现，不能同时保存节点、时间轴或图局部变量。';
    const expected = behaviorScriptPins(compileBehaviorScript(graph.script.source));
    const signature = (pins: BlueprintPin[]) => pins.map(pin => [pin.id, pin.dataType, pin.direction]);
    if (JSON.stringify(signature(expected.exposedInputs)) !== JSON.stringify(signature(graph.exposedInputs)) || JSON.stringify(signature(expected.exposedOutputs)) !== JSON.stringify(signature(graph.exposedOutputs))) return '文本函数声明与公开输入输出不一致，请在文本编辑器检查并应用接口。';
    if (graph.exposedInputs.some(pin => pin.dataType === 'component' && pin.defaultValue)) return '文本行为的组件输入不能保存固定组件编号；请在调用或挂载处选择同页组件。';
  } catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function behaviorScriptUsesPage(program: ScriptProgram): boolean {
  const expressionUsesPage = (expression: ScriptExpression): boolean => expression.kind === 'call' ? ['getText', 'getNumber', 'setText', 'setNumber'].includes(expression.name) || expression.args.some(expressionUsesPage) : expression.kind === 'unary' ? expressionUsesPage(expression.operand) : expression.kind === 'binary' ? expressionUsesPage(expression.left) || expressionUsesPage(expression.right) : expression.kind === 'conditional' ? [expression.condition, expression.yes, expression.no].some(expressionUsesPage) : false;
  const bodyUsesPage = (body: ScriptStatement[]): boolean => body.some(statement => statement.kind === 'if' ? expressionUsesPage(statement.condition) || bodyUsesPage(statement.yes) || bodyUsesPage(statement.no) : !!statement.expression && expressionUsesPage(statement.expression));
  return bodyUsesPage(program.body);
}

export function behaviorScriptWriteBatch(writes: ScriptWrite[]): { componentId: string; assignments: { property: string; value: VariableValue; writeMode: 'override' }[] } | undefined {
  if (!writes.length) return;
  if (new Set(writes.map(write => write.componentId)).size > 1) throw new Error('一次文本行为只能修改一个目标组件；可读取多个组件。请拆分行为或使用蓝图分别设置。');
  const componentId = writes[0].componentId, latest = new Map(writes.map(write => [write.property, write.value]));
  return { componentId, assignments: [...latest].map(([property, value]) => ({ property, value, writeMode: 'override' })) };
}

export function evaluateBehaviorScript(program: ScriptProgram, inputs: Record<string, VariableValue>, host: ScriptHost = {}): { value?: VariableValue; writes: ScriptWrite[]; steps: number } {
  const environment = new Map<string, VariableValue>(), writes: ScriptWrite[] = []; let steps = 0;
  const error = (message: string, location: { line: number; column: number }): never => { throw new BehaviorScriptError(message, location.line, location.column, program.name, host.instance); };
  const step = (location: { line: number; column: number }) => { if (++steps > 4096 || host.step && !host.step()) error('达到同步行为执行预算，已停止；等待和循环请使用蓝图。', location); };
  const valid = (value: unknown, type: ScriptType) => type === 'void' ? value === undefined : type === 'component' ? typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value) : typeof value === type && (type !== 'number' || Number.isFinite(value)) && (type !== 'string' || (value as string).length <= 32768);
  for (const input of program.inputs) { const value = inputs[input.id]; if (!valid(value, input.type)) error('输入“' + input.id + '”需要有效的 ' + input.type + '。', { line: 1, column: 1 }); environment.set(input.id, value); }
  const text = (value: VariableValue): string => typeof value === 'boolean' ? value ? 'true' : 'false' : typeof value === 'number' && Object.is(value, -0) ? '0' : String(value);
  const evaluate = (expression: ScriptExpression, scope: Map<string, VariableValue>): VariableValue | undefined => {
    step(expression); let result: VariableValue | undefined;
    if (expression.kind === 'literal') result = expression.value;
    else if (expression.kind === 'name') result = scope.get(expression.name);
    else if (expression.kind === 'unary') { const value = evaluate(expression.operand, scope)!; result = expression.operator === '!' ? !value : expression.operator === '-' ? -(value as number) : value; }
    else if (expression.kind === 'conditional') result = evaluate(evaluate(expression.condition, scope) ? expression.yes : expression.no, scope);
    else if (expression.kind === 'binary') {
      const left = evaluate(expression.left, scope)!;
      if (expression.operator === '&&') result = left && evaluate(expression.right, scope);
      else if (expression.operator === '||') result = left || evaluate(expression.right, scope);
      else {
        const right = evaluate(expression.right, scope)!;
        if (['/', '%'].includes(expression.operator) && right === 0) error('除数不能为 0。', expression);
        switch (expression.operator) {
          case '+': result = expression.type === 'string' ? text(left) + text(right) : (left as number) + (right as number); break;
          case '-': result = (left as number) - (right as number); break;
          case '*': result = (left as number) * (right as number); break;
          case '/': result = (left as number) / (right as number); break;
          case '%': result = (left as number) % (right as number); break;
          case '===': result = left === right; break;
          case '!==': result = left !== right; break;
          case '<': result = (left as number) < (right as number); break;
          case '<=': result = (left as number) <= (right as number); break;
          case '>': result = (left as number) > (right as number); break;
          case '>=': result = (left as number) >= (right as number); break;
        }
      }
    } else {
      const args = expression.args.map(argument => evaluate(argument, scope)!);
      const numeric = args as number[];
      if (expression.name === 'round') { const lower = Math.floor(numeric[0]); result = numeric[0] - lower >= 0.5 ? lower + 1 : lower; }
      else if (expression.name === 'abs') result = Math.abs(numeric[0]);
      else if (expression.name === 'floor') result = Math.floor(numeric[0]);
      else if (expression.name === 'ceil') result = Math.ceil(numeric[0]);
      else if (expression.name === 'min') result = Math.min(...numeric);
      else if (expression.name === 'max') result = Math.max(...numeric);
      else if (expression.name === 'clamp') { if (numeric[1] > numeric[2]) error('clamp 下限不能超过上限。', expression); result = Math.max(numeric[1], Math.min(numeric[2], numeric[0])); }
      else if (expression.name === 'String') result = text(args[0]);
      else {
        const componentId = String(args[0]), property = expression.name.endsWith('Text') ? 'text' : 'numberValue';
        if (expression.name.startsWith('set')) writes.push({ componentId, property, value: args[1] });
        else result = [...writes].reverse().find(write => write.componentId === componentId && write.property === property)?.value ?? host.get?.(componentId, property);
      }
    }
    if (!valid(result, expression.type)) error('操作产生了无效值、非有限数值或超长文字。', expression);
    return result;
  };
  const run = (body: ScriptStatement[], outer: Map<string, VariableValue>): { returned: true; value?: VariableValue } | undefined => {
    const scope = new Map(outer);
    for (const statement of body) {
      step(statement);
      if (statement.kind === 'const') scope.set(statement.name, evaluate(statement.expression, scope)!);
      else if (statement.kind === 'return') return { returned: true, value: statement.expression ? evaluate(statement.expression, scope) : undefined };
      else if (statement.kind === 'expression') evaluate(statement.expression, scope);
      else { const returned = run(evaluate(statement.condition, scope) ? statement.yes : statement.no, scope); if (returned) return returned; }
    }
  };
  const returned = run(program.body, environment); if (!valid(returned?.value, program.output)) error('函数没有返回声明的结果。', { line: 1, column: 1 });
  return { value: returned?.value, writes, steps };
}
