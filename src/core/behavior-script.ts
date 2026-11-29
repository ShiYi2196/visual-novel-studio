import type { BlueprintGraph, BlueprintPin, VariableValue } from './model';
import { isUiTransform, type UiTransform } from './ui-transform-value';

export type ScriptType = 'number' | 'string' | 'boolean' | 'component' | 'asset' | 'list' | 'uiTransform' | 'void';
export type ScriptListItem = VariableValue | UiTransform;
export type ScriptValue = VariableValue | ScriptListItem[] | UiTransform;
export type ScriptExpression = { line: number; column: number; type: ScriptType } & (
  { kind: 'literal'; value: VariableValue } | { kind: 'name'; name: string } |
  { kind: 'unary'; operator: string; operand: ScriptExpression } |
  { kind: 'binary'; operator: string; left: ScriptExpression; right: ScriptExpression } |
  { kind: 'conditional'; condition: ScriptExpression; yes: ScriptExpression; no: ScriptExpression } |
  { kind: 'call'; name: string; args: ScriptExpression[] }
);
export interface ScriptAssignment { line: number; column: number; kind: 'assign'; name: string; expression: ScriptExpression }
export type ScriptStatement = { line: number; column: number } & (
  { kind: 'const'; name: string; expression: ScriptExpression } |
  { kind: 'let'; name: string; expression: ScriptExpression } |
  { kind: 'assign'; name: string; expression: ScriptExpression } |
  { kind: 'for'; name: string; initial: ScriptExpression; condition: ScriptExpression; update: ScriptAssignment; body: ScriptStatement[]; limit: number } |
  { kind: 'return'; expression?: ScriptExpression } |
  { kind: 'if'; condition: ScriptExpression; yes: ScriptStatement[]; no: ScriptStatement[] } |
  { kind: 'expression'; expression: ScriptExpression }
);
export interface ScriptProgram { name: string; inputs: { id: string; type: Exclude<ScriptType, 'void'> }[]; output: ScriptType; body: ScriptStatement[]; operations: number; version?: 2; functions?: Record<string, ScriptProgram> }
export interface ScriptWrite { componentId: string; property: 'text' | 'numberValue'; value: VariableValue }
export interface ScriptValueWrite { id: string; value: ScriptValue }
export interface ScriptMessage { name: string; value?: ScriptValue }
export interface ScriptJournal { writes: ScriptWrite[]; variableWrites: ScriptValueWrite[]; stateWrites: ScriptValueWrite[]; messages: ScriptMessage[] }
export interface ScriptFunctionContract { inputs: { id: string; type: Exclude<ScriptType, 'void'> }[]; output: ScriptType }
export interface ScriptCapabilities {
  variables?: Record<string, { id: string; type: 'number' | 'string' | 'boolean' | 'asset'; access: 'read' | 'readWrite' }>;
  state?: Record<string, { type: Exclude<ScriptType, 'void' | 'component' | 'asset'>; itemType?: 'string' | 'number' | 'boolean' | 'uiTransform' }>;
  components?: Record<string, { read?: readonly ScriptWrite['property'][]; write?: readonly ScriptWrite['property'][] }>;
  messages?: Record<string, { type?: Exclude<ScriptType, 'void'> }>;
  functions?: Record<string, ScriptFunctionContract>;
}
export interface ScriptTransaction {
  step: () => void;
  get: (componentId: string, property: ScriptWrite['property']) => VariableValue;
  set: (componentId: string, property: ScriptWrite['property'], value: VariableValue) => void;
  getVariable: (fieldId: string) => VariableValue;
  setVariable: (fieldId: string, value: VariableValue) => void;
  getState: (id: string) => ScriptValue;
  setState: (id: string, value: ScriptValue) => void;
  emitMessage: (name: string, value?: ScriptValue) => void;
  callBlueprint: (id: string, args: ScriptValue[]) => ScriptValue | undefined;
}
export interface ScriptHost {
  get?: (componentId: string, property: ScriptWrite['property']) => VariableValue | undefined;
  step?: () => boolean;
  instance?: string;
  capabilities?: ScriptCapabilities;
  getVariable?: (variableId: string) => VariableValue | undefined;
  getState?: (id: string) => ScriptValue | undefined;
  callBlueprint?: (id: string, args: Record<string, ScriptValue>, transaction: ScriptTransaction) => ScriptValue | undefined;
  validateJournal?: (journal: Readonly<ScriptJournal>) => void;
}
interface Token { text: string; line: number; column: number; value?: VariableValue; kind: 'name' | 'literal' | 'symbol' | 'end' }
const scalarTypes = new Set(['number', 'string', 'boolean', 'component']);
const secondVersionTypes = new Set([...scalarTypes, 'asset', 'list', 'uiTransform']);
const forbidden = new Set(['__proto__', 'prototype', 'constructor', 'globalThis', 'window', 'document', 'eval', 'Function', 'require', 'import', 'process', 'this', 'await', 'yield', 'while', 'for', 'do', 'new', 'function', 'export', 'const', 'let', 'var', 'if', 'else', 'return']);
const precedence: Record<string, number> = { '||': 1, '&&': 2, '===': 3, '!==': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
const numericFunctions: Record<string, number> = { round: 1, abs: 1, floor: 1, ceil: 1, min: 2, max: 2, clamp: 3 };
const defaultValue = (type: ScriptType): VariableValue => type === 'number' ? 0 : type === 'boolean' ? false : '';
export const defaultBehaviorScript = 'function format_volume(value: number): string {\n  if (value === 0) {\n    return "静音";\n  }\n  return String(round(clamp(value, 0, 1) * 100)) + "%";\n}';
export const defaultUiBehaviorScript = 'function show_volume(value: number, target: component): void {\n  const text = value === 0 ? "静音" : String(round(clamp(value, 0, 1) * 100)) + "%";\n  setText(target, text);\n}';

export class BehaviorScriptError extends Error {
  constructor(message: string, readonly line: number, readonly column: number, readonly functionName?: string, readonly instance?: string) {
    super(`${functionName ? '脚本函数“' + functionName + '” ' : ''}第 ${line} 行，第 ${column} 列${instance ? '（实例 ' + instance + '）' : ''}：${message}`);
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
      else throw new BehaviorScriptError('不支持这个字符；脚本实现只接受声明的函数、条件和引擎操作。', line, column);
    }
    if (tokens.length > 4096) throw new BehaviorScriptError('源码超过 4096 个语法单元。', line, column);
  }
  tokens.push({ kind: 'end', text: '', line, column }); return tokens;
}

