import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { makeId, maxBlueprintInputs, type BlueprintGraph, type BlueprintPin, type Project } from '../core/model';
import { blueprintNodeDefaults, blueprintPin } from '../core/blueprint';
import { compileBehaviorScript } from '../core/behavior-script';
import type { UiBehaviorDefinitionV2 } from '../core/behavior-script-schema';
import { componentBlueprintEventNames } from '../core/component-v2-blueprint';
import { componentFieldForPin, componentFieldPinType, componentFieldValueProblem } from '../core/component-v2-contract';
import { componentBlueprintTransactionProblem } from '../core/component-transaction-blueprint';
import { componentEventTypes, componentFieldSchema, componentFieldTypes, componentListItemTypes, componentStateSchema, type ComponentEvent, type ComponentField, type ComponentMessage, type ComponentState, type ComponentValue } from '../core/component-v2-schema';
import { requireProjectFormat, componentV2ProjectFormat } from '../core/project-format';
import { cloneData } from '../core/project-mutation';
import { isTimelineResource, projectGraphs } from '../core/project-resources';
import { uiBehaviorTargetKinds } from '../core/ui-behavior-definition';
import { uiComponentTargetLabels } from '../core/ui-component-targets';
import { componentNames, uiStageDisplayName } from '../core/ui-names';
import { componentMessageRemovalProblem, inspectComponentFieldRemoval, removeComponentEvent, removeComponentField, removeComponentMessage, removeComponentState, renameComponentEventId, renameComponentMessage, updateComponentEventKind } from '../core/component-v2-authoring';
import { Field } from './components';
import { componentEventLabels } from './component-event-labels';
import { NumberInput } from './NumberInput';
import { blueprintMemberNameProblem } from './BlueprintMembers';
import { ComponentFieldValueEditor, componentAssetKinds, componentFieldInitialValue, componentFieldNames } from './ComponentFieldValueEditor';
import type { Commit } from './editor';
import './component-v2-authoring.css';

const defaultPinType = (field: ComponentField): BlueprintPin['dataType'] => componentFieldPinType(field);
type ComponentGraph = BlueprintGraph & { componentDefinition: UiBehaviorDefinitionV2 };

