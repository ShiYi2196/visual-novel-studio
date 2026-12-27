import { evaluateBlueprintNumeric } from '../blueprint-numeric';
import { isUiTransform } from '../ui-transform-value';
import type { BlueprintBreakpoint, BlueprintDebugAction, BlueprintDebugPacket, BlueprintDebugSite } from '../blueprint-debug';
import type { BlueprintTraceData, BlueprintTraceEntry, BlueprintTraceFrame } from '../blueprint-trace';
import { createValidatedNumericProfileBindings, numericNodeDefinitions, numericNodeDefinition } from './numeric-registry';
import type { NumericSemanticVersion } from './contracts';
import type { LoweredBlueprintGraph, IrDataOrigin, IrDataType, IrExpr, IrStmt, IrContinuation, IrValue } from './ir';

/** The host owns external state; call-local state never escapes its invocation. */
export interface BlueprintIrVmHost {
  readonly readState?: (scope: string, key: string, page?: IrValue) => IrValue | undefined;
  readonly writeTable?: (request: IrValue) => boolean;
  readonly writeState?: (scope: string, key: string, value: IrValue, page?: IrValue) => void | boolean;
  readonly effect?: (effectId: string, args: readonly IrValue[], scope?: string) => void | boolean
    | { readonly suspend: 'time'; readonly duration: number }
    | { readonly suspend: 'awaitTask'; readonly token: string };
  readonly onDebugPacket?: (packet: BlueprintDebugPacket) => void;
  readonly onCallFrame?: (event: IrCallFrameEvent) => void;
  readonly maxSteps?: number;
  readonly maxCallDepth?: number;
}
export interface IrCallFrameEvent {
  readonly phase: 'enter' | 'return';
  readonly invocationId: number;
  readonly graphId: string;
  readonly values: Readonly<Record<string, IrValue>>;
}
export interface IrVmOptions {
  readonly sessionId?: string;
  readonly breakpoints?: readonly BlueprintBreakpoint[];
  readonly maxSteps?: number;
  readonly entryId?: string;
  readonly taskHandle?: string;
  readonly pageId?: string;
  readonly pageInstance?: number;
}
export interface IrVmResult {
  readonly status: 'completed' | 'waiting' | 'paused' | 'failed' | 'cancelled';
  readonly outputs: Readonly<Record<string, IrValue>>;
  readonly continuation: IrContinuation;
  readonly error?: { readonly code: string; readonly message: string };
  readonly debugPacket: BlueprintDebugPacket;
}
type Program = LoweredBlueprintGraph | readonly LoweredBlueprintGraph[] | Readonly<Record<string, LoweredBlueprintGraph>>;
type Values = Record<string, IrValue>;
class IrExpressionError extends Error {
  constructor(message: string, readonly origin: IrDataOrigin) { super(message); }
}
interface Frame {
  frameId: number; graphId: string; blockId: string; pc: number;
  locals: Values; args: Values; outputs: Values; state: Values;
  pendingSuccessors: { blockId: string; pc: number; entryPinId?: string }[];
  resultSlots?: Record<string, string>; currentOriginId?: string; callNodeId?: string;
}
interface Saved extends Omit<IrContinuation, 'frames'> {
  frames: Frame[]; steps: number; maxSteps: number; nextFrameId: number;
  sessionId: string; generation: number; revision: number; sequence: number;
  elapsed: number; pageId?: string; pageInstance?: number; graphHashes: Record<string, string>;
}
const own = (o: object, key: PropertyKey): boolean => Object.hasOwn(o, key);
function jsonValue(value: unknown): IrValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value === 0 ? 0 : value;
  if (Array.isArray(value)) return value.map(jsonValue);
  if (value && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Object.values(descriptors).some(d => !own(d, 'value'))) throw new Error('纯 JSON 数据不能包含访问器。');
    return Object.fromEntries(Object.entries(descriptors).map(([key, d]) => [key, jsonValue(d.value)]));
  }
  throw new Error('值必须是有限数值与纯 JSON 数据，不能包含 undefined 或宿主引用。');
}
function copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
function number(value: IrValue): number { if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('需要有限数值。'); return value; }
function boolean(value: IrValue): boolean { if (typeof value !== 'boolean') throw new Error('需要开关值。'); return value; }
function text(value: IrValue): string { if (typeof value !== 'string') throw new Error('需要文字值。'); return value; }