export function compileBehaviorScript(source: string, options: { version?: 1 | 2; functionName?: string } = {}): ScriptProgram {
  const tokens = tokenize(source); let cursor = 0, operations = 0, depth = 0, functionName = '';
  const secondVersion = options.version === 2;
  const scope: Map<string, { type: ScriptType; mutable: boolean; initialized?: boolean }>[] = [new Map()];
  const peek = () => tokens[cursor];
  const error = (message: string, token = peek()): never => { throw new BehaviorScriptError(message, token.line, token.column, functionName || undefined); };
  const take = (text?: string): Token => { const token = peek(); if (text !== undefined && token.text !== text) error('此处需要“' + text + '”。'); if (token.kind === 'end') error('脚本函数尚未写完整。'); cursor++; return token; };
  const accept = (text: string) => { if (peek().text !== text) return false; cursor++; return true; };
  const identifier = () => { const token = take(); if (token.kind !== 'name' || forbidden.has(token.text)) error('此名称不能用作函数或参数。', token); return token; };
  const type = (allowVoid = false): ScriptType => { const token = take(); if (!(secondVersion ? secondVersionTypes : scalarTypes).has(token.text) && !(allowVoid && token.text === 'void')) error('类型只能是 number、string、boolean、component' + (secondVersion ? '、asset、list、uiTransform' : '') + (allowVoid ? ' 或 void' : '') + '。', token); return token.text as ScriptType; };
  const lookup = (name: string) => { for (const block of [...scope].reverse()) { const result = block.get(name); if (result) return result; } };
  const count = () => { if (++operations > 1024) error('脚本函数超过 1024 个操作。'); };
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
        } else if (secondVersion && /^(getVariable|getState)(Number|String|Boolean|Asset|List|Transform)$/.test(name)) {
          if (args.length !== 1 || args[0].kind !== 'literal' || typeof args[0].value !== 'string') error(name + ' 需要一个固定的声明字段名称。', token);
          if (name.startsWith('getVariable') && /List|Transform/.test(name) || name === 'getStateAsset') error('此声明不支持该读取类型。', token);
          returned = name.endsWith('Number') ? 'number' : name.endsWith('Boolean') ? 'boolean' : name.endsWith('Asset') ? 'asset' : name.endsWith('List') ? 'list' : name.endsWith('Transform') ? 'uiTransform' : 'string';
        } else if (secondVersion && ['setVariable', 'setState', 'emitMessage'].includes(name)) {
          if (args.length < (name === 'emitMessage' ? 1 : 2) || args.length > 2 || args[0].kind !== 'literal' || typeof args[0].value !== 'string' || args[1]?.type === 'void') error(name + ' 需要固定的声明名称和有效值。', token);
          if (name === 'setVariable' && !['number', 'string', 'boolean', 'asset'].includes(args[1].type)) error('作品变量仅支持数值、文字、开关和素材引用。', token);
          returned = 'void';
        } else if (secondVersion && /^callBlueprint(Number|String|Boolean|Component|Asset|List|Transform)?$/.test(name)) {
          if (!args.length || args[0].kind !== 'literal' || typeof args[0].value !== 'string' || args.slice(1).some(arg => arg.type === 'void')) error('蓝图调用需要固定函数编号与有效实参。', token);
          returned = name === 'callBlueprint' ? 'void' : name.endsWith('Number') ? 'number' : name.endsWith('Boolean') ? 'boolean' : name.endsWith('Component') ? 'component' : name.endsWith('Asset') ? 'asset' : name.endsWith('List') ? 'list' : name.endsWith('Transform') ? 'uiTransform' : 'string';
        } else if (secondVersion && ['listLength', 'listNumber', 'listString', 'listBoolean', 'listComponent', 'listAsset', 'listTransform', 'listWith', 'listAppend', 'transformNumber', 'transformWith'].includes(name)) {
          const transform = name.startsWith('transform'), expected = name === 'listLength' ? 1 : ['listWith', 'transformNumber', 'transformWith'].includes(name) ? 3 : 2;
          if (args.length !== expected) error(name + ' 的参数数量不正确。', token);
          sameType(args[0].type, transform ? 'uiTransform' : 'list', token);
          if (transform) { sameType(args[1].type, 'string', token); sameType(args[2].type, 'number', token); }
          else if (name !== 'listLength' && name !== 'listAppend') sameType(args[1].type, 'number', token);
          if (['listWith', 'listAppend'].includes(name) && !['string', 'number', 'boolean', 'component', 'asset', 'uiTransform'].includes(args.at(-1)!.type)) error('列表项只能是数值、文字、开关、引用或界面变换。', token);
          returned = name === 'listString' ? 'string' : name === 'listBoolean' ? 'boolean' : name === 'listComponent' ? 'component' : name === 'listAsset' ? 'asset' : name === 'transformWith' || name === 'listTransform' ? 'uiTransform' : name === 'listWith' || name === 'listAppend' ? 'list' : 'number';
        } else error('不支持调用“' + name + '”；不允许递归、任意函数或宿主访问。', token);
        result = { ...token, kind: 'call', name, args, type: returned! };
      } else {
        const found = lookup(name); if (!found) error('未声明的参数或局部值“' + name + '”。', token);
        if (found?.initialized === false) error('局部值“' + name + '”必须先初始化，不能读取同名外层值。', token);
        result = { ...token, kind: 'name', name, type: found!.type };
      }
    } else error('这里需要值、参数或受支持的函数调用。', token);
    while (Object.hasOwn(precedence, peek().text) && precedence[peek().text] >= minimum) {
      const operator = take(), right = expression(precedence[operator.text] + 1); let resultType: ScriptType;
      if (['&&', '||'].includes(operator.text)) { sameType(result!.type, 'boolean', operator); sameType(right.type, 'boolean', operator); resultType = 'boolean'; }
      else if (['===', '!=='].includes(operator.text)) { sameType(right.type, result!.type, operator); if (['void', 'list', 'uiTransform'].includes(result!.type)) error('无返回值、列表或界面变换不能直接用于比较。', operator); resultType = 'boolean'; }
      else if (['<', '<=', '>', '>='].includes(operator.text)) { sameType(result!.type, 'number', operator); sameType(right.type, 'number', operator); resultType = 'boolean'; }
      else if (operator.text === '+' && (result!.type === 'string' || right.type === 'string')) { if (![result!.type, right.type].every(value => ['number', 'string', 'boolean'].includes(value))) error('文字不能与组件或无返回值操作拼接。', operator); resultType = 'string'; }
      else { sameType(result!.type, 'number', operator); sameType(right.type, 'number', operator); resultType = 'number'; }
      result = { ...operator, kind: 'binary', operator: operator.text, left: result!, right, type: resultType };
    }
    if (minimum === 0 && accept('?')) { sameType(result!.type, 'boolean', token); const yes = expression(); take(':'); const no = expression(); sameType(no.type, yes.type, token); result = { ...token, kind: 'conditional', condition: result!, yes, no, type: yes.type }; }
    depth--; return result!;
  };
  const parseFunction = (): ScriptProgram => {
  operations = 0; scope[0].clear();
  accept('export'); take('function'); functionName = identifier().text; take('(');
  const inputs: ScriptProgram['inputs'] = [];
  if (!accept(')')) {
    do {
      const name = identifier(); if (!/^[a-z][a-z0-9_]{0,63}$/.test(name.text)) error('输入名称使用小写字母开头的小写字母、数字和下划线，最多 64 位。', name);
      if (scope[0].has(name.text)) error('输入名称重复。', name);
      take(':'); const inputType = type() as Exclude<ScriptType, 'void'>; scope[0].set(name.text, { type: inputType, mutable: false }); inputs.push({ id: name.text, type: inputType });
      if (inputs.length > 64) error('一个脚本函数最多 64 个输入。', name);
    } while (accept(',')); take(')');
  }
  take(':'); const output = type(true);
  if (output !== 'void' && inputs.some(input => input.id === 'result')) error('result 保留给返回结果，请改用其他输入名称。');
  const assignment = (): ScriptAssignment => {
    const name = identifier(), declared = lookup(name.text);
    if (!declared?.mutable) error('只能修改当前作用域中的 let 局部值。', name);
    if (declared?.initialized === false) error('局部值“' + name.text + '”必须先初始化。', name);
    const operator = take(); let value: ScriptExpression;
    if (operator.text === '+' || operator.text === '-') {
      sameType(declared!.type, 'number', operator);
      const right: ScriptExpression = accept(operator.text) ? { ...operator, kind: 'literal', value: 1, type: 'number' } : (take('='), expression());
      sameType(right.type, 'number', operator);
      value = { ...operator, kind: 'binary', operator: operator.text, type: 'number', left: { ...name, kind: 'name', name: name.text, type: 'number' }, right };
    } else { if (operator.text !== '=') error('赋值只支持 =、+=、-=、++ 和 --。', operator); value = expression(); sameType(value.type, declared!.type, operator); }
    return { ...name, kind: 'assign', name: name.text, expression: value };
  };
  const block = (): ScriptStatement[] => {
    count(); if (scope.length >= 32) error('条件嵌套不能超过 32 层。');
    take('{'); scope.push(new Map()); const statements: ScriptStatement[] = [];
    if (secondVersion) {
      let braces = 0, parentheses = 0;
      for (let index = cursor; index < tokens.length; index++) {
        const token = tokens[index];
        if (token.text === '}' && braces === 0) break;
        if (token.text === '{') braces++;
        else if (token.text === '}') braces--;
        else if (token.text === '(') parentheses++;
        else if (token.text === ')') parentheses--;
        else if (!braces && !parentheses && ['let', 'const'].includes(token.text)) {
          const name = tokens[index + 1];
          if (name?.kind !== 'name' || forbidden.has(name.text)) error('此名称不能用作局部值。', name ?? token);
          if (scope.at(-1)!.has(name.text) || scope.length === 2 && scope[0].has(name.text)) error('局部值名称重复。', name);
          scope.at(-1)!.set(name.text, { type: 'void', mutable: token.text === 'let', initialized: false });
        }
      }
    }
    while (!accept('}')) {
      count(); const token = peek();
      if (accept('const') || secondVersion && accept('let')) {
        const mutable = token.text === 'let';
        const name = identifier(); if (scope.at(-1)!.has(name.text) && (!secondVersion || scope.at(-1)!.get(name.text)!.initialized !== false)) error('局部值名称重复。', name);
        const declared = accept(':') ? type() : undefined; take('='); const value = expression();
        if (value.type === 'void') error('无返回值的操作不能保存为局部值。', token);
        if (declared) sameType(value.type, declared, token); take(';'); scope.at(-1)!.set(name.text, { type: value.type, mutable, initialized: true });
        statements.push({ ...token, kind: mutable ? 'let' : 'const', name: name.text, expression: value });
      } else if (secondVersion && accept('for')) {
        take('('); take('let'); const name = identifier(); const declared = accept(':') ? type() : 'number'; sameType(declared, 'number', name);
        scope.push(new Map([[name.text, { type: 'number', mutable: true, initialized: false }]]));
        take('='); const initial = expression(); sameType(initial.type, 'number', name); take(';');
        scope.at(-1)!.set(name.text, { type: 'number', mutable: true, initialized: true });
        const condition = expression(); sameType(condition.type, 'boolean', token); take(';'); const update = assignment();
        if (update.name !== name.text) error('循环更新必须修改本次循环的计数变量。', token);
        take(')'); const body = block(); scope.pop(); statements.push({ ...token, kind: 'for', name: name.text, initial, condition, update, body, limit: 256 });
      } else if (accept('if')) {
        take('('); const condition = expression(); sameType(condition.type, 'boolean', token); take(')'); const yes = block();
        const no = accept('else') ? block() : []; statements.push({ ...token, kind: 'if', condition, yes, no });
      } else if (accept('return')) {
        const returned = peek().text === ';' ? undefined : expression(); take(';'); sameType(returned?.type ?? 'void', output, token);
        statements.push({ ...token, kind: 'return', ...(returned ? { expression: returned } : {}) });
      } else {
        if (secondVersion && token.kind === 'name' && ['=', '+', '-'].includes(tokens[cursor + 1]?.text)) { statements.push(assignment()); take(';'); continue; }
        const value = expression(); if (value.kind !== 'call' || value.type !== 'void') error('独立语句只能是声明的引擎写入操作。', token);
        take(';'); statements.push({ ...token, kind: 'expression', expression: value });
      }
    }
    scope.pop(); return statements;
  };
  const body = block();
  const returns = (statements: ScriptStatement[]): boolean => statements.some(statement => statement.kind === 'return' || statement.kind === 'if' && returns(statement.yes) && returns(statement.no));
  if (output !== 'void' && !returns(body)) error('所有条件分支都必须返回 ' + output + ' 结果。', tokens[0]);
  return { name: functionName, inputs, output, body, operations, ...(secondVersion ? { version: 2 as const } : {}) };
  };
  const first = parseFunction();
  if (!secondVersion) { if (peek().kind !== 'end') error('第一版脚本实现只能定义一个具名函数。'); return first; }
  const functions: Record<string, ScriptProgram> = { [first.name]: first };
  while (peek().kind !== 'end') { if (Object.keys(functions).length >= 32) error('第二版组件脚本实现最多 32 个事件函数。'); const program = parseFunction(); if (Object.hasOwn(functions, program.name)) error('脚本函数名称重复。'); functions[program.name] = program; }
  const selected = options.functionName ? Object.hasOwn(functions, options.functionName) ? functions[options.functionName] : undefined : first;
  if (!selected) error('指定的事件函数不存在。');
  return { ...selected!, functions };
}

