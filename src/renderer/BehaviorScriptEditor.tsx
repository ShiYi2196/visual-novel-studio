import { useEffect, useRef, useState } from 'react';
import type { BlueprintGraph, BlueprintPin, Project } from '../core/model';
import { BehaviorScriptError, behaviorScriptPins, behaviorScriptProblem, compileBehaviorScript } from '../core/behavior-script';
import { inspectBlueprintInterfaceChange } from '../core/blueprint-interface';
import { BlueprintNameField } from './BlueprintNaming';
import { UiBehaviorDefinitionFields } from './UiBehaviorDefinitionFields';
import './behavior-script.css';

export function BehaviorScriptEditor({ project, graph, edit, commit }: { project: Project; graph: BlueprintGraph; edit: (label: string, change: (target: BlueprintGraph) => void) => boolean; commit: (label: string, change: (draft: Project) => void) => boolean }) {
  const upload = useRef<HTMLInputElement>(null), textarea = useRef<HTMLTextAreaElement>(null), identity = useRef(project.id + ':' + graph.id), mounted = useRef(true), sourceIdentity = useRef(graph.script!.source), uploadRequest = useRef(0);
  identity.current = project.id + ':' + graph.id;
  sourceIdentity.current = graph.script!.source;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [message, setMessage] = useState(''), [confirmSource, setConfirmSource] = useState<string>();
  const [impacts, setImpacts] = useState<string[]>([]);
  const source = graph.script!.source, problem = behaviorScriptProblem(graph);
  const focusError = (error: unknown) => {
    if (!(error instanceof BehaviorScriptError) || !textarea.current) return;
    const lines = source.split('\n'), offset = lines.slice(0, error.line - 1).reduce((total, line) => total + line.length + 1, 0) + error.column - 1;
    textarea.current.focus(); textarea.current.setSelectionRange(offset, Math.min(source.length, offset + 1));
    textarea.current.scrollTop = Math.max(0, (error.line - 3) * 24.5);
  };
  const apply = () => {
    try {
      const program = compileBehaviorScript(source), pins = behaviorScriptPins(program), affected: string[] = [], keys: string[] = [];
      for (const [direction, previous, next] of [['input', graph.exposedInputs, pins.exposedInputs], ['output', graph.exposedOutputs, pins.exposedOutputs]] as const) for (const pin of previous) {
        const replacement = next.find(item => item.id === pin.id);
        if (replacement?.dataType === pin.dataType) continue;
        const plan = inspectBlueprintInterfaceChange(project, graph.id, replacement ? { kind: 'update', direction, pinId: pin.id, patch: { dataType: replacement.dataType, defaultValue: replacement.defaultValue } } : { kind: 'remove', direction, pinId: pin.id });
        affected.push(...plan.impacts.map(impact => impact.label + '：' + impact.message));
        keys.push(plan.confirmationKey);
      }
      const confirmation = JSON.stringify([source, keys]);
      if (affected.length && confirmSource !== confirmation) { setImpacts([...new Set(affected)]); setConfirmSource(confirmation); setMessage('接口改变将影响以下调用。确认后应用，可撤销恢复。'); return; }
      const retain = (next: BlueprintPin[], previous: BlueprintPin[]) => next.map(pin => { const old = previous.find(item => item.id === pin.id && item.dataType === pin.dataType); return old ? { ...pin, name: old.name, description: old.description, defaultValue: old.defaultValue, required: old.required } : pin; });
      if (edit('应用脚本函数接口', target => { target.exposedInputs = retain(pins.exposedInputs, target.exposedInputs); target.exposedOutputs = retain(pins.exposedOutputs, target.exposedOutputs); })) { setImpacts([]); setConfirmSource(undefined); setMessage('检查通过，函数接口已同步。'); }
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); focusError(error); }
  };
  const importSource = async (file?: File) => {
    if (!file) return;
    const owner = identity.current, previousSource = sourceIdentity.current, request = ++uploadRequest.current;
    try {
      if (file.size > 131072) throw new Error('脚本文件不能超过 128 KB。');
      const text = await file.text(); compileBehaviorScript(text);
      if (!mounted.current || owner !== identity.current || request !== uploadRequest.current) return;
      if (sourceIdentity.current !== previousSource) { setMessage('导入期间源码已修改，请重新选择文件。'); return; }
      if (edit('导入脚本源码', target => { target.script!.source = text; })) { setConfirmSource(undefined); setMessage('源码已导入，请检查并应用接口。'); }
    } catch (error) { if (mounted.current && owner === identity.current && request === uploadRequest.current) setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const exportSource = () => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = graph.id + '.vns.ts'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return <section className="behavior-script-editor" aria-label="脚本编辑器">
    <div className="behavior-script-heading"><strong>{graph.name}</strong><div className="behavior-script-actions"><button className="small-button" onClick={() => upload.current?.click()}>导入源码</button><button className="small-button" onClick={exportSource}>导出源码</button><button className="primary-button" onClick={apply}>{confirmSource && impacts.length ? '确认更新接口' : '检查并应用接口'}</button><input ref={upload} type="file" accept=".ts,.txt" hidden onChange={event => { void importSource(event.target.files?.[0]); event.target.value = ''; }} /></div></div>
    <BlueprintNameField project={project} graph={graph} mode="name" commit={(label, change) => commit(label, change) ? undefined : false} message={setMessage} />
    <UiBehaviorDefinitionFields project={project} graph={graph} commit={commit} />
    <textarea ref={textarea} className="behavior-script-source" aria-label="脚本源码" spellCheck={false} maxLength={32768} value={source} onChange={event => { if (edit('编辑脚本源码', target => { target.script!.source = event.target.value; })) { setConfirmSource(undefined); setImpacts([]); setMessage(''); } }} />
    <div className="behavior-script-status" role="status">{message || (problem ? problem : '检查通过。输入名称是稳定接口标识，修改它会影响已有调用。')}{problem && <button className="text-button" onClick={() => { try { compileBehaviorScript(source); } catch (error) { focusError(error); } }}>定位错误行</button>}</div>
    {!!impacts.length && <ul className="behavior-script-impacts">{impacts.map(impact => <li key={impact}>{impact}</li>)}</ul>}
    <details><summary>支持的语法和组件操作</summary><p>一个具名函数；number、string、boolean、component 参数；const、if/else、return、四则运算、比较和条件表达式。数学函数：round、floor、ceil、abs、min、max、clamp；String 转文字。round 的半值向正方向取整。</p><p>getText、getNumber 读取组件；setText、setNumber 修改组件。一次调用可读取多个组件，只能写入一个目标组件；全部计算和属性检查通过后一次提交。组件引用通过输入传入，同页实例独立。等待、循环和异步演出继续使用蓝图。导入和安装只读取源码。</p><p>输入：{graph.exposedInputs.map(pin => pin.id + ': ' + pin.dataType).join('，') || '无'}；输出：{graph.exposedOutputs[0]?.dataType ?? 'void'}。</p></details>
  </section>;
}
