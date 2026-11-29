import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BlueprintGraph, Project } from '../core/model';
import { BehaviorScriptError, behaviorScriptPins, behaviorScriptProblem, compileBehaviorScript } from '../core/behavior-script';
import { inspectBehaviorScriptInterface } from '../core/behavior-script-interface';
import { componentV2DefinitionProblem } from '../core/component-v2-contract';
import { removeStaleComponentInputValues } from '../core/component-v2-authoring';
import { inspectBlueprintInterfaceChange } from '../core/blueprint-interface';
import { projectGraphs } from '../core/project-resources';
import { isUiActionModule, uiActionModuleProblem } from '../core/ui-action-module';
import { BlueprintNameField } from './BlueprintNaming';
import { UiBehaviorDefinitionFields } from './UiBehaviorDefinitionFields';
import { UiActionModuleFields } from './UiActionModuleFields';
import { TextCodeSurface } from './TextCodeSurface';
import type { CommitOptions } from './editor';
import './behavior-script.css';

function colorScriptLine(line: string): ReactNode {
  const pattern = /(\/\/.*|\/\*.*?(?:\*\/|$)|\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:export|function|if|else|return|const|let|for|true|false)\b|\b(?:number|string|boolean|component|asset|list|uiTransform|void)\b|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b|\b[A-Za-z_][A-Za-z_0-9]*(?=\s*\())/g;
  const output: ReactNode[] = [];
  let offset = 0;
  for (const match of line.matchAll(pattern)) {
    const token = match[0], index = match.index ?? 0;
    if (index > offset) output.push(line.slice(offset, index));
    const kind = token.startsWith('//') || token.startsWith('/*') || token === '*/' ? 'comment'
      : token.startsWith('"') || token.startsWith("'") ? 'string'
        : /^\d/.test(token) ? 'number'
          : /^(?:number|string|boolean|component|asset|list|uiTransform|void)$/.test(token) ? 'type'
            : /^(?:export|function|if|else|return|const|let|for|true|false)$/.test(token) ? 'keyword' : 'function';
    output.push(<span key={index} className={`behavior-code-token-${kind}`}>{token}</span>);
    offset = index + token.length;
  }
  output.push(line.slice(offset) || (line ? null : '\u200b'));
  return output;
}

function selectScriptLocation(input: HTMLTextAreaElement, lineNumber: number, column: number, mark: boolean) {
  const lines = input.value.split('\n');
  const lineIndex = Math.max(0, Math.min(lines.length - 1, lineNumber - 1));
  const line = lines[lineIndex];
  const lineStart = lines.slice(0, lineIndex).reduce((total, value) => total + value.length + 1, 0);
  const characters = Array.from(line), columnIndex = Math.max(0, column - 1);
  const before = characters.slice(0, columnIndex).join('');
  const character = characters[columnIndex];
  const offset = lineStart + before.length;
  input.focus();
  input.setSelectionRange(offset, offset + (mark ? character?.length ?? 0 : 0));
  const style = getComputedStyle(input), lineHeight = Number.parseFloat(style.lineHeight) || 22;
  const topPadding = Number.parseFloat(style.paddingTop) || 0;
  input.scrollTop = Math.max(0, topPadding + lineIndex * lineHeight - input.clientHeight / 2 + lineHeight);
  const measure = document.createElement('span');
  Object.assign(measure.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight, fontStyle: style.fontStyle, fontStretch: style.fontStretch, fontVariantLigatures: style.fontVariantLigatures, letterSpacing: style.letterSpacing, tabSize: style.tabSize });
  measure.textContent = before;
  document.body.append(measure);
  const textWidth = measure.getBoundingClientRect().width;
  measure.remove();
  const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
  input.scrollLeft = Math.max(0, paddingLeft + textWidth - input.clientWidth * .45);
  input.dispatchEvent(new Event('scroll'));
}

