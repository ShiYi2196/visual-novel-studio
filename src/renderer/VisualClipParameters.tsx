import { useMemo } from 'react';
import { SharedColorInput } from './SharedColorPicker';
import { Link2, RotateCcw } from 'lucide-react';
import { blueprintOutputLabel } from '../core/blueprint';
import type { BlueprintGraph, Project, VariableValue, VisualVariableMode } from '../core/model';
import { compositionBindingResolver, insideCompositionResource, type CompositionObjectView } from '../core/composition-timeline';
import { visualClipInputFields, type VisualInputField } from '../core/visual-object';
import { visualAssetKind, visualAtPath, visualValue } from '../core/visual-parameters';
import { visualVariableModeAtPath } from '../core/visual-object';
import { timelineInputNameProblem, timelineVariableActions, visualParameterGroup, type TimelineParameterSource } from '../core/timeline-parameter-browser';
import { AssetReferenceInput } from './AssetReferenceInput';
import { ParameterNameInput } from './ParameterNameInput';
import { TimelineParameterBrowser } from './TimelineParameterBrowser';
import { TimelineVariableTarget, type TimelineVariableActionFor } from './TimelineVariableLabel';
import { VisualVariableNumberInput, visualVariableChoices, visualVariableNumberSettings } from './VisualVariableNumberInput';

export function visualClipParameterIndex(graph: BlueprintGraph, view: CompositionObjectView) {
  const fields = visualClipInputFields(view.object).filter(field => view.object.content !== 'group' || field.key.startsWith('pose_') || ['parameterValues', 'duration', 'width', 'height', 'maskAssetId', 'visualTransitions'].includes(String(field.path[0])));
  const resolve = compositionBindingResolver(graph, view);
  const bindings = new Map(fields.map(field => [field.key, resolve(field.path)]));
  const computed = new Set(fields.filter(field => bindings.get(field.key)?.computed).map(field => 'object_' + field.key));
  for (const key of ['textAlign', 'textVerticalAlign', 'textEffects', 'textClip']) if (!bindings.has(key) && resolve([key]).computed) computed.add('object_' + key);
  return { fields, bindings, computed };
}