/** The validated handlers below are the only numeric execution path, including v1 version checks. */
const numericBindings = createValidatedNumericProfileBindings('preview-flow', numericNodeDefinitions, numericNodeDefinitions.map(definition => ({
  storedType: definition.storedType, definitionId: definition.id, contractVersion: definition.contractVersion, semanticVersion: definition.semanticVersion,
  handler: (read: (pin: string) => unknown, mode?: unknown) => evaluateBlueprintNumeric(definition.storedType, read, mode),
})));

export function createBlueprintIrVm(program: Program, host: BlueprintIrVmHost = {}) {
  const list: readonly LoweredBlueprintGraph[] = Array.isArray(program) ? program : 'blocks' in program ? [program as LoweredBlueprintGraph] : Object.values(program);
  const graphs = new Map(list.map(g => [g.graphId, g]));
  let frames: Frame[] = [], outputs: Values = {}, steps = 0, budget = host.maxSteps ?? 100000, nextFrameId = 1;
  let status: IrVmResult['status'] | 'running' = 'running', error: IrVmResult['error'];
  let sessionId = 'ir-vm', generation = 0, revision = 0, sequence = 0, elapsed = 0, taskHandle = '';
  let pageId: string | undefined, pageInstance: number | undefined;
  let waitingOn: IrContinuation['waitingOn'], breakpoints: BlueprintBreakpoint[] = [];
  let site: BlueprintDebugSite | undefined;
  let trace: BlueprintTraceEntry[] = [], pendingTrace: BlueprintTraceEntry[] = [], dropped = 0;
  let stepping: { action: 'stepInto' | 'stepOver' | 'stepOut'; depth: number } | undefined;
  let pauseRequested = false, skipCheckpoint: string | undefined;
  const getGraph = (id: string) => { const g = graphs.get(id); if (!g || g.diagnostics.length || g.irVersion !== 1) throw new Error(`蓝图不可执行：${id}`); return g; };
  const stack = (): BlueprintTraceFrame[] => frames.map((f, i) => ({ id: f.frameId, graphId: f.graphId, ...(i ? { parentId: frames[i - 1].frameId } : {}), ...(f.callNodeId ? { callNodeId: f.callNodeId } : {}), ...(pageId ? { pageId } : {}), ...(pageInstance !== undefined ? { pageInstance } : {}) }));
  const makePacket = (entries: BlueprintTraceEntry[] = pendingTrace.splice(0)): BlueprintDebugPacket => ({
    version: 1, sessionId, generation, revision: ++revision, acknowledgement: 0,
    phase: status === 'paused' ? 'paused' : stepping ? 'stepping' : 'running', reason: error?.message ?? status,
    ...(site ? { site: copy(site) } : {}), entries: copy(entries), dropped, invocations: nextFrameId - 1, breakpoints: copy(breakpoints),
  });
  const emit = (data: BlueprintTraceData, originId?: string) => {
    const f = frames.at(-1), g = f && graphs.get(f.graphId), source = originId ?? f?.currentOriginId;
    const origin = source && g?.originMap.byInstruction[source];
    const entry: BlueprintTraceEntry = { sequence: ++sequence, time: elapsed, stack: stack(), invocationId: f?.frameId,
      graphId: f?.graphId, nodeId: origin ? origin.authoringNodeId : undefined, taskHandle, ...data };
    if (typeof entry.value === 'string' && entry.value.length > 4000) { entry.value = entry.value.slice(0, 4000); entry.valueTruncated = true; }
    trace.push(entry); if (trace.length > 1600) { trace.shift(); dropped++; }
    pendingTrace.push(entry);
    if (pendingTrace.length === 128) { const packet = makePacket(); host.onDebugPacket?.(packet); }
  };
  const saved = (): IrContinuation => copy({
    version: 1, taskHandle, status: status === 'paused' ? 'running' : status, frames, outputs,
    steps, maxSteps: budget, nextFrameId, sessionId, generation, revision, sequence, elapsed,
    graphHashes: Object.fromEntries(list.map(g => [g.graphId, g.originMap.graphSemanticHash])),
    ...(pageId ? { pageId } : {}), ...(pageInstance !== undefined ? { pageInstance } : {}),
    ...(waitingOn ? { waitingOn } : {}), ...(error ? { error } : {}),
  }) as IrContinuation;
  const result = (): IrVmResult => {
    const packet = makePacket(host.onDebugPacket ? undefined : trace.slice(-128));
    if (!host.onDebugPacket) packet.dropped = Math.max(dropped, sequence - packet.entries.length);
    host.onDebugPacket?.(packet);
    return { status: status === 'running' ? 'failed' : status, outputs: copy(outputs), continuation: saved(), ...(error ? { error } : {}), debugPacket: packet };
  };
  const fail = (message: string, code = 'executionFailed', source?: IrDataOrigin): IrVmResult => {
    error = { code, message }; status = 'failed'; waitingOn = undefined; site = undefined;
    emit({ kind: 'stop', reason: message, ...(source && {
      sourceGraphId: source.sourceGraphId, sourceNodeId: source.sourceNodeId, sourcePinId: source.sourcePinId,
    }) });
    return result();
  };
  const charge = () => { if (++steps > budget) throw new Error('蓝图执行超过步骤预算。'); };
  const valueAt = (values: Values, key: string): IrValue => { if (!own(values, key)) throw new Error(`值尚未产生：${key}`); return values[key]; };
  const assertType = (value: IrValue, type?: IrDataType): IrValue => {
    if (!type || type === 'any' || type === 'exec') return value;
    if (type === 'number') number(value);
    else if (type === 'boolean') boolean(value);
    else if (type === 'uiTransform') { if (!isUiTransform(value)) throw new Error('界面变换字段超出有效范围。'); }
    else if (type === 'tableRow') {
      if (!value || typeof value !== 'object' || !('tableId' in value) || typeof value.tableId !== 'string' || !('rowId' in value) || typeof value.rowId !== 'string') throw new Error('需要数据行引用。');
    }
    else if (type === 'list') { if (!Array.isArray(value)) throw new Error('需要列表值。'); }
    else text(value);
    return value;
  };
  const evalExpr = (expr: IrExpr, frame: Frame): IrValue => {
    charge();
    const origin = expr.dataOrigin;
    let value: IrValue;
    try {
      value = assertType(jsonValue(evaluate(expr, frame)), expr.expectedType ?? ('dataType' in expr ? expr.dataType : undefined));
    } catch (error) {
      if (!origin || error instanceof IrExpressionError || !(error instanceof Error)) throw error;
      throw new IrExpressionError(error.message, origin);
    }
    if (origin) {
      const scalar = typeof value === 'object' ? JSON.stringify(value) : value;
      emit({ kind: 'output', graphId: origin.sourceGraphId, nodeId: origin.sourceNodeId, pinId: origin.sourcePinId, value: scalar ?? 'null', available: true });
      emit({ kind: 'input', ...origin, value: scalar ?? 'null', available: true });
    }
    return value;
  };
  const evaluate = (expr: IrExpr, frame: Frame): IrValue => {
    switch (expr.kind) {
      case 'const': return jsonValue(expr.value);
      case 'readLocal': return expr.fallback !== undefined && !own(frame.locals, expr.slot) ? jsonValue(expr.fallback) : valueAt(frame.locals, expr.slot);
      case 'readArg': return valueAt(frame.args, expr.inputId);
      case 'readState': {
        if (expr.scope === 'table' && expr.memberExpr) return jsonValue(host.readState?.('table', expr.key, evalExpr(expr.memberExpr, frame)));
        if (expr.memberExpr && expr.scope !== 'preference' || expr.pageExpr && expr.scope === 'preference') throw new Error('状态读取与作用域不匹配。');
        const key = expr.memberExpr ? `${expr.key}:${text(evalExpr(expr.memberExpr, frame))}` : expr.key;
        const page = expr.pageExpr && evalExpr(expr.pageExpr, frame);
        return expr.scope === 'call' ? valueAt(frame.state, key) : jsonValue(host.readState?.(expr.scope, key, page));
      }
      case 'unary': { const v = evalExpr(expr.operand, frame); if (expr.op === 'not') return !boolean(v); if (expr.op === 'negate') return -number(v); if (expr.op === 'integer') { const n = number(v); if (!Number.isInteger(n) || Math.abs(n) > 100000) throw new Error('循环边界需要范围内的整数。'); return n; } throw new Error(`未知一元操作：${expr.op}`); }
      case 'binary': {
        const a = evalExpr(expr.left, frame), b = evalExpr(expr.right, frame);
        switch (expr.op) {
          case 'eq': return a === b; case 'ne': case 'neq': return a !== b;
          case 'gt': return Number(a) > Number(b); case 'gte': return Number(a) >= Number(b); case 'lt': return Number(a) < Number(b); case 'lte': return Number(a) <= Number(b);
          case 'xor': return boolean(a) !== boolean(b);
        }
        const left = number(a), right = number(b); let value: number;
        switch (expr.op) {
          case 'add': case '+': value = left + right; break;
          case 'subtract': case 'sub': case '-': value = left - right; break;
          case 'multiply': case 'mul': case '*': value = left * right; break;
          case 'divide': case 'div': case '/': if (!right) throw new Error('除数不能为零。'); value = left / right; break;
          case 'modulo': case 'mod': case '%': if (!right) throw new Error('除数不能为零。'); value = left % right; break;
          case 'min': value = Math.min(left, right); break; case 'max': value = Math.max(left, right); break;
          default: throw new Error(`未知二元操作：${expr.op}`);
        }
        return jsonValue(value);
      }
      case 'callPureOp': {
        const type = expr.opId.replace(/^core\.numeric\./, ''), def = numericNodeDefinition(type);
        const binding = numericBindings.require(type, expr.semanticVersion as NumericSemanticVersion);
        if (!def || def.id !== expr.opId) throw new Error(`未知数值操作：${expr.opId}`);
        const pins = def.pins.filter(p => p.direction === 'input'); if (pins.length !== expr.args.length) throw new Error('数值操作参数数量不符。');
        // The handler requests declaration order, exactly once, and stops before later reads on invalid input.
        const outcome = binding.handler(pin => evalExpr(expr.args[pins.findIndex(p => p.id === pin)], frame), (expr.config as Record<string, IrValue> | undefined)?.mode ?? 'nearest');
        if (!outcome.ok) throw new Error(outcome.message); return outcome.value;
      }
      case 'lazyBranch': return evalExpr(boolean(evalExpr(expr.condExpr, frame)) ? expr.thenExpr : expr.elseExpr, frame);
      case 'selectByKey': { const key = assertType(evalExpr(expr.keyExpr, frame), expr.keyType); const id = JSON.stringify(key); return assertType(evalExpr(own(expr.cases, id) ? expr.cases[id] : expr.defaultExpr, frame), expr.valueType); }
      case 'formatText': { const format = text(evalExpr(expr.format, frame)), value = evalExpr(expr.value, frame); return format.replaceAll('{value}', typeof value === 'boolean' ? value ? 'True' : 'False' : String(value)); }
      case 'makeRecord': { const value = Object.fromEntries(Object.entries(expr.fields).map(([key, value]) => [key, evalExpr(value, frame)])); if (expr.schemaId === 'uiTransform' && !isUiTransform(value)) throw new Error('界面变换字段超出有效范围。'); return value; }
      case 'getField': { const record = evalExpr(expr.record, frame); if (!record || typeof record !== 'object' || Array.isArray(record) || !own(record, expr.field)) throw new Error('记录字段不存在。'); return (record as Values)[expr.field]; }
      default: throw new Error('未知 IR 表达式。');
    }
  };
  const move = (f: Frame, target: string) => { f.blockId = target; f.pc = 0; };
  const finishFrame = () => {
    const child = frames.pop()!;
    if (!frames.length) { outputs = child.outputs; status = 'completed'; return; }
    const parent = frames.at(-1)!;
    for (const [output, slot] of Object.entries(child.resultSlots ?? {})) parent.locals[slot] = jsonValue(child.outputs[output]);
    host.onCallFrame?.({ phase: 'return', invocationId: child.frameId, graphId: child.graphId, values: copy(child.outputs) });
  };
  const frameFor = (graphId: string, args: Values, entryId?: string): Frame => {
    const graph = getGraph(graphId), entry = entryId ? graph.entries.find(e => e.id === entryId) : graph.entries[0];
    if (!entry) throw new Error(`蓝图缺少执行入口：${graphId}`);
    const effectiveArgs = { ...copy(graph.inputDefaults ?? {}), ...args };
    for (const [key, type] of Object.entries(graph.inputTypes ?? {})) assertType(valueAt(effectiveArgs, key), type);
    return { frameId: nextFrameId++, graphId, blockId: entry.blockId, pc: 0, args: effectiveArgs, locals: {}, state: copy(graph.stateDefaults ?? {}), outputs: copy(graph.outputDefaults ?? {}), pendingSuccessors: [] };
  };
  const run = (): IrVmResult => {
    status = 'running'; site = undefined;
    try {
      while (frames.length) {
        charge(); const f = frames.at(-1)!, graph = getGraph(f.graphId), block = graph.blocks.find(b => b.id === f.blockId);
        if (!block) throw new Error(`基本块不存在：${f.blockId}`);
        if (f.pc >= block.statements.length) { const next = f.pendingSuccessors.pop(); if (next) { f.blockId = next.blockId; f.pc = next.pc; } else finishFrame(); continue; }
        const stmt = block.statements[f.pc];
        if (stmt.kind === 'checkpoint') {
          const origin = graph.originMap.byInstruction[stmt.originId]; if (!origin) throw new Error('检查点缺少来源映射。');
          const key = `${f.frameId}:${f.blockId}:${f.pc}`;
          const steppingStop = stepping && (stepping.action === 'stepInto' || stepping.action === 'stepOver' && frames.length <= stepping.depth || stepping.action === 'stepOut' && frames.length < stepping.depth);
          if (skipCheckpoint !== key && (pauseRequested || steppingStop || breakpoints.some(p => p.graphId === f.graphId && p.nodeId === origin.authoringNodeId))) {
            status = 'paused'; pauseRequested = false; stepping = undefined; skipCheckpoint = key;
            site = { graphId: f.graphId, nodeId: origin.authoringNodeId, invocationId: f.frameId, stack: stack(), taskHandle, entry: stmt.execPinId ?? origin.enteredExecPinId ?? '', ...(pageId ? { pageId } : {}), ...(pageInstance !== undefined ? { pageInstance } : {}) };
            return result();
          }
          skipCheckpoint = undefined; f.currentOriginId = stmt.originId;
        }
        f.pc++;
        switch (stmt.kind) {
          case 'checkpoint': { const o = graph.originMap.byInstruction[stmt.originId]; emit({ kind: o.authoringNodeType === 'event' ? 'event' : 'node', nodeId: o.authoringNodeId, reason: stmt.execPinId ?? o.enteredExecPinId ?? '' }); break; }
          case 'evalToLocal': f.locals[stmt.slot] = evalExpr(stmt.expr, f); break;
          case 'effect': {
            const args = stmt.args.map(e => evalExpr(e, f));
            if (stmt.effectId === 'setOutput') f.outputs[text(args[0])] = assertType(args[1], stmt.valueType ?? graph.outputTypes?.[text(args[0])]);
            else if (stmt.effectId === 'writeTable') {
              if (!host.writeTable || !stmt.resultSlot) throw new Error('当前环境不支持数据表事务。');
              f.locals[stmt.resultSlot] = host.writeTable(args[0]);
            }
            else if (stmt.effectId === 'setVariable' || stmt.effectId === 'writeState') {
              const scope = stmt.capabilityScope ?? text(args[0]); const offset = stmt.capabilityScope ? 0 : 1;
              const slot = text(args[offset]), value = assertType(args[offset + 1], stmt.valueType), member = args[offset + 2];
              const key = scope === 'preference' && member !== undefined ? `${slot}:${text(member)}` : slot;
              if (scope === 'call') f.state[key] = assertType(value, graph.stateTypes?.[key]); else { if (!host.writeState || host.writeState(scope, key, value, scope === 'preference' ? undefined : member) === false) throw new Error('宿主拒绝状态写入。'); }
              emit({ kind: 'write', scope: scope as BlueprintTraceData['scope'], variableId: key, value: typeof value === 'object' ? JSON.stringify(value) : value });
            } else {
              if (!host.effect) throw new Error(`不支持副作用：${stmt.effectId}`);
              const outcome = host.effect(stmt.effectId, args, stmt.capabilityScope);
              if (outcome === false) throw new Error(`不支持副作用：${stmt.effectId}`);
              if (outcome && typeof outcome === 'object') {
                if (outcome.suspend === 'time') {
                  if (!Number.isFinite(outcome.duration) || outcome.duration < 0) throw new Error('副作用等待时长无效。');
                  if (outcome.duration === 0) break;
                  waitingOn = { kind: 'time', token: `${taskHandle}:${f.frameId}:${steps}`, untilElapsed: outcome.duration };
                } else if (outcome.suspend === 'awaitTask') {
                  if (typeof outcome.token !== 'string' || !outcome.token || outcome.token.length > 240) throw new Error('副作用等待令牌无效。');
                  waitingOn = { kind: 'awaitTask', token: outcome.token };
                } else throw new Error('不支持的副作用挂起类型。');
                // The effect has executed; a restored frame resumes after it.
                status = 'waiting'; emit({ kind: 'wait', reason: waitingOn.kind }); return result();
              }
            }
            break;
          }
          case 'branch': { const decision = boolean(evalExpr(stmt.cond, f)); emit({ kind: 'branch', pinId: decision ? stmt.truePinId ?? 'true' : stmt.falsePinId ?? 'false', value: decision }, stmt.originId); move(f, decision ? stmt.trueTarget : stmt.falseTarget); break; }
          case 'switch': { const key = JSON.stringify(assertType(evalExpr(stmt.key, f), stmt.keyType)); const found = own(stmt.table, key); emit({ kind: 'branch', pinId: found ? stmt.casePinIds?.[key] : 'default' }); move(f, found ? stmt.table[key] : stmt.defaultTarget); break; }
          case 'jump': move(f, stmt.target); break;
          case 'pushSuccessors': for (const target of [...stmt.targets].reverse()) f.pendingSuccessors.push({ blockId: target, pc: 0 }); break;
          case 'callGraph': {
            if (frames.length >= Math.min(32, host.maxCallDepth ?? 32)) throw new Error('蓝图调用超过栈深度预算。');
            const args = Object.fromEntries(Object.entries(stmt.args).map(([key, expr]) => [key, evalExpr(expr, f)]));
            const child = frameFor(stmt.graphId, args); child.resultSlots = { ...stmt.resultSlots }; child.callNodeId = stmt.originId ? graph.originMap.byInstruction[stmt.originId]?.authoringNodeId : undefined;
            if (stmt.nextTarget) move(f, stmt.nextTarget);
            frames.push(child);
            host.onCallFrame?.({ phase: 'enter', invocationId: child.frameId, graphId: child.graphId, values: copy(child.args) });
            emit({ kind: 'enter' }); break;
          }
          case 'return': if (stmt.outputs) Object.assign(f.outputs, Object.fromEntries(Object.entries(stmt.outputs).map(([key, expr]) => [key, assertType(evalExpr(expr, f), graph.outputTypes?.[key])]))); emit({ kind: 'return' }); finishFrame(); break;
          case 'suspend': {
            const raw = stmt.payload && typeof stmt.payload === 'object' && 'kind' in stmt.payload ? evalExpr(stmt.payload as IrExpr, f) : stmt.payload;
            const duration = stmt.suspendKind === 'time' ? number(raw ?? 0) : 0; if (duration < 0) throw new Error('等待时长不能为负数。');
            if (stmt.resumeTarget) move(f, stmt.resumeTarget);
            waitingOn = { kind: stmt.suspendKind, token: `${taskHandle}:${f.frameId}:${steps}`, ...(stmt.suspendKind === 'time' ? { untilElapsed: duration } : {}) };
            status = 'waiting'; emit({ kind: 'wait', reason: stmt.suspendKind }); return result();
          }
          case 'fail': return fail(stmt.message, stmt.code);
          default: throw new Error('未知 IR 指令。');
        }
      }
      status = 'completed'; return result();
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error), 'executionFailed', error instanceof IrExpressionError ? error.origin : undefined);
    }
  };
  const start = (graphId: string, inputs: Readonly<Record<string, IrValue>> = {}, options: IrVmOptions = {}): IrVmResult => {
    frames = []; outputs = {}; error = undefined; waitingOn = undefined; trace = []; pendingTrace = []; dropped = 0; sequence = 0; steps = 0; elapsed = 0;
    nextFrameId = 1; sessionId = options.sessionId ?? 'ir-vm'; generation++; revision = 0; taskHandle = options.taskHandle ?? `${sessionId}:${generation}`;
    pageId = options.pageId; pageInstance = options.pageInstance; budget = options.maxSteps ?? host.maxSteps ?? 100000; breakpoints = [...options.breakpoints ?? []];
    stepping = undefined; pauseRequested = false; skipCheckpoint = undefined;
    try { if (!Number.isSafeInteger(budget) || budget < 1) throw new Error('步骤预算必须为正整数。'); frames.push(frameFor(graphId, jsonValue(inputs) as Values, options.entryId)); return run(); } catch (e) { return fail(String(e)); }
  };
  const resume = (continuation: IrContinuation, payload?: { elapsed?: number; cancelled?: boolean }): IrVmResult => {
    try {
      jsonValue(continuation); const c = copy(continuation) as Saved;
      if (c.version !== 1 || !['waiting', 'running', 'queued'].includes(c.status) || !Array.isArray(c.frames)) throw new Error('续执行数据无效或任务已终止。');
      const count = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
      if (!count(c.steps) || !count(c.maxSteps) || c.maxSteps < 1 || !count(c.nextFrameId) || c.nextFrameId < 1 || !count(c.generation) || !count(c.revision) || !count(c.sequence) || typeof c.sessionId !== 'string' || typeof c.taskHandle !== 'string' || typeof c.elapsed !== 'number' || !Number.isFinite(c.elapsed) || c.elapsed < 0 || c.frames.length > 32) throw new Error('续执行预算、会话或调用栈无效。');
      if (!c.graphHashes || typeof c.graphHashes !== 'object' || Object.entries(c.graphHashes).some(([id, hash]) => graphs.get(id)?.originMap.graphSemanticHash !== hash) || c.frames.some(frame => !own(c.graphHashes, frame.graphId))) throw new Error('续执行蓝图语义已变化，请重新开始。');
      const record = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
      for (const frame of c.frames) {
        const graph = getGraph(frame.graphId), block = graph.blocks.find(b => b.id === frame.blockId);
        if (!count(frame.frameId) || !count(frame.pc) || !block || frame.pc > block.statements.length || !record(frame.locals) || !record(frame.args) || !record(frame.outputs) || !record(frame.state) || !Array.isArray(frame.pendingSuccessors) || frame.pendingSuccessors.some(p => !count(p.pc) || !graph.blocks.some(b => b.id === p.blockId && p.pc <= b.statements.length))) throw new Error('续执行帧数据无效。');
      }
      if (c.waitingOn && (!['time','animation','awaitTask','interaction','confirm','story'].includes(c.waitingOn.kind) || typeof c.waitingOn.token !== 'string' || c.waitingOn.untilElapsed !== undefined && (!Number.isFinite(c.waitingOn.untilElapsed) || c.waitingOn.untilElapsed < 0))) throw new Error('续执行等待数据无效。');
      frames = c.frames; outputs = { ...c.outputs }; steps = c.steps; budget = c.maxSteps; nextFrameId = c.nextFrameId; sessionId = c.sessionId;
      generation = c.generation; revision = c.revision; sequence = c.sequence; elapsed = c.elapsed; taskHandle = c.taskHandle; pageId = c.pageId; pageInstance = c.pageInstance; waitingOn = c.waitingOn;
      trace = []; pendingTrace = []; dropped = sequence; error = undefined; site = undefined; stepping = undefined; skipCheckpoint = undefined;
      if (payload?.cancelled) { status = 'cancelled'; waitingOn = undefined; emit({ kind: 'stop', reason: 'cancelled' }); return result(); }
      if (waitingOn?.kind === 'time') {
        const remaining = waitingOn.untilElapsed ?? 0, delta = payload?.elapsed ?? remaining;
        if (!Number.isFinite(delta) || delta < 0) throw new Error('恢复等待时长无效。'); elapsed += Math.min(delta, remaining);
        if (delta < remaining) { waitingOn = { ...waitingOn, untilElapsed: remaining - delta }; status = 'waiting'; return result(); }
      }
      waitingOn = undefined; emit({ kind: 'resume' }); return run();
    } catch (e) { return fail(e instanceof Error ? e.message : String(e), 'invalidContinuation'); }
  };
  const stepDebug = (action: BlueprintDebugAction, points?: readonly BlueprintBreakpoint[]): IrVmResult => {
    if (action === 'breakpoints') { breakpoints = [...points ?? []]; return result(); }
    if (action === 'clear') { trace = []; pendingTrace = []; dropped = 0; return result(); }
    if (action === 'pause') { pauseRequested = true; return result(); }
    if (status !== 'paused') return result();
    if (action === 'stepInto' || action === 'stepOver' || action === 'stepOut') stepping = { action, depth: frames.length }; else stepping = undefined;
    return run();
  };
  return { start, resume, stepDebug };
}
