import { useMemo } from 'react';
import type { Project, UiComponent } from '../core/model';
import { componentFieldVisible } from '../core/component-v2-contract';
import { uiBuiltinDescription, type UiBuiltinFieldDescription } from '../core/ui-builtin-components';
import type { ComponentValue } from '../core/component-v2-schema';
import { parameterSuits } from '../core/game-data';
import { uiScrollbarTargetSupports, uiScrollbarType } from '../core/ui-scrollbar';
import { uiRepeatRow } from '../core/ui-repeat';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiReferenceSelect } from './UiReferenceSelect';

export function UiBuiltinFieldCard({ project, host, peers, type, values, disabled, onChange }: {
  project: Project; host: UiComponent; peers: readonly UiComponent[]; type: string; values: Readonly<Record<string, ComponentValue>>; disabled?: boolean;
  onChange: (fieldId: string, value: ComponentValue | undefined) => void;
}) {
  const description = uiBuiltinDescription(type);
  const ordered = useMemo(() => Object.entries(description?.fields ?? {}), [description]);
  if (!description) return <p className="ui-inspector-notice" role="status">内置组件说明已缺失：{type}</p>;
  if (!ordered.length) return null;
  const viewportTargets = type === uiScrollbarType ? peers.filter(target => {
    const repeat = uiRepeatRow(peers, target);
    return uiScrollbarTargetSupports(target, values.orientation !== 'horizontal') && (!repeat || repeat === target);
  }) : peers;
  return <div className="ui-builtin-field-card" data-ui-builtin-fields={type}>
    {ordered.filter(([, field]) => componentFieldVisible(field, values)).map(([id, field]) => <BuiltinField key={id} project={project} host={host} peers={id === 'target' ? viewportTargets : peers} field={field} value={values[id] ?? field.defaultValue} disabled={disabled} includeObjectRoots={type === uiScrollbarType && id === 'target'} onChange={value => onChange(id, value)} />)}
  </div>;
}

function BuiltinField({ project, host, peers, field, value, disabled, includeObjectRoots, onChange }: {
  project: Project; host: UiComponent; peers: readonly UiComponent[]; field: UiBuiltinFieldDescription; value?: ComponentValue; disabled?: boolean; includeObjectRoots?: boolean;
  onChange: (value: ComponentValue | undefined) => void;
}) {
  if (field.type === 'asset') {
    const assets = project.assets.filter(asset => !field.assetKind || asset.kind === field.assetKind);
    const current = typeof value === 'string' ? value : '';
    return <Field label={field.name}><select aria-label={field.name} value={current} disabled={disabled || !field.writable} onChange={event => onChange(event.currentTarget.value || undefined)}>
      <option value="">{field.defaultValue === '' ? '不使用素材' : '选择素材…'}</option>
      {current && !assets.some(asset => asset.id === current) && <option value={current} disabled>素材缺失 · {current}</option>}
      {assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
    </select></Field>;
  }
  if (field.type === 'variable') {
    const variables = project.variables.filter(variable => parameterSuits(variable) && (!field.variableType || variable.type === field.variableType));
    const current = typeof value === 'string' ? value : '';
    return <Field label={field.name}><select aria-label={field.name} value={current} disabled={disabled || !field.writable} onChange={event => onChange(event.currentTarget.value || undefined)}>
      <option value="">请选择作品变量…</option>{current && !variables.some(variable => variable.id === current) && <option value={current} disabled>变量缺失 · {current}</option>}
      {variables.map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}
    </select></Field>;
  }
  if (field.type === 'component' || field.type === 'object') {
    const targets = peers.filter(component => component.page === host.page && (field.type === 'object' ? component.objectRoot : includeObjectRoots || !component.objectRoot)
      && (!field.targetKind || (field.targetKind === 'stageDisplay' ? !!component.stageDisplay : component.kind === field.targetKind)));
    const current = typeof value === 'string' ? value : '';
    return <Field label={field.name}><UiReferenceSelect label={field.name} value={current} disabled={disabled || !field.writable} empty="请选择同页目标…" missing={`目标缺失 · ${current}`} options={targets.map(target => ({ id: target.id, name: target.name || target.text || target.id }))} onChange={id => onChange(id || undefined)} /></Field>;
  }
  if (field.type === 'enum') {
    const current = typeof value === 'string' ? value : String(field.defaultValue ?? '');
    return <Field label={field.name}><select aria-label={field.name} value={current} disabled={disabled || !field.writable} onChange={event => onChange(event.currentTarget.value)}>
      {(field.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select></Field>;
  }
  if (field.type === 'boolean') return <Field label={field.name}><input aria-label={field.name} type="checkbox" checked={value === true} disabled={disabled || !field.writable} onChange={event => onChange(event.currentTarget.checked)} /></Field>;
  if (field.type === 'number') return <Field label={field.name}><NumberInput aria-label={field.name} value={typeof value === 'number' ? value : Number(field.defaultValue ?? 0)} min={field.min} max={field.max} step={field.step ?? 'any'} disabled={disabled || !field.writable} onChange={event => { if (Number.isFinite(event.currentTarget.valueAsNumber)) onChange(event.currentTarget.valueAsNumber); }} /></Field>;
  if (field.type === 'color') return <Field label={field.name}><input aria-label={field.name} value={typeof value === 'string' ? value : String(field.defaultValue ?? '#ffffff')} maxLength={field.maxLength} disabled={disabled || !field.writable} onChange={event => onChange(event.currentTarget.value)} /></Field>;
  if (field.type === 'uiTransform' || field.type === 'list') return <Field label={field.name}><textarea aria-label={field.name} value={JSON.stringify(value ?? field.defaultValue ?? (field.type === 'list' ? [] : {}), null, 2)} disabled={disabled || !field.writable} rows={3} onChange={event => {
    try { onChange(JSON.parse(event.currentTarget.value) as ComponentValue); } catch { return; }
  }} /></Field>;
  return <Field label={field.name}><input aria-label={field.name} value={typeof value === 'string' ? value : String(field.defaultValue ?? '')} maxLength={field.maxLength ?? 32768} disabled={disabled || !field.writable} onChange={event => onChange(event.currentTarget.value)} /></Field>;
}