export function behaviorScriptPins(program: ScriptProgram): { exposedInputs: BlueprintPin[]; exposedOutputs: BlueprintPin[] } {
  return {
    exposedInputs: program.inputs.map(input => ({ id: input.id, name: input.id, direction: 'input', dataType: input.type, required: input.type === 'component', ...(input.type === 'list' ? {} : { defaultValue: input.type === 'uiTransform' ? {} : defaultValue(input.type) }) })),
    exposedOutputs: program.output === 'void' ? [] : [{ id: 'result', name: '结果', direction: 'output', dataType: program.output, required: false, ...(program.output === 'list' ? {} : { defaultValue: program.output === 'uiTransform' ? {} : defaultValue(program.output) }) }],
  };
}

export function behaviorScriptProblem(graph: BlueprintGraph): string | undefined {
  if (!graph.script) return;
  try {
    if (graph.kind !== 'function' || graph.nodes.length || graph.links.length || graph.timeline || graph.localVariables?.length) return '脚本函数必须独立保存，不能同时保存节点、时间轴或图局部变量。';
    const program = compileBehaviorScript(graph.script.source, { version: graph.script.version });
    const expected = behaviorScriptPins(program);
    const signature = (pins: BlueprintPin[]) => pins.map(pin => [pin.id, pin.dataType, pin.direction]);
    if (JSON.stringify(signature(expected.exposedInputs)) !== JSON.stringify(signature(graph.exposedInputs)) || JSON.stringify(signature(expected.exposedOutputs)) !== JSON.stringify(signature(graph.exposedOutputs))) return '脚本函数声明与公开输入输出不一致，请在脚本编辑器检查并应用接口。';
    if (graph.exposedInputs.some(pin => pin.dataType === 'component' && pin.defaultValue)) return '脚本函数的组件输入不能保存固定组件编号；请在调用或挂载处选择同页组件。';
    if (graph.componentDefinition?.version === 2) {
      if (graph.script.version !== 2) return '第二版组件需要使用第二版脚本实现。';
      for (const event of graph.componentDefinition.events ?? []) {
        const entry = event.scriptFunction ? program.functions?.[event.scriptFunction] : program;
        if (!entry || event.scriptFunction && !Object.hasOwn(program.functions ?? {}, event.scriptFunction)) return '事件“' + event.id + '”指定的脚本函数不存在。';
        for (const input of entry.inputs) {
          const declared = program.inputs.find(parameter => parameter.id === input.id);
          if (!declared || declared.type !== input.type) return '事件“' + event.id + '”的输入“' + input.id + '”必须使用组件公开字段的名称与类型。';
        }
      }
      const declaredFunctions = new Set(graph.componentDefinition.capabilities?.functions ?? []);
      if (behaviorScriptBlueprintCalls(program).some(id => !declaredFunctions.has(id))) return '脚本调用的蓝图函数必须先在组件能力中声明。';
    }
  } catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function behaviorScriptBlueprintCalls(program: ScriptProgram): string[] {
  const calls = new Set<string>();
  const visit = (expression: ScriptExpression) => {
    if (expression.kind === 'call') { if (expression.name.startsWith('callBlueprint') && expression.args[0]?.kind === 'literal') calls.add(String(expression.args[0].value)); expression.args.forEach(visit); }
    else if (expression.kind === 'unary') visit(expression.operand);
    else if (expression.kind === 'binary') { visit(expression.left); visit(expression.right); }
    else if (expression.kind === 'conditional') { visit(expression.condition); visit(expression.yes); visit(expression.no); }
  };
  const walk = (body: ScriptStatement[]) => {
    for (const statement of body) {
      if (statement.kind === 'if') { visit(statement.condition); walk(statement.yes); walk(statement.no); }
      else if (statement.kind === 'for') { visit(statement.initial); visit(statement.condition); visit(statement.update.expression); walk(statement.body); }
      else if (statement.expression) visit(statement.expression);
    }
  };
  Object.values(program.functions ?? { [program.name]: program }).forEach(entry => walk(entry.body));
  return [...calls];
}

export function remapBehaviorScriptBlueprintCalls(source: string, remap: ReadonlyMap<string, string>): string {
  const tokens = tokenize(source);
  const offsets = [0];
  for (let offset = 0; offset < source.length; offset++) if (source[offset] === '\n') offsets.push(offset + 1);
  const replacements: { offset: number; length: number; text: string }[] = [];
  tokens.forEach((token, index) => {
    if (!/^callBlueprint(Number|String|Boolean|Component|Asset|List|Transform)?$/.test(token.text) || tokens[index + 1]?.text !== '(') return;
    let argument = index + 2, parentheses = 0;
    while (tokens[argument]?.text === '(') { argument++; parentheses++; }
    const value = tokens[argument];
    if (value?.kind !== 'literal' || typeof value.value !== 'string') return;
    let end = argument + 1;
    while (parentheses > 0 && tokens[end]?.text === ')') { parentheses--; end++; }
    if (parentheses || ![',', ')'].includes(tokens[end]?.text)) return;
    const next = remap.get(value.value); if (!next || next === value.value) return;
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(next)) throw new Error('重映射后的蓝图编号无效。');
    const lineStart = offsets[value.line - 1], prefix = [...source.slice(lineStart)].slice(0, value.column - 1).join('');
    replacements.push({ offset: lineStart + prefix.length, length: value.text.length, text: JSON.stringify(next) });
  });
  let result = source;
  for (const replacement of replacements.reverse()) result = result.slice(0, replacement.offset) + replacement.text + result.slice(replacement.offset + replacement.length);
  return result;
}