export function BehaviorScriptEditor({ project, graph, edit, commit }: { project: Project; graph: BlueprintGraph; edit: (label: string, change: (target: BlueprintGraph) => void) => boolean; commit: (label: string, change: (draft: Project) => void, options?: CommitOptions) => boolean }) {
  const upload = useRef<HTMLInputElement>(null), textarea = useRef<HTMLTextAreaElement>(null), identity = useRef(project.id + ':' + graph.id), mounted = useRef(true), sourceIdentity = useRef(graph.script!.source), uploadRequest = useRef(0);
  identity.current = project.id + ':' + graph.id;
  sourceIdentity.current = graph.script!.source;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [message, setMessage] = useState(''), [confirmSource, setConfirmSource] = useState<string>();
  const [impacts, setImpacts] = useState<string[]>([]);
  const source = graph.script!.source.replace(/\r\n?/g, '\n'), version = graph.script!.version;
  const [cursorLine, setCursorLine] = useState(1);
  const check = useMemo<{ program?: ReturnType<typeof compileBehaviorScript>; error?: unknown }>(() => {
    try { return { program: compileBehaviorScript(source, { version: graph.script!.version }) }; }
    catch (error) { return { error }; }
  }, [source, graph.script!.version]);
  const sourceError = check.error instanceof BehaviorScriptError ? check.error : undefined;
  const actionModule = isUiActionModule(graph);
  const problem = actionModule ? uiActionModuleProblem(graph) : behaviorScriptProblem(graph) ?? componentV2DefinitionProblem(graph);
  const focusError = (error: unknown) => {
    if (!(error instanceof BehaviorScriptError)) return;
    if (textarea.current) selectScriptLocation(textarea.current, error.line, error.column, true);
    setCursorLine(error.line);
  };
  const issues = useMemo(() => sourceError ? new Map([[sourceError.line, sourceError.message]]) : new Map<number, string>(), [sourceError]);
  const apply = () => {
    try {
      if (!check.program) throw check.error;
      const pins = behaviorScriptPins(check.program), interfacePlan = inspectBehaviorScriptInterface(graph, check.program), affected: string[] = [...interfacePlan.impacts], keys: string[] = [];
      if (graph.actionModule?.passOutputId && !pins.exposedOutputs.some(pin => pin.id === graph.actionModule?.passOutputId && pin.dataType === 'boolean')) throw new Error('原输出正在作为动作模块的放行条件。请先在属性中改为「正常完成即继续」，再同步新接口。');
      for (const [direction, previous, next] of [['input', graph.exposedInputs, pins.exposedInputs], ['output', graph.exposedOutputs, pins.exposedOutputs]] as const) for (const pin of previous) {
        const replacement = next.find(item => item.id === pin.id);
        if (replacement?.dataType === pin.dataType) continue;
        const plan = inspectBlueprintInterfaceChange(project, graph.id, replacement ? { kind: 'update', direction, pinId: pin.id, patch: { dataType: replacement.dataType, defaultValue: replacement.defaultValue } } : { kind: 'remove', direction, pinId: pin.id });
        affected.push(...plan.impacts.map(impact => impact.label + '：' + impact.message));
        keys.push(plan.confirmationKey);
      }
      const confirmation = JSON.stringify([source, keys, interfacePlan]);
      if (affected.length && confirmSource !== confirmation) { setImpacts([...new Set(affected)]); setConfirmSource(confirmation); setMessage('接口改变将影响以下调用。确认后应用，可撤销恢复。'); return; }
      let remainingProblem: string | undefined;
      if (commit('应用脚本函数接口', draft => {
        const target = projectGraphs(draft).find(item => item.id === graph.id);
        if (!target?.script || target.script.source.replace(/\r\n?/g, '\n') !== source) throw new Error('脚本或源码已变化，请重新检查接口。');
        const next = inspectBehaviorScriptInterface(target, check.program!);
        target.exposedInputs = next.exposedInputs;
        target.exposedOutputs = next.exposedOutputs;
        const pass = target.exposedOutputs.find(pin => pin.id === target.actionModule?.passOutputId);
        if (target.actionModule?.passOutputId && pass?.dataType !== 'boolean') throw new Error('动作模块的放行结果已变化，请重新检查并应用接口。');
        if (pass) delete pass.defaultValue;
        if (next.componentDefinition) target.componentDefinition = next.componentDefinition;
        removeStaleComponentInputValues(draft, target.id, next.exposedInputs.map(pin => pin.id));
        remainingProblem = isUiActionModule(target) ? uiActionModuleProblem(target) : behaviorScriptProblem(target) ?? componentV2DefinitionProblem(target);
      })) { setImpacts([]); setConfirmSource(undefined); setMessage(remainingProblem ? '函数接口已同步；' + remainingProblem : '检查通过，函数接口已同步。'); }
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); focusError(error); }
  };
  const importSource = async (file?: File) => {
    if (!file) return;
    const owner = identity.current, previousSource = sourceIdentity.current, request = ++uploadRequest.current;
    try {
      if (file.size > 131072) throw new Error('脚本文件不能超过 128 KB。');
      const text = await file.text(); compileBehaviorScript(text, { version: graph.script!.version });
      if (!mounted.current || owner !== identity.current || request !== uploadRequest.current) return;
      if (sourceIdentity.current !== previousSource) { setMessage('导入期间源码已修改，请重新选择文件。'); return; }
      if (edit('导入脚本源码', target => { target.script!.source = text; })) { setConfirmSource(undefined); setMessage('源码已导入，请检查并应用接口。'); }
    } catch (error) { if (mounted.current && owner === identity.current && request === uploadRequest.current) setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const exportSource = () => {
    const url = URL.createObjectURL(new Blob([graph.script!.source], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = graph.id + '.vns.ts'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return <section className="behavior-script-editor" aria-label="脚本实现">
    <div className="behavior-script-heading"><strong>{graph.name}</strong><div className="behavior-script-actions"><button className="small-button" onClick={() => upload.current?.click()}>导入源码</button><button className="small-button" onClick={exportSource}>导出源码</button><button className="primary" onClick={apply}>{confirmSource && impacts.length ? '确认更新接口' : '检查并应用接口'}</button><input ref={upload} type="file" accept=".ts,.txt" hidden onChange={event => { void importSource(event.target.files?.[0]); event.target.value = ''; }} /></div></div>
    <div className="behavior-script-layout"><div className="behavior-script-main">
    <div className="behavior-script-source-wrap">
      <TextCodeSurface source={source} inputRef={textarea} cursorLine={cursorLine} issues={issues} editorTheme renderLine={colorScriptLine} onLine={line => {
        const input = textarea.current;
        if (!input) return;
        selectScriptLocation(input, line, 1, false); setCursorLine(line);
      }}>
        <textarea ref={textarea} className="text-source-input behavior-script-input" aria-label="脚本源码" spellCheck={false} wrap="off" maxLength={32768} value={source}
          onSelect={event => setCursorLine(event.currentTarget.value.slice(0, event.currentTarget.selectionStart).split('\n').length)}
          onChange={event => { if (edit('编辑脚本源码', target => { target.script!.source = event.target.value; })) { setConfirmSource(undefined); setImpacts([]); setMessage(''); } }} />
      </TextCodeSurface>
    </div>
    <div className="behavior-script-status" role="status">{message || sourceError?.message || problem || '检查通过。输入名称是稳定接口标识，修改它会影响已有调用。'}{sourceError && <button className="text-button" onClick={() => focusError(sourceError)}>定位错误行</button>}</div>
    {actionModule && <p className="field-hint">动作模块脚本可返回一个类型化结果。选择布尔结果作为放行条件时，返回 false 将中止剩余步骤。要同时返回放行条件和其他结果，请使用蓝图实现。</p>}
    {!!impacts.length && <ul className="behavior-script-impacts">{impacts.map(impact => <li key={impact}>{impact}</li>)}</ul>}
    <details className="behavior-script-help"><summary>{version === 2 ? '脚本实现 v2 · 语法、能力与运行上限' : '脚本实现 v1 · 语法与运行限制'}</summary>
      {version === 2 ? <><p>支持多个具名事件函数（最多 32 个），每个函数最多 64 个输入。第一个函数声明组件全部公开字段，并决定默认公开返回接口；后续事件函数只能使用其中同名、同类型的输入子集，不能新增字段或改类型。字段类型：number、string、boolean、component、asset、list、uiTransform。单个函数最多 1024 个语法操作、32 层嵌套；每次 for 循环最多 256 次，单次同步执行最多 4096 步、蓝图调用最多嵌套 16 层；单次事务最多 1024 项修改或消息、1 MiB 数据。源码不超过 32,768 字符、4,096 个语法单元；列表最多 1,024 项。超限时整次写入取消。</p><p>支持 let 与重新赋值、if/else、有限次数 for、四则运算、比较、条件表达式和 round、floor、ceil、abs、min、max、clamp、String。列表用 listLength、listNumber、listString、listBoolean、listComponent、listAsset、listTransform、listWith、listAppend；界面变换用 transformNumber、transformWith。可读取声明的作品变量和组件私有状态，按能力声明写入作品变量、状态和具名消息，也可调用已声明的蓝图函数。作品变量不支持列表、界面变换及组件引用；{actionModule ? '动作模块的私有状态只在本次调用内有效。' : '组件私有状态随实例隔离并可随游戏存档恢复。'}</p><p>仍为同步受限沙盒，不提供任意 JavaScript/Python、文件、网络、系统 API 或逐帧更新。组件状态、变量、消息和蓝图调用需在组件能力中声明；写入通过一次事务原子提交。</p></>
        : <><p>一个具名函数；number、string、boolean、component 参数；const、if/else、return、四则运算、比较和条件表达式。最多 64 个输入、4096 个语法单元、1024 个语法操作，表达式与条件最多嵌套 32 层；源码不超过 32,768 字符。</p><p>数学函数：round、floor、ceil、abs、min、max、clamp；String 转文字。getText、getNumber 读取组件，setText、setNumber 修改组件。单次运行可读取多个组件，但只允许写入一个目标组件；等待和异步演出由蓝图实现。</p><p>输入和输出：{graph.exposedInputs.map(pin => pin.id + ': ' + pin.dataType).join('，') || '无'}；返回 {graph.exposedOutputs[0]?.dataType ?? 'void'}。导入和安装只读取源码。</p></>}
    </details>
    </div><aside className="behavior-script-properties" aria-label={actionModule ? '脚本动作模块属性' : '脚本组件属性'}>
      <BlueprintNameField project={project} graph={graph} mode="name" commit={(label, change) => commit(label, change) ? undefined : false} message={setMessage} />
      {actionModule ? <UiActionModuleFields project={project} graph={graph} commit={(label, change, options) => commit(label, change, options) ? undefined : false} /> : <UiBehaviorDefinitionFields project={project} graph={graph} commit={(label, change, options) => commit(label, change, options) ? undefined : false} />}
    </aside></div>
  </section>;
}