export function VisualClipParameters({ project, graph, view, index, variableAction, onExpose, onParameterValue, onVariableMode, onRemoveParameter, onRenameParameter }: {
  project: Project; graph: BlueprintGraph; view: CompositionObjectView; index: ReturnType<typeof visualClipParameterIndex>;
  variableAction: TimelineVariableActionFor;
  onExpose: (field: VisualInputField, existingId?: string) => void; onParameterValue: (field: VisualInputField, value: VariableValue | undefined) => void;
  onVariableMode: (field: VisualInputField, mode: VisualVariableMode | undefined) => void;
  onRemoveParameter?: (id: string) => void; onRenameParameter?: (id: string, name: string) => void;
}) {
  const items = useMemo(() => {
    const object = view.action, parent = view.path.length ? visualAtPath(view.root, view.path.slice(0, -1)) : undefined;
    return index.fields.map(field => {
      const binding = index.bindings.get(field.key)!, parameter = field.path[0] === 'parameterValues' ? object.parameters?.find(item => item.id === field.path[1]) : undefined;
      const value = binding.storedValue ?? (parameter ? object.parameterValues?.[parameter.id] ?? parameter.defaultValue : visualValue(object, field.path) as VariableValue ?? field.value);
      const assetKind = visualAssetKind(view.object, field.path);
      const shared = parent?.parameters?.filter(item => item.dataType === field.type && (field.type !== 'asset' || visualAssetKind(parent, ['parameterValues', item.id]) === assetKind)) ?? [];
      const source: TimelineParameterSource = binding.computed ? 'computed' : binding.input || binding.publicPath ? 'public' : 'local';
      const override = !!binding.pinId && Object.hasOwn(view.node.properties, binding.pinId);
      let origin = override ? '片段覆盖值' : '片段值';
      if (binding.input) origin = `时间轴变量 · ${binding.input.name}`;
      else if (binding.computed) origin = `只读 · ${binding.reader && binding.link ? blueprintOutputLabel(project, graph, binding.reader, binding.link.fromPinId) : '蓝图连线'}`;
      else if (binding.publicPath) origin = binding.publicName ? `组合变量 · ${binding.publicName}` : '组合变量';
      else if (parameter) origin = override ? '组合变量 · 本片段值' : '组合变量';
      return { id: field.key, name: field.name, group: visualParameterGroup(field), source, keywords: origin, origin, isVariable: !!parameter, isDefault: !!binding.input, canEdit: !binding.computed && !!binding.pinId, field, value, assetKind, shared, parameter, override, mode: visualVariableModeAtPath(object, field.path) };
    });
  }, [graph, project, view, index]);
  return <div className="visual-parameters">
    <TimelineParameterBrowser items={items} initiallyClosed={['描边与阴影', '过渡']} render={row => {
      const { field, value, parameter, source } = row;
      const canChooseMode = field.type === 'number' && field.path[0] !== 'parameterValues' && !insideCompositionResource(view) && (source !== 'local' || view.object.variableFields?.includes(field.key));
      const choices = field.type === 'string' ? visualVariableChoices(view.object, field.path) : undefined;
      const action = variableAction(field.key), canExpose = source === 'local' && action && !action.disabled;
      const valueLabel = '属性值 ' + field.name;
      return <TimelineVariableTarget key={field.key} fieldKey={field.key} action={action}><div className="visual-parameter-row" data-parameter-key={field.key}>
        <div className="timeline-parameter-row-heading">{parameter && onRenameParameter ? <ParameterNameInput label={'组合变量名称 ' + parameter.name} value={parameter.name}
          problem={name => timelineInputNameProblem(name, parameter.id, view.object.parameters ?? [])} onCommit={name => onRenameParameter(parameter.id, name)} /> : <strong>{field.name}</strong>}
          <small className="timeline-parameter-origin" data-source={source}>{row.origin}</small></div>
        <fieldset disabled={!row.canEdit}>{row.isDefault && <legend className="timeline-parameter-origin" title="未单独赋值的调用使用此值">默认值</legend>}{field.type === 'asset' ? <AssetReferenceInput project={project} kind={row.assetKind} label={valueLabel} value={String(value || '') || undefined} empty="选择素材" onChange={assetId => onParameterValue(field, assetId ?? '')} />
          : field.type === 'number' ? <VisualVariableNumberInput aria-label={valueLabel} settings={visualVariableNumberSettings(view.object, field.path)} value={Number(value)} onValue={next => onParameterValue(field, next)} />
          : field.type === 'boolean' ? <input aria-label={valueLabel} type="checkbox" checked={Boolean(value)} onChange={event => onParameterValue(field, event.target.checked)} />
          : choices ? <select aria-label={valueLabel} value={String(value)} onChange={event => onParameterValue(field, event.target.value)}>{!Object.hasOwn(choices, String(value)) && <option value={String(value)} disabled>{String(value)}</option>}{Object.entries(choices).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          : /(?:color|Color)$/.test(field.key) && /^#[0-9a-f]{6}$/i.test(String(value)) ? <SharedColorInput label={field.name} triggerLabel={'选取' + field.name} hexLabel={valueLabel} value={String(value)} allowAlpha={false} revision={`${project.id}/${graph.id}/${field.key}`} onChange={color => onParameterValue(field, color)} />
          : <input aria-label={valueLabel} value={String(value)} onChange={event => onParameterValue(field, event.target.value)} />}</fieldset>
        <div className="timeline-parameter-row-actions">
          {canChooseMode && <label className="timeline-parameter-mode"><span>变量使用</span><select aria-label={`${field.name}变量使用方式`} value={row.mode ?? ''} onChange={event => onVariableMode(field, (event.target.value || undefined) as VisualVariableMode | undefined)}><option value="">默认绝对值</option><option value="add">叠加</option><option value="fixed">固定</option></select></label>}
          {canExpose && <button type="button" className="text-button" title={view.path.length ? '可从上层组合设置这个属性的值' : '每次调用此时间轴时可单独设置这个值'} onClick={action.run}><Link2 size={12} />{timelineVariableActions[action.scope]}</button>}
          {source === 'local' && row.override && <button type="button" className="text-button" onClick={() => onParameterValue(field, undefined)} title="清除此字段的覆盖，使用片段原值"><RotateCcw size={12} />恢复片段原值</button>}
          {parameter && onRemoveParameter && <button type="button" className="text-button danger-text" aria-label={'移除组合变量 ' + parameter.name} onClick={() => onRemoveParameter(parameter.id)}>移除组合变量</button>}
        </div>
        {row.shared.length > 0 && canExpose && <select aria-label={'关联已有组合变量 ' + field.name} value="" onChange={event => { if (event.target.value) onExpose(field, event.target.value); }}><option value="">关联已有组合变量…</option>{row.shared.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
      </div></TimelineVariableTarget>;
    }} />
  </div>;
}