function CommitName({ value, label, onCommit }: { value: string; label: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <input aria-label={label} value={draft} onChange={event => setDraft(event.currentTarget.value)} onBlur={() => { if (draft !== value) { setDraft(value); onCommit(draft.trim()); } }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} />;
}

export function ComponentDefinitionEditor({ project, graph, commit }: { project: Project; graph: BlueprintGraph; commit: Commit }) {
  const [notice, setNotice] = useState('');
  const [removeFieldId, setRemoveFieldId] = useState<string>();
  const [removeMessageName, setRemoveMessageName] = useState<string>();
  const definition = graph.componentDefinition?.version === 2 ? graph.componentDefinition : undefined;
  const fieldRemoval = useMemo(() => {
    if (graph.script || !definition || !removeFieldId || !graph.exposedInputs.some(pin => pin.id === removeFieldId)) return;
    try { return { plan: inspectComponentFieldRemoval(project, graph.id, removeFieldId) }; }
    catch (error) { return { problem: error instanceof Error ? error.message : String(error) }; }
  }, [project, graph, definition, removeFieldId]);
  const functions = useMemo(() => definition ? projectGraphs(project).filter(item => item.id !== graph.id && item.kind === 'function' && !item.native && !item.script && !item.componentDefinition && !item.uiPageId && !item.uiInstanceId && !item.performanceKind && !item.visualComposition && !item.compositionContainer && !isTimelineResource(item))
    .map(target => ({ target, problem: componentBlueprintTransactionProblem(project, target.id)?.message })) : [], [project, graph.id, definition]);
  if (!definition) return null;
  const eventContext = componentEventLabels(project, graph.id);
  const eventLabels = eventContext?.names;

  const mutate = (label: string, edit: (draft: Project, current: ComponentGraph) => void) => {
    try {
      let failure = '';
      const changed = commit(label, draft => {
        try {
          const current = projectGraphs(draft).find(item => item.id === graph.id);
          if (draft.id !== project.id || current?.componentDefinition?.version !== 2) throw new Error('组件定义已变化，请重新打开。');
          edit(draft, current as ComponentGraph);
          requireProjectFormat(draft, componentV2ProjectFormat);
        } catch (error) { failure = error instanceof Error ? error.message : String(error); throw error; }
      }, { separate: true });
      setNotice(changed === false ? failure || '没有保存本次修改。' : '');
      return changed !== false;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const fallbackField = (pin: BlueprintPin): ComponentField => pin.dataType === 'list' ? { type: 'list', itemType: 'string' } : { type: 'string' };
  const fieldEntries = graph.exposedInputs.map(pin => ({ pin, field: componentFieldForPin(graph, pin) ?? fallbackField(pin) }));
  const editField = (id: string, label: string, edit: (current: Project, graph: ComponentGraph, field: ComponentField) => void) => mutate(label, (draft, current) => {
    const pin = current.exposedInputs.find(item => item.id === id);
    if (!pin || current.componentDefinition?.version !== 2) throw new Error('组件字段已变化。');
    const fields = current.componentDefinition.fields ??= {};
    const field = cloneData(fields[id] ?? componentFieldForPin(current, pin) ?? fallbackField(pin));
    edit(draft, current, field);
    const parsed = componentFieldSchema.safeParse(field);
    if (!parsed.success) throw new Error(parsed.error.issues[0].message);
    const problem = field.defaultValue === undefined ? undefined : componentFieldValueProblem(field, field.defaultValue);
    if (problem) throw new Error(`字段默认值：${problem}`);
    fields[id] = field;
  });
  const events = definition.events ?? [], states = definition.state ?? [], messages = definition.messages ?? [];
  const subscribedMessages = messages.filter(message => definition.capabilities?.receives?.includes(message.name));
  const scriptImplementation = !!graph.script;
  const scriptFunctions = (() => {
    if (!graph.script) return [];
    try { return Object.keys(compileBehaviorScript(graph.script.source, { version: graph.script.version }).functions ?? {}); }
    catch { return []; }
  })();
  const componentChoices = uiComponentTargetLabels(project.ui.components).map(({ component, label }) => ({ id: component.id, name: label }));

  const addField = () => mutate('添加组件实例字段', (_draft, current) => {
    if (current.script) throw new Error('脚本组件字段由公开函数参数生成；请在脚本源码中编辑参数，再检查并应用字段变化。');
    if (current.exposedInputs.length >= maxBlueprintInputs) throw new Error(`组件最多 ${maxBlueprintInputs} 个字段。`);
    const index = current.exposedInputs.length + 1, id = makeId(`field_${index}`);
    current.exposedInputs.push(blueprintPin(id, `字段 ${index}`, 'input', 'string'));
    (current.componentDefinition!.fields ??= {})[id] = { type: 'string', defaultValue: '' };
  });
  const addEvent = () => mutate('添加组件事件', (_draft, current) => {
    const entries = current.componentDefinition!.events ??= [];
    if (entries.length >= 64) throw new Error('一个组件最多定义 64 个事件。');
    const event: ComponentEvent = { id: makeId(`event_${entries.length + 1}`), event: 'show' };
    if (current.script) event.scriptFunction = scriptFunctions[0] ?? 'on_event';
    else {
      if (current.nodes.length >= 512) throw new Error('蓝图最多 512 个节点。');
      const node = blueprintNodeDefaults('event', current.nodes.length);
      node.name = `组件事件开始 ${entries.length + 1}`;
      node.x = Math.max(80, ...current.nodes.map(item => item.x + 340));
      node.y = 80 + (entries.length % 5) * 180;
      current.nodes.push(node);
      event.entryNodeId = node.id;
    }
    entries.push(event);
  });
  const addState = () => mutate('添加组件实例状态', (_draft, current) => {
    const entries = current.componentDefinition!.state ??= [];
    if (entries.length >= 128) throw new Error('一个组件最多定义 128 个实例状态。');
    entries.push({ id: makeId(`state_${entries.length + 1}`), name: `状态 ${entries.length + 1}`, type: 'number', initial: 0 });
  });
  const addMessage = () => mutate('添加组件消息', (_draft, current) => {
    const entries = current.componentDefinition!.messages ??= [];
    if (entries.length >= 128) throw new Error('一个组件最多声明 128 条消息。');
    entries.push({ name: makeId(`message_${entries.length + 1}`), payloadType: 'string' });
  });
  const updateEvent = (id: string, edit: (event: ComponentEvent) => void) => mutate('修改组件事件', (_draft, current) => {
    const event = current.componentDefinition?.version === 2 ? current.componentDefinition.events?.find(item => item.id === id) : undefined;
    if (!event) throw new Error('组件事件已变化。');
    edit(event);
  });
  const updateState = (id: string, edit: (state: ComponentState) => void) => mutate('修改组件状态', (_draft, current) => {
    const state = current.componentDefinition?.version === 2 ? current.componentDefinition.state?.find(item => item.id === id) : undefined;
    if (!state) throw new Error('组件状态已变化。');
    edit(state);
  });
  const updateMessage = (name: string, edit: (message: ComponentMessage) => void) => mutate('修改组件消息', (_draft, current) => {
    const message = current.componentDefinition?.version === 2 ? current.componentDefinition.messages?.find(item => item.name === name) : undefined;
    if (!message) throw new Error('组件消息已变化。');
    edit(message);
  });
  const setCapability = (kind: 'emits' | 'receives' | 'functions', id: string, enabled: boolean) => mutate('修改组件能力', (_draft, current) => {
    if (!enabled && kind === 'receives' && current.componentDefinition.events?.some(event => event.message === id)) throw new Error('仍有组件事件订阅此消息，请先修改或删除对应事件。');
    const capabilities = current.componentDefinition!.capabilities ??= {};
    const entries = capabilities[kind] ??= [];
    if (enabled && !entries.includes(id)) entries.push(id);
    if (!enabled) capabilities[kind] = entries.filter(value => value !== id);
  });
  const setReferenceCapability = (kind: 'variables' | 'objects', id: string, access: 'read' | 'readWrite' | 'write' | '') => mutate('修改组件引用能力', (_draft, current) => {
    const capabilities = current.componentDefinition!.capabilities ??= {};
    if (kind === 'variables') {
      if (!access) capabilities.variables = capabilities.variables?.filter(item => item.fieldId !== id);
      else {
        if (access === 'write') throw new Error('作品变量能力只支持只读或读写。');
        const entries = capabilities.variables ??= [], prior = entries.find(item => item.fieldId === id);
        if (prior) prior.access = access;
        else entries.push({ fieldId: id, access });
      }
    } else if (!access) capabilities.objects = capabilities.objects?.filter(item => item.fieldId !== id);
    else {
      const entries = capabilities.objects ??= [], prior = entries.find(item => item.fieldId === id);
      const objectAccess = access === 'readWrite' ? 'write' : access;
      if (prior) prior.access = objectAccess;
      else entries.push({ fieldId: id, access: objectAccess });
    }
  });

  return <section className="component-v2-definition" aria-label="第二版组件定义">
    <header><strong>{eventContext ? '组件设置' : '组件契约'}</strong><span>{fieldEntries.length} 个字段 · {events.length} 个事件</span></header>
    <section className="component-v2-section" aria-label="组件实例字段">
      <header><strong>实例字段</strong>{!scriptImplementation && <button type="button" className="text-button" onClick={addField}><Plus size={14} />添加字段</button>}</header>
      {scriptImplementation && <p className="field-hint">脚本字段的标识和底层类型来自公开函数参数。请在脚本源码中新增、删除或改型，再检查并应用字段变化；这里仅编辑不改底层类型的面板语义。</p>}
      {fieldEntries.map(({ pin, field }) => {
        const valueFieldType = field.type === 'list' ? field.itemType : field.type;
        const choices = valueFieldType === 'variable' ? project.variables.filter(item => !field.variableType || item.type === field.variableType).map(item => ({ id: item.id, name: item.name }))
          : valueFieldType === 'object' ? componentChoices.filter(item => project.ui.components.some(component => component.id === item.id && component.objectRoot))
            : valueFieldType === 'component' ? componentChoices.filter(item => project.ui.components.some(component => component.id === item.id && !component.objectRoot)) : [];
        const removal = removeFieldId === pin.id ? fieldRemoval?.plan : undefined;
        const isInstanceReference = ['object', 'component', 'variable'].includes(valueFieldType ?? '');
        return <details className="component-v2-field" key={pin.id} data-component-definition-field={pin.id} open={!eventContext}>
          <summary>{pin.name} · {componentFieldNames[field.type]}</summary>
          {!scriptImplementation && <Field label="显示名称"><CommitName label="字段显示名称" value={pin.name} onCommit={value => mutate('修改组件字段名称', (_draft, current) => { const target = current.exposedInputs.find(item => item.id === pin.id); if (!target) throw new Error('组件字段已移除。'); const problem = blueprintMemberNameProblem(value, current.exposedInputs, pin.id); if (problem) throw new Error(problem); target.name = value; })} /></Field>}
          <Field label="字段类型"><select aria-label={`${pin.name}字段类型`} value={field.type} onChange={event => editField(pin.id, '修改组件字段类型', (_draft, current, target) => {
            const type = event.target.value as ComponentField['type'];
            const fieldPin = current.exposedInputs.find(item => item.id === pin.id)!;
            const dataType = defaultPinType({ type });
            if (current.script && dataType !== fieldPin.dataType) throw new Error('脚本组件的底层类型必须在源码中修改并应用。');
            if (current.componentDefinition?.routes?.[pin.id] && dataType !== 'component') throw new Error('请先解除此字段的页面功能，再修改字段类型。');
            const oldDefault = target.defaultValue ?? fieldPin.defaultValue;
            target.type = type;
            fieldPin.dataType = dataType;
            if (type === 'enum') target.options ??= [{ value: 'option_1', label: '选项 1' }];
            if (type === 'list') target.itemType ??= 'string';
            if (type !== 'enum') delete target.options;
            if (type !== 'list') { delete target.itemType; delete target.maxItems; }
            if (type !== 'asset') delete target.assetKind;
            if (type !== 'variable') { delete target.variableType; delete target.access; }
            if (type !== 'number') { delete target.min; delete target.max; delete target.step; }
            if (type !== 'object' && type !== 'component') delete target.targetKind;
            if (type === 'object' || type === 'component' || type === 'variable' || oldDefault !== undefined && componentFieldValueProblem(target, oldDefault)) { delete fieldPin.defaultValue; delete target.defaultValue; }
            if (type === 'list') delete fieldPin.defaultValue;
            const definition = current.componentDefinition;
            if (definition?.version === 2 && definition.capabilities) {
              if (type !== 'variable' && !(type === 'list' && target.itemType === 'variable')) definition.capabilities.variables = definition.capabilities.variables?.filter(item => item.fieldId !== pin.id);
              if (type !== 'object' && type !== 'component' && !(type === 'list' && ['object', 'component'].includes(target.itemType ?? ''))) definition.capabilities.objects = definition.capabilities.objects?.filter(item => item.fieldId !== pin.id);
            }
          })}>{componentFieldTypes.filter(type => !scriptImplementation || componentFieldPinType({ type } as ComponentField) === pin.dataType).map(type => <option key={type} value={type}>{componentFieldNames[type]}</option>)}</select></Field>
          {!scriptImplementation && <Field label="实例必填"><input type="checkbox" checked={pin.required} onChange={event => mutate('修改组件字段填写要求', (_draft, current) => { const target = current.exposedInputs.find(item => item.id === pin.id); if (target) target.required = event.currentTarget.checked; })} /></Field>}
          <Field label="说明"><textarea rows={2} maxLength={2000} value={field.description ?? ''} onChange={event => editField(pin.id, '修改字段说明', (_draft, _current, target) => { target.description = event.target.value || undefined; })} /></Field>
          <div className="component-v2-inline-fields"><Field label="分组"><input maxLength={120} value={field.group ?? ''} onChange={event => editField(pin.id, '修改字段分组', (_draft, _current, target) => { target.group = event.target.value || undefined; })} /></Field><Field label="同行宽度"><select value={field.width ?? 'full'} onChange={event => editField(pin.id, '修改同行宽度', (_draft, _current, target) => { target.width = event.target.value as ComponentField['width']; })}><option value="full">整行</option><option value="half">二分之一</option><option value="third">三分之一</option></select></Field></div>
          {field.type !== 'list' && !isInstanceReference && <Field label="定义默认值" hint={pin.required ? '没有定义默认值时，挂载实例必须填写。' : field.type === 'asset' ? '可选素材留空表示无素材。' : '留空时由字段类型提供默认值。'}><ComponentFieldValueEditor project={project} field={field} label={`${pin.name}默认值`} choices={choices} value={field.defaultValue ?? pin.defaultValue as ComponentValue | undefined} onChange={value => editField(pin.id, '修改字段默认值', (_draft, current, target) => { target.defaultValue = value; const source = current.exposedInputs.find(item => item.id === pin.id)!; source.defaultValue = value as BlueprintPin['defaultValue']; })} /></Field>}
          {isInstanceReference && <p className="field-hint">{pin.required ? '挂载实例必须填写此引用。' : '可选引用留空表示不指定目标，不授予访问权限。'}</p>}
          {field.type === 'list' && <><div className="component-v2-inline-fields"><Field label="每项类型"><select value={field.itemType ?? 'string'} onChange={event => editField(pin.id, '修改列表每项类型', (_draft, current, target) => { target.itemType = event.target.value as ComponentField['itemType']; delete target.defaultValue; if (target.itemType !== 'variable') { delete target.access; delete target.variableType; } if (target.itemType !== 'asset') delete target.assetKind; if (!['object', 'component'].includes(target.itemType ?? '')) delete target.targetKind; const capabilities = current.componentDefinition?.capabilities; if (capabilities && target.itemType !== 'variable') capabilities.variables = capabilities.variables?.filter(item => item.fieldId !== pin.id); if (capabilities && !['object', 'component'].includes(target.itemType ?? '')) capabilities.objects = capabilities.objects?.filter(item => item.fieldId !== pin.id); })}>{componentListItemTypes.map(type => <option key={type} value={type}>{componentFieldNames[type]}</option>)}</select></Field><Field label="最大项目数"><input type="number" min={0} max={1024} value={field.maxItems ?? 1024} onChange={event => editField(pin.id, '修改列表长度限制', (_draft, _current, target) => { const count = event.target.valueAsNumber; target.maxItems = Number.isFinite(count) ? count : undefined; })} /></Field></div>{!isInstanceReference && <Field label="定义默认列表" hint="仅接受固定值；列表默认值不会复制到全局蓝图常量。"><ComponentFieldValueEditor project={project} field={field} label={`${pin.name}列表默认值`} choices={choices} value={field.defaultValue} onChange={value => editField(pin.id, '修改列表默认值', (_draft, _current, target) => { target.defaultValue = value; })} /></Field>}</>}
          {field.type === 'number' && <div className="component-v2-inline-fields">{(['min', 'max', 'step'] as const).map(key => <Field key={key} label={key === 'min' ? '最小值' : key === 'max' ? '最大值' : '步进'}><input type="number" value={field[key] ?? ''} onChange={event => editField(pin.id, '修改数值范围', (_draft, _current, target) => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) target[key] = value; else delete target[key]; })} /></Field>)}</div>}
          {field.type === 'enum' && <fieldset><legend>选项</legend>{(field.options ?? []).map((option, index) => <div className="component-v2-inline-fields" key={index}><Field label={`选项 ${index + 1}`}><input value={option.value} onChange={event => editField(pin.id, '修改选项值', (_draft, _current, target) => { const items = [...target.options ?? []]; items[index] = { ...items[index], value: event.target.value }; target.options = items; })} /></Field><Field label="显示名称"><input value={option.label} onChange={event => editField(pin.id, '修改选项名称', (_draft, _current, target) => { const items = [...target.options ?? []]; items[index] = { ...items[index], label: event.target.value }; target.options = items; })} /></Field><button type="button" aria-label="删除选项" onClick={() => editField(pin.id, '删除选项', (_draft, _current, target) => { target.options = target.options?.filter((_, item) => item !== index); if (!target.options?.length) delete target.options; })}><Trash2 size={13} /></button></div>)}<button type="button" className="small-button" onClick={() => editField(pin.id, '添加选项', (_draft, _current, target) => { target.options = [...target.options ?? [], { value: `option_${(target.options?.length ?? 0) + 1}`, label: `选项 ${(target.options?.length ?? 0) + 1}` }]; })}>添加选项</button></fieldset>}
          {valueFieldType === 'asset' && <Field label="素材类型"><select value={field.assetKind ?? ''} onChange={event => editField(pin.id, '修改素材种类', (_draft, _current, target) => { target.assetKind = (event.target.value || undefined) as ComponentField['assetKind']; })}><option value="">不限制</option>{Object.entries(componentAssetKinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>}
          {valueFieldType === 'variable' && <><Field label="变量类型"><select value={field.variableType ?? ''} onChange={event => editField(pin.id, '修改变量类型限制', (_draft, _current, target) => { target.variableType = (event.target.value || undefined) as ComponentField['variableType']; })}><option value="">不限制</option>{(['string', 'number', 'boolean', 'asset'] as const).map(type => <option key={type} value={type}>{componentFieldNames[type]}</option>)}</select></Field><Field label="默认访问权限"><select value={field.access ?? 'read'} onChange={event => editField(pin.id, '修改变量默认权限', (_draft, _current, target) => { target.access = event.target.value as ComponentField['access']; })}><option value="read">只读</option><option value="readWrite">读写</option></select></Field></>}
          {valueFieldType === 'object' || valueFieldType === 'component' ? <Field label="目标类型"><select value={field.targetKind ?? ''} onChange={event => editField(pin.id, '修改目标类型', (_draft, _current, target) => { target.targetKind = event.target.value || undefined; })}><option value="">不限制</option>{uiBehaviorTargetKinds.map(kind => <option key={kind} value={kind}>{kind === 'stageDisplay' ? uiStageDisplayName : componentNames[kind]}</option>)}</select></Field> : null}
          {fieldEntries.length > 1 && <details><summary>条件显示</summary><Field label="依赖字段"><select value={field.visibleWhen?.fieldId ?? ''} onChange={event => editField(pin.id, '修改字段条件显示', (_draft, _current, target) => {
            const id = event.target.value, condition = fieldEntries.find(item => item.pin.id === id);
            if (condition) {
              const initial = condition.field.defaultValue ?? condition.pin.defaultValue ?? componentFieldInitialValue(condition.field);
              const equals = target.visibleWhen?.equals;
              const valid = condition.field.type === 'boolean' ? typeof equals === 'boolean' : condition.field.type === 'number' ? typeof equals === 'number' : typeof equals === 'string';
              target.visibleWhen = { fieldId: id, equals: valid ? equals as string | number | boolean : initial !== undefined ? initial as string | number | boolean : '' };
            } else delete target.visibleWhen;
          })}><option value="">始终显示</option>{fieldEntries.filter(item => item.pin.id !== pin.id && ['string', 'number', 'boolean', 'enum', 'color', 'asset', 'variable'].includes(item.field.type)).map(item => <option key={item.pin.id} value={item.pin.id}>{item.pin.name}</option>)}</select></Field>{field.visibleWhen && (() => {
            const condition = fieldEntries.find(item => item.pin.id === field.visibleWhen!.fieldId);
            if (!condition) return <small>依赖字段已删除，请重新选择。</small>;
            const choices = condition.field.type === 'enum' ? condition.field.options?.map(option => ({ id: option.value, name: option.label })) ?? []
              : condition.field.type === 'asset' ? project.assets.filter(asset => !condition.field.assetKind || asset.kind === condition.field.assetKind).map(asset => ({ id: asset.id, name: asset.name }))
                : condition.field.type === 'variable' ? project.variables.filter(variable => !condition.field.variableType || variable.type === condition.field.variableType).map(variable => ({ id: variable.id, name: variable.name })) : [];
            return <Field label="等于"><ComponentFieldValueEditor project={project} field={condition.field} label={`${condition.pin.name}条件值`} value={field.visibleWhen.equals} choices={choices} allowEmpty={false} onChange={value => { if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') editField(pin.id, '修改字段条件值', (_draft, _current, target) => { if (target.visibleWhen) target.visibleWhen.equals = value; }); }} /></Field>;
          })()}</details>}
          {!scriptImplementation && <div className="component-v2-field-remove"><button type="button" className="text-button" aria-label={`删除组件字段 ${pin.name}`} onClick={() => setRemoveFieldId(removeFieldId === pin.id ? undefined : pin.id)}><Trash2 size={13} />{removeFieldId === pin.id ? '收起字段删除' : '删除字段…'}</button>
            {removal && <div className="component-v2-impact" data-component-field-removal={pin.id}><strong>删除影响</strong><ul>
              <li>{removal.mounts.length} 个组件实例的已填字段值会清除。</li>
              <li>{removal.conditions.length} 个字段的条件显示会改为始终显示。</li>
              {(removal.clearsRoute || removal.clearsTarget || removal.clearsCapability) && <li>关联的页面功能、类型筛选和能力授权会清除。</li>}
              {removal.nodes.map(node => <li key={node.id}>蓝图节点“{node.name}”仍使用此字段，需先在蓝图中重新绑定或删除。</li>)}
              {removal.calls.impacts.filter(impact => impact.kind === 'removedLink' || impact.kind === 'removedValue' && !impact.key.includes(':behavior:')).map(impact => <li key={impact.key}>{impact.label}：{impact.message}</li>)}
            </ul><button type="button" className="small-button" disabled={removal.nodes.length > 0} onClick={() => {
              if (mutate('删除组件实例字段', (draft, current) => removeComponentField(draft, current.id, pin.id, removal.confirmationKey))) setRemoveFieldId(undefined);
            }}>确认删除字段</button></div>}
            {removeFieldId === pin.id && fieldRemoval?.problem && <p role="alert">无法检查删除影响：{fieldRemoval.problem}</p>}
          </div>}
        </details>;
      })}
    </section>
    <section className="component-v2-section" aria-label="组件多事件"><header><strong>事件</strong><button type="button" className="text-button" onClick={addEvent}><Plus size={14} />添加事件</button></header>
      {eventContext && events.some(event => event.event === 'show' || event.event === 'hide') && <small>{eventContext.hint}</small>}
      {events.map(event => <fieldset key={event.id} className="component-v2-event"><legend>{eventLabels?.[event.event] ?? event.id}</legend>
        {event.event === 'timer' && <Field label="间隔秒数"><NumberInput min="0.01" max="86400" step="0.01" value={event.intervalSeconds ?? 1} onChange={inputEvent => { const value = inputEvent.target.valueAsNumber; updateEvent(event.id, current => { current.intervalSeconds = value; }); }} /></Field>}
        <Field label="事件标识"><CommitName label={`${event.id}事件标识`} value={event.id} onCommit={value => mutate('重命名组件事件', (draft, current) => { renameComponentEventId(draft, current.id, event.id, value); })} /></Field>
        <Field label="触发时机" hint={!subscribedMessages.length ? '要添加消息事件，先声明消息并勾选“允许订阅”。' : undefined}><select value={event.event} onChange={inputEvent => mutate('修改组件事件触发时机', (draft, current) => updateComponentEventKind(draft, current.id, event.id, inputEvent.target.value as ComponentEvent['event']))}>{componentEventTypes.map(type => <option key={type} value={type} disabled={!!eventLabels && !eventLabels[type] || type === 'message' && !subscribedMessages.length}>{eventLabels?.[type] ?? componentBlueprintEventNames[type]}</option>)}</select></Field>
        {graph.script ? <Field label="执行函数"><select value={event.scriptFunction ?? ''} onChange={inputEvent => updateEvent(event.id, current => { current.scriptFunction = inputEvent.target.value || undefined; })}><option value="">选择脚本函数</option>{scriptFunctions.map(name => <option key={name} value={name}>{name}</option>)}</select></Field>
          : <Field label="蓝图入口"><select value={event.entryNodeId ?? ''} onChange={inputEvent => updateEvent(event.id, current => { current.entryNodeId = inputEvent.target.value || undefined; })}><option value="">选择事件开始节点</option>{graph.nodes.filter(node => node.type === 'event').map(node => <option key={node.id} value={node.id}>{node.name} · {node.id}</option>)}</select></Field>}
        {event.event === 'message' && <Field label="订阅消息"><select value={event.message ?? ''} onChange={inputEvent => updateEvent(event.id, current => { current.message = inputEvent.target.value; })}><option value="" disabled>选择消息</option>{event.message && !subscribedMessages.some(message => message.name === event.message) && <option value={event.message} disabled>{event.message}（未授权订阅）</option>}{subscribedMessages.map(message => <option key={message.name} value={message.name}>{message.name}</option>)}</select></Field>}
        <button type="button" className="text-button" disabled={events.length <= 1} title={events.length <= 1 ? '至少保留一个组件事件。' : undefined} onClick={() => mutate('删除组件事件', (draft, current) => removeComponentEvent(draft, current.id, event.id))}><Trash2 size={13} />删除事件</button>
      </fieldset>)}
    </section>
    <section className="component-v2-section" aria-label="组件私有状态"><header><strong>实例私有状态</strong><button type="button" className="text-button" onClick={addState}><Plus size={14} />添加状态</button></header>
      {states.map(state => <fieldset key={state.id} className="component-v2-state"><legend>{state.name}</legend>
        <Field label="标识"><input value={state.id} readOnly aria-label={`${state.name}稳定标识`} /><small>稳定引用，创建后固定。</small></Field>
        <Field label="名称"><CommitName label="状态显示名称" value={state.name} onCommit={value => updateState(state.id, current => { if (!value || value.length > 120) throw new Error('状态名称需为 1–120 字。'); current.name = value; })} /></Field>
        <Field label="值类型"><select value={state.type} onChange={event => updateState(state.id, current => { current.type = event.target.value as ComponentState['type']; current.initial = current.type === 'number' ? 0 : current.type === 'boolean' ? false : current.type === 'uiTransform' ? {} : ''; if (current.type === 'list') { current.initial = []; current.itemType = 'string'; } else delete current.itemType; })}><option value="string">文字</option><option value="number">数值</option><option value="boolean">开关</option><option value="list">列表</option><option value="uiTransform">界面变换</option></select></Field>
        {state.type === 'list' && <Field label="每项类型"><select value={state.itemType ?? 'string'} onChange={event => updateState(state.id, current => { current.itemType = event.target.value as ComponentState['itemType']; current.initial = []; })}><option value="string">文字</option><option value="number">数值</option><option value="boolean">开关</option><option value="uiTransform">界面变换</option></select></Field>}
        <Field label="初始值"><ComponentFieldValueEditor project={project} label={`${state.name}初始值`} field={state.type === 'list' ? { type: 'list', itemType: state.itemType ?? 'string', maxItems: 1024 } : { type: state.type }} value={state.initial} choices={componentChoices} allowEmpty={false} onChange={value => updateState(state.id, current => { const parsed = componentStateSchema.safeParse({ ...current, initial: value }); if (!parsed.success) throw new Error('初始值与状态类型不匹配。'); current.initial = value as ComponentState['initial']; })} /></Field>
        <button type="button" className="text-button" onClick={() => mutate('删除实例状态', (draft, current) => removeComponentState(draft, current.id, state.id))}><Trash2 size={13} />删除状态</button>
      </fieldset>)}
    </section>
    <section className="component-v2-section" aria-label="组件消息和能力"><header><strong>具名消息和能力</strong><button type="button" className="text-button" onClick={addMessage}><Plus size={14} />添加消息</button></header>
      {messages.map(message => {
        const confirmRemoval = removeMessageName === message.name;
        const removalProblem = confirmRemoval ? componentMessageRemovalProblem(project, graph.id, message.name) : undefined;
        return <fieldset key={message.name} className="component-v2-message"><legend>{message.name}</legend>
        <Field label="名称"><CommitName label={`${message.name}消息名称`} value={message.name} onCommit={value => mutate('重命名组件消息', (draft, current) => { renameComponentMessage(draft, current.id, message.name, value); })} /></Field>
        <Field label="载荷类型"><select value={message.payloadType ?? ''} onChange={event => updateMessage(message.name, current => { current.payloadType = (event.target.value || undefined) as ComponentMessage['payloadType']; })}><option value="">无载荷</option>{(['string', 'number', 'boolean', 'asset', 'component', 'uiTransform', 'list'] as const).map(type => <option key={type} value={type}>{componentFieldNames[type]}</option>)}</select></Field>
        <Field label="说明"><input value={message.description ?? ''} onChange={event => updateMessage(message.name, current => { current.description = event.target.value || undefined; })} /></Field>
        <div className="component-v2-message-actions">
          {(['emits', 'receives'] as const).map(kind => <label key={kind}><input type="checkbox" checked={definition.capabilities?.[kind]?.includes(message.name) ?? false} onChange={event => setCapability(kind, message.name, event.target.checked)} />{kind === 'emits' ? '允许发送' : '允许订阅'}</label>)}
          <button type="button" className="text-button" onClick={() => setRemoveMessageName(confirmRemoval ? undefined : message.name)}><Trash2 size={13} />{confirmRemoval ? '收起消息删除' : '删除消息…'}</button>
        </div>
        {confirmRemoval && <div className="component-v2-impact" data-component-message-removal={message.name}><p role="status">{removalProblem ?? '删除此消息及组件中对应的发送／订阅能力。可一次撤销。'}</p><button type="button" className="small-button" disabled={!!removalProblem} onClick={() => {
          if (mutate('删除组件消息', (draft, current) => removeComponentMessage(draft, current.id, message.name))) setRemoveMessageName(undefined);
        }}>确认删除消息</button></div>}
      </fieldset>; })}
      <details><summary>能力声明</summary><p className="field-hint">明确声明脚本或组件操作作品变量、界面对象和函数的权限。</p>
        {fieldEntries.filter(item => item.field.type === 'variable' || item.field.type === 'list' && item.field.itemType === 'variable').map(({ pin, field }) => { const selected = definition.capabilities?.variables?.find(item => item.fieldId === pin.id); return <Field key={pin.id} label={`变量 · ${pin.name}`}><select value={selected?.access ?? ''} onChange={event => setReferenceCapability('variables', pin.id, event.target.value as 'read' | 'readWrite' | '')}><option value="">不使用</option><option value="read">只读</option><option value="readWrite" disabled={field.access !== 'readWrite'}>读写</option></select></Field>; })}
        {fieldEntries.filter(item => ['object', 'component'].includes(item.field.type) || item.field.type === 'list' && ['object', 'component'].includes(item.field.itemType ?? '')).map(({ pin }) => { const selected = definition.capabilities?.objects?.find(item => item.fieldId === pin.id); return <Field key={pin.id} label={`对象 · ${pin.name}`}><select value={selected?.access ?? ''} onChange={event => setReferenceCapability('objects', pin.id, event.target.value as 'read' | 'write' | '')}><option value="">不使用</option><option value="read">只读</option><option value="write">修改</option></select></Field>; })}
        {functions.map(({ target, problem }) => { const selected = definition.capabilities?.functions?.includes(target.id) ?? false; return <label key={target.id} title={problem}><input type="checkbox" checked={selected} disabled={!!problem && !selected} onChange={event => setCapability('functions', target.id, event.target.checked)} />允许调用：{target.name}{problem && <small className="field-hint">{problem}</small>}</label>; })}
      </details>
    </section>
    {notice && <p role="alert" className="field-hint">{notice}</p>}
  </section>;
}