export function behaviorScriptUsesPage(program: ScriptProgram): boolean {
  const expressionUsesPage = (expression: ScriptExpression): boolean => expression.kind === 'call' ? ['getText', 'getNumber', 'setText', 'setNumber', 'setState', 'emitMessage'].includes(expression.name) || expression.name.startsWith('getState') || expression.args.some(expressionUsesPage) : expression.kind === 'unary' ? expressionUsesPage(expression.operand) : expression.kind === 'binary' ? expressionUsesPage(expression.left) || expressionUsesPage(expression.right) : expression.kind === 'conditional' ? [expression.condition, expression.yes, expression.no].some(expressionUsesPage) : false;
  const bodyUsesPage = (body: ScriptStatement[]): boolean => body.some(statement => statement.kind === 'if' ? expressionUsesPage(statement.condition) || bodyUsesPage(statement.yes) || bodyUsesPage(statement.no) : statement.kind === 'for' ? expressionUsesPage(statement.initial) || expressionUsesPage(statement.condition) || expressionUsesPage(statement.update.expression) || bodyUsesPage(statement.body) : !!statement.expression && expressionUsesPage(statement.expression));
  return Object.values(program.functions ?? { [program.name]: program }).some(entry => bodyUsesPage(entry.body));
}

export function behaviorScriptWriteBatch(writes: ScriptWrite[]): { componentId: string; assignments: { property: string; value: VariableValue; writeMode: 'override' }[] } | undefined {
  if (!writes.length) return;
  if (new Set(writes.map(write => write.componentId)).size > 1) throw new Error('第一版脚本函数单次调用只能修改一个目标组件；可读取多个组件。请拆分为多次调用或使用蓝图分别设置。');
  const componentId = writes[0].componentId, latest = new Map(writes.map(write => [write.property, write.value]));
  return { componentId, assignments: [...latest].map(([property, value]) => ({ property, value, writeMode: 'override' })) };
}

