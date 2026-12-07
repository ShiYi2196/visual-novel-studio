import { useEffect, useState } from 'react';
import { blueprintTypeNames } from '../core/blueprint';
import { componentBlueprintEventNames } from '../core/component-v2-blueprint';
import type { BlueprintGraph, Project } from '../core/model';
import { isUiActionModule, uiActionModuleInputPorts, uiActionModuleOutputPorts, uiActionModuleProblem, updateUiActionModule } from '../core/ui-action-module';
import { BlueprintMemberName, blueprintMemberNameProblem } from './BlueprintMembers';
import { ComponentDefinitionEditor } from './ComponentDefinitionEditor';
import { Field } from './components';
import type { Commit } from './editor';
import './ui-action-module.css';

export function UiActionModuleFields({ project, graph, commit }: { project: Project; graph: BlueprintGraph; commit: Commit }) {
  const [notice, setNotice] = useState('');
  const [description, setDescription] = useState(graph.description ?? '');
  const [category, setCategory] = useState(graph.actionModule?.category ?? '');
  useEffect(() => { setCategory(graph.actionModule?.category ?? ''); }, [graph.id, graph.actionModule?.category]);
  useEffect(() => { setDescription(graph.description ?? ''); }, [graph.id, graph.description]);
  if (!isUiActionModule(graph)) return null;
  const definition = graph.componentDefinition?.version === 2 ? graph.componentDefinition : undefined;
  const events = definition?.events ?? [], outputs = uiActionModuleOutputPorts(graph), passOutputs = outputs.filter(output => output.type === 'boolean');
  const scriptInputs = graph.script ? uiActionModuleInputPorts(graph) : [];
  const problem = uiActionModuleProblem(graph);
  const mutate = (label: string, edit: (draft: Project) => void) => {
    let issue: string | undefined;
    try {
      const changed = commit(label, draft => {
        try {
          if (draft.id !== project.id) throw new Error('作品已切换，请重新打开动作模块。');
          edit(draft);
        } catch (failure) { issue = failure instanceof Error ? failure.message : String(failure); throw failure; }
      }, { separate: true });
      setNotice(changed === false ? issue ?? '没有保存本次修改。' : '');
      return changed !== false;
    } catch (failure) { setNotice(failure instanceof Error ? failure.message : String(failure)); return false; }
  };
  return <section className="ui-action-module-fields" aria-label="按钮动作模块" data-ui-action-module={graph.id}>
    <header><strong>按钮动作模块</strong><small>{graph.script ? '脚本实现' : '蓝图实现'}</small></header>
    <Field label="菜单分类"><input aria-label="动作模块分类" maxLength={80} placeholder="自定义逻辑" value={category} onChange={event => setCategory(event.currentTarget.value)} onBlur={() => {
      if (category.trim() === (graph.actionModule.category ?? '')) return;
      if (!mutate('修改动作模块分类', draft => {
        const current = draft.blueprints.find(item => item.id === graph.id);
        if (current?.actionModule?.category !== graph.actionModule.category) throw new Error('分类已变化，请重新编辑。');
        updateUiActionModule(draft, graph.id, { category });
      })) setCategory(graph.actionModule.category ?? '');
    }} /></Field>
    <Field label="放行条件" hint="所选开关会清除原默认值，必须由本次执行明确返回。返回关闭会中止后续步骤；未返回或类型不符会报错。"><select aria-label="动作模块放行条件" value={graph.actionModule.passOutputId ?? ''} onChange={event => {
      const value = event.currentTarget.value;
      mutate('修改动作模块放行条件', draft => updateUiActionModule(draft, graph.id, { passOutputId: value || undefined }));
    }}>
      <option value="">正常完成即继续</option>
      {graph.actionModule.passOutputId && !passOutputs.some(output => output.id === graph.actionModule.passOutputId) && <option value={graph.actionModule.passOutputId} disabled>原放行结果已不可用</option>}
      {passOutputs.map(output => <option key={output.id} value={output.id}>{output.name} 开启时继续</option>)}
    </select></Field>
    {(events.length > 1 || graph.actionModule.eventId && !events.some(item => item.id === graph.actionModule.eventId)) && <Field label="动作入口"><select aria-label="动作模块执行入口" value={graph.actionModule.eventId ?? ''} onChange={event => {
      const value = event.currentTarget.value;
      mutate('修改动作模块执行入口', draft => updateUiActionModule(draft, graph.id, { eventId: value || undefined }));
    }}>
      <option value="">自动选择点击入口或首个事件</option>
      {graph.actionModule.eventId && !events.some(item => item.id === graph.actionModule.eventId) && <option value={graph.actionModule.eventId} disabled>原动作入口已不可用</option>}
      {events.map(item => <option key={item.id} value={item.id}>{item.id} · {componentBlueprintEventNames[item.event]}</option>)}
    </select></Field>}
    {!!outputs.length && <ul className="ui-action-module-outputs" aria-label="动作模块结果">{outputs.map(output => <li key={output.id}><span>{output.name}</span><small>{blueprintTypeNames[output.type]}</small></li>)}</ul>}
    {graph.script && !!(graph.exposedInputs.length || graph.exposedOutputs.length) && <details><summary>输入和结果设置</summary>
      {[...graph.exposedInputs, ...graph.exposedOutputs].map(pin => <Field key={`${pin.direction}-${pin.id}`} label={`${pin.direction === 'input' ? '输入' : '结果'} · ${pin.id}`}>
        <BlueprintMemberName value={pin.name} label={`${pin.direction === 'input' ? '输入' : '结果'} ${pin.id} 的显示名称`} problem={name => blueprintMemberNameProblem(name, pin.direction === 'input' ? graph.exposedInputs : graph.exposedOutputs, pin.id)} onCommit={name => mutate('修改动作模块端口名称', draft => {
          const current = draft.blueprints.find(item => item.id === graph.id);
          if (!isUiActionModule(current) || !current.script) throw new Error('动作模块已变化，请重新打开。');
          const pins = pin.direction === 'input' ? current.exposedInputs : current.exposedOutputs;
          const target = pins.find(item => item.id === pin.id && item.dataType === pin.dataType);
          const nameProblem = blueprintMemberNameProblem(name, pins, pin.id);
          if (!target || nameProblem) throw new Error(nameProblem ?? '端口已变化，请重新选择。');
          target.name = name;
        })} />
      </Field>)}
      {scriptInputs.filter(input => ['asset', 'component', 'object', 'variable'].includes(input.type)).map(input => <Field key={`required-${input.id}`} label={`${input.name}必填`} hint="有定义默认值时，调用可省略该实参。"><input type="checkbox" checked={input.required} onChange={event => {
        const required = event.currentTarget.checked;
        mutate('修改动作模块实参要求', draft => {
          const current = draft.blueprints.find(item => item.id === graph.id), pin = current?.exposedInputs.find(item => item.id === input.id);
          if (!isUiActionModule(current) || !current.script || !pin || pin.required !== input.required) throw new Error('动作模块输入已变化，请重新打开。');
          pin.required = required;
        });
      }} /></Field>)}
    </details>}
    <details><summary>动作模块说明</summary><Field label="显示在添加步骤菜单"><textarea aria-label="动作模块说明" rows={2} maxLength={4000} value={description} onChange={event => setDescription(event.currentTarget.value)} onBlur={() => {
      const value = description.trim();
      if (value === (graph.description ?? '')) return;
      if (!mutate('修改动作模块说明', draft => {
        const current = draft.blueprints.find(item => item.id === graph.id);
        if (!isUiActionModule(current) || current.description !== graph.description) throw new Error('动作模块说明已变化，请重新编辑。');
        if (value) current.description = value; else delete current.description;
      })) setDescription(graph.description ?? '');
    }} /></Field></details>
    {(notice || problem) && <p className="field-hint" role="alert">{notice || problem}</p>}
    {definition && <p className="field-hint">只有点击步骤会调用此模块。实例状态每次从初始值开始，定时和页面事件不会自动触发。</p>}
    {definition && <ComponentDefinitionEditor project={project} graph={graph} commit={commit} />}
  </section>;
}