export function evaluateBehaviorScript(program: ScriptProgram, inputs: Record<string, VariableValue>, host: ScriptHost = {}): { value?: VariableValue; writes: ScriptWrite[]; steps: number } {
  if (program.version === 2) throw new Error('第二版脚本必须使用事务解释器，以保证全部写入一起提交。');
  const environment = new Map<string, VariableValue>(), writes: ScriptWrite[] = []; let steps = 0;
  const error = (message: string, location: { line: number; column: number }): never => { throw new BehaviorScriptError(message, location.line, location.column, program.name, host.instance); };
  const step = (location: { line: number; column: number }) => { if (++steps > 4096 || host.step && !host.step()) error('达到同步脚本函数执行预算，已停止；等待和循环请使用蓝图。', location); };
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
      else if (statement.kind === 'if') { const returned = run(evaluate(statement.condition, scope) ? statement.yes : statement.no, scope); if (returned) return returned; }
      else error('旧版脚本包含不支持的语句。', statement);
    }
  };
  const returned = run(program.body, environment); if (!valid(returned?.value, program.output)) error('脚本函数没有返回声明的结果。', { line: 1, column: 1 });
  return { value: returned?.value, writes, steps };
}

export function validScriptValue(value: unknown, type: ScriptType): value is ScriptValue | undefined {
  if (type === 'void') return value === undefined;
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'string') return typeof value === 'string' && value.length <= 32768;
  if (type === 'component' || type === 'asset') return typeof value === 'string' && (value === '' || /^[a-z][a-z0-9_]{0,63}$/.test(value));
  if (type === 'uiTransform') return isUiTransform(value) && Object.values(value).every(field => typeof field === 'number' && Number.isFinite(field));
  return type === 'list' && Array.isArray(value) && value.length <= 1024 && Array.from(value).every(item => ['string', 'number', 'boolean', 'uiTransform'].some(kind => validScriptValue(item, kind as ScriptType)));
}

export interface ScriptTransactionResult { value?: ScriptValue; journal: ScriptJournal; writes: ScriptWrite[]; steps: number }

export function evaluateBehaviorScriptTransaction(program: ScriptProgram, inputs: Record<string, ScriptValue>, host: ScriptHost = {}): ScriptTransactionResult {
  if (program.version !== 2) throw new Error('事务解释器只接受第二版组件脚本。');
  const journal: ScriptJournal = { writes: [], variableWrites: [], stateWrites: [], messages: [] };
  const capabilities = host.capabilities ?? {};
  let steps = 0, location = { line: 1, column: 1 }, active = true, failed = false, callDepth = 0, journalSize = 0, valueUnits = 0;
  const copy = <Value extends ScriptValue | undefined>(value: Value): Value => (Array.isArray(value) ? value.map(item => typeof item === 'object' ? { ...item } : item) : value !== null && typeof value === 'object' ? { ...value } : value) as Value;
  const fail = (message: string): never => { failed = true; throw new BehaviorScriptError(message, location.line, location.column, program.name, host.instance); };
  const invoke = <Value>(operation: () => Value): Value => { try { return operation(); } catch (error) { failed = true; throw error; } };
  const step = () => { if (!active || failed) fail('事务已结束或失败，不能继续执行。'); if (++steps > 4096 || host.step && invoke(host.step) !== true) fail('达到同步组件执行预算，全部写入已取消。'); };
  const record = () => { if (++journalSize > 1024) fail('单次事务最多 1024 项修改或消息。'); };
  const units = (value: ScriptValue | undefined): number => Array.isArray(value) ? value.reduce<number>((sum, item) => sum + units(item), value.length) : typeof value === 'string' ? value.length : value && typeof value === 'object' ? Object.keys(value).length * 8 : 1;
  const checked = (value: unknown, type: ScriptType): ScriptValue | undefined => { if (!validScriptValue(value, type)) fail('操作产生了无效值、非有限数值或超长文字。'); valueUnits += units(value as ScriptValue | undefined); if (valueUnits > 1048576) fail('达到同步组件数据预算，全部写入已取消。'); return copy(value as ScriptValue | undefined); };
  const own = <Value>(table: Record<string, Value> | undefined, id: string): Value | undefined => table && Object.hasOwn(table, id) ? table[id] : undefined;
  const requireComponent = (componentId: string, property: ScriptWrite['property'], access: 'read' | 'write') => {
    if (!componentId || !validScriptValue(componentId, 'component') || !own(capabilities.components, componentId)?.[access]?.includes(property)) fail('未声明目标组件“' + componentId + '”的' + (access === 'read' ? '读取' : '写入') + '能力。');
  };
  const variable = (fieldId: string, write = false) => {
    const declaration = own(capabilities.variables, fieldId);
    if (!declaration || write && declaration.access !== 'readWrite') fail('未声明变量字段“' + fieldId + '”的' + (write ? '写入' : '读取') + '能力。');
    return declaration!;
  };
  const stateField = (id: string) => { const declaration = own(capabilities.state, id); if (!declaration) fail('实例状态“' + id + '”未声明。'); return declaration!; };
  const transaction: ScriptTransaction = {
    step,
    get: (componentId, property) => { step(); requireComponent(componentId, property, 'read'); return checked([...journal.writes].reverse().find(write => write.componentId === componentId && write.property === property)?.value ?? invoke(() => host.get?.(componentId, property)), property === 'text' ? 'string' : 'number') as VariableValue; },
    set: (componentId, property, value) => { step(); requireComponent(componentId, property, 'write'); const valid = checked(value, property === 'text' ? 'string' : 'number') as VariableValue; record(); journal.writes.push({ componentId, property, value: valid }); },
    getVariable: fieldId => { step(); const declaration = variable(fieldId); return checked([...journal.variableWrites].reverse().find(write => write.id === declaration.id)?.value ?? invoke(() => host.getVariable?.(declaration.id)), declaration.type) as VariableValue; },
    setVariable: (fieldId, value) => { step(); const declaration = variable(fieldId, true), valid = checked(value, declaration.type)!; record(); journal.variableWrites.push({ id: declaration.id, value: valid }); },
    getState: id => { step(); const declaration = stateField(id), value = checked([...journal.stateWrites].reverse().find(write => write.id === id)?.value ?? invoke(() => host.getState?.(id)), declaration.type)!; if (declaration.itemType && Array.isArray(value) && value.some(item => !validScriptValue(item, declaration.itemType!))) fail('实例列表状态的项目类型无效。'); return value; },
    setState: (id, value) => { step(); const declaration = stateField(id), valid = checked(value, declaration.type)!; if (declaration.itemType && Array.isArray(valid) && valid.some(item => !validScriptValue(item, declaration.itemType!))) fail('实例列表状态的项目类型无效。'); record(); journal.stateWrites.push({ id, value: valid }); },
    emitMessage: (name, value) => { step(); const declaration = own(capabilities.messages, name); if (!declaration) fail('未声明消息“' + name + '”的发送能力。'); const valid = checked(value, declaration!.type ?? 'void'); record(); journal.messages.push({ name, ...(valid === undefined ? {} : { value: valid }) }); },
    callBlueprint: (id, args) => {
      step(); const declaration = own(capabilities.functions, id);
      if (!declaration || !host.callBlueprint) fail('未声明同步蓝图函数“' + id + '”的调用能力。');
      if (callDepth >= 16 || args.length !== declaration!.inputs.length) fail('同步蓝图调用超过 16 层或输入数量不正确。');
      const argumentsById = Object.fromEntries(declaration!.inputs.map((input, index) => [input.id, checked(args[index], input.type)!]));
      callDepth++;
      try { const result = host.callBlueprint!(id, argumentsById, transaction); if (failed) fail('蓝图事务已失败，不能提交部分结果。'); return checked(result, declaration!.output); }
      catch (error) { failed = true; throw error; }
      finally { callDepth--; }
    },
  };
  const text = (value: ScriptValue): string => typeof value === 'boolean' ? value ? 'true' : 'false' : typeof value === 'number' && Object.is(value, -0) ? '0' : String(value);
  type Cell = { value: ScriptValue; mutable: boolean };
  type Scope = Map<string, Cell>[];
  const lookup = (scope: Scope, name: string): Cell => { for (const block of [...scope].reverse()) { const value = block.get(name); if (value) return value; } return fail('局部值“' + name + '”未声明。'); };
  const evaluate = (expression: ScriptExpression, scope: Scope): ScriptValue | undefined => {
    location = expression; step(); let result: ScriptValue | undefined;
    if (expression.kind === 'literal') result = expression.value;
    else if (expression.kind === 'name') result = lookup(scope, expression.name).value;
    else if (expression.kind === 'unary') { const value = evaluate(expression.operand, scope); result = expression.operator === '!' ? !value : expression.operator === '-' ? -(value as number) : value; }
    else if (expression.kind === 'conditional') result = evaluate(evaluate(expression.condition, scope) ? expression.yes : expression.no, scope);
    else if (expression.kind === 'binary') {
      const left = evaluate(expression.left, scope)!;
      if (expression.operator === '&&') result = left && evaluate(expression.right, scope);
      else if (expression.operator === '||') result = left || evaluate(expression.right, scope);
      else {
        const right = evaluate(expression.right, scope)!;
        location = expression;
        if (['/', '%'].includes(expression.operator) && right === 0) fail('除数不能为 0。');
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
      const name = expression.name, numeric = args as number[], key = String(args[0]); location = expression;
      if (name === 'round') { const lower = Math.floor(numeric[0]); result = numeric[0] - lower >= 0.5 ? lower + 1 : lower; }
      else if (name === 'abs') result = Math.abs(numeric[0]);
      else if (name === 'floor') result = Math.floor(numeric[0]);
      else if (name === 'ceil') result = Math.ceil(numeric[0]);
      else if (name === 'min') result = Math.min(...numeric);
      else if (name === 'max') result = Math.max(...numeric);
      else if (name === 'clamp') { if (numeric[1] > numeric[2]) fail('clamp 下限不能超过上限。'); result = Math.max(numeric[1], Math.min(numeric[2], numeric[0])); }
      else if (name === 'String') result = text(args[0]);
      else if (name === 'getText' || name === 'getNumber') result = transaction.get(key, name === 'getText' ? 'text' : 'numberValue');
      else if (name === 'setText' || name === 'setNumber') transaction.set(key, name === 'setText' ? 'text' : 'numberValue', args[1] as VariableValue);
      else if (name.startsWith('getVariable')) result = transaction.getVariable(key);
      else if (name === 'setVariable') transaction.setVariable(key, args[1] as VariableValue);
      else if (name.startsWith('getState')) result = transaction.getState(key);
      else if (name === 'setState') transaction.setState(key, args[1]);
      else if (name === 'emitMessage') transaction.emitMessage(key, args[1]);
      else if (name.startsWith('callBlueprint')) result = transaction.callBlueprint(key, args.slice(1));
      else if (name.startsWith('list')) {
        const list = args[0] as ScriptListItem[], index = numeric[1];
        if (name === 'listLength') result = list.length;
        else if (name === 'listAppend') result = [...list, args[1] as ScriptListItem];
        else {
          if (!Number.isInteger(index) || index < 0 || index >= list.length) fail('列表位置超出范围。');
          if (name === 'listWith') { const next = [...list]; next[index] = args[2] as ScriptListItem; result = next; }
          else result = list[index];
        }
      } else if (name === 'transformNumber' || name === 'transformWith') {
        const field = String(args[1]) as keyof UiTransform;
        if (!['x', 'y', 'width', 'height', 'anchorX', 'anchorY', 'pivotX', 'pivotY', 'scaleX', 'scaleY', 'rotation', 'opacity'].includes(field)) fail('界面变换字段不存在。');
        result = name === 'transformWith' ? { ...args[0] as UiTransform, [field]: args[2] } : (args[0] as UiTransform)[field] ?? args[2];
      } else fail('不支持此脚本操作。');
    }
    location = expression; return checked(result, expression.type);
  };
  const assign = (statement: ScriptAssignment, scope: Scope) => { location = statement; step(); const cell = lookup(scope, statement.name); if (!cell.mutable) fail('只能修改 let 局部值。'); cell.value = evaluate(statement.expression, scope)!; };
  const run = (body: ScriptStatement[], outer: Scope): { value?: ScriptValue } | undefined => {
    const scope = [...outer, new Map<string, Cell>()];
    for (const statement of body) {
      location = statement; step();
      if (statement.kind === 'const' || statement.kind === 'let') scope.at(-1)!.set(statement.name, { value: evaluate(statement.expression, scope)!, mutable: statement.kind === 'let' });
      else if (statement.kind === 'assign') assign(statement, scope);
      else if (statement.kind === 'return') return { value: statement.expression ? evaluate(statement.expression, scope) : undefined };
      else if (statement.kind === 'expression') evaluate(statement.expression, scope);
      else if (statement.kind === 'if') { const result = run(evaluate(statement.condition, scope) ? statement.yes : statement.no, scope); if (result) return result; }
      else {
        const loop = [...scope, new Map([[statement.name, { value: evaluate(statement.initial, scope)!, mutable: true }]])]; let iterations = 0;
        while (evaluate(statement.condition, loop)) {
          location = statement; if (++iterations > Math.min(256, statement.limit)) fail('循环超过 256 次上限，全部写入已取消。');
          const result = run(statement.body, loop); if (result) return result;
          assign(statement.update, loop);
        }
      }
    }
  };
  try {
    const environment = new Map<string, Cell>();
    for (const input of program.inputs) {
      const value = inputs[input.id];
      if (!validScriptValue(value, input.type)) fail(`输入“${input.id}”需要有效的 ${input.type}。`);
      environment.set(input.id, { value: checked(value, input.type)!, mutable: false });
    }
    const result = run(program.body, [environment]);
    const value = checked(result?.value, program.output);
    if (failed) fail('事务已失败，全部写入已取消。');
    const snapshot = (): ScriptJournal => ({ writes: journal.writes.map(write => ({ ...write })), variableWrites: journal.variableWrites.map(write => ({ ...write, value: copy(write.value) })), stateWrites: journal.stateWrites.map(write => ({ ...write, value: copy(write.value) })), messages: journal.messages.map(message => ({ ...message, ...(message.value === undefined ? {} : { value: copy(message.value) }) })) });
    active = false;
    if (host.validateJournal?.(snapshot()) !== undefined) fail('事务校验必须同步完成且不返回异步任务。');
    if (failed) fail('事务已失败，全部写入已取消。');
    const output = snapshot(); return { value, journal: output, writes: output.writes, steps };
  } catch (error) { if (error instanceof BehaviorScriptError) throw error; return fail(error instanceof Error ? error.message : String(error)); }
  finally { active = false; }
}
