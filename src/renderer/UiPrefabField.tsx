import { parameterSuits } from '../core/game-data';
import type { Project, UiComponent, UiPrefab, VariableValue } from '../core/model';
import { uiBuiltinPrefabPublicField } from '../core/ui-builtin-components';
import { uiPrefabProperty } from '../core/ui-prefab-fields';
import { uiPrefabFieldValue } from '../core/ui-prefab-update';
import { uiProperties, uiPropertyDefault } from '../core/ui-properties';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { SharedColorInput } from './SharedColorPicker';

interface Props {
  project: Project;
  field: UiPrefab['exposed'][number];
  target: UiComponent;
  members?: readonly UiComponent[];
  override?: VariableValue;
  write: (value: VariableValue) => void;
  disabled?: boolean;
  noteId?: string;
  onSelect?: (id: string) => void;
}

export function UiPrefabField({ project, field, target, members, override, write, disabled, noteId, onSelect }: Props) {
  const builtin = uiBuiltinPrefabPublicField(target, field.path)?.field;
  const property = uiPrefabProperty(target, field.path);
  const info = property && uiProperties[property];
  const value = override ?? uiPrefabFieldValue(target, field.path) ?? (property && uiPropertyDefault(project, target, property));
  const label = '公开字段 ' + field.name;
  const input = { 'aria-label': label, 'aria-describedby': noteId, disabled };
  const render = () => {
    if (info?.resource || builtin?.type === 'asset') {
      const kind = info?.resource ?? builtin?.assetKind;
      const assets = project.assets.filter(asset => !kind || asset.kind === kind);
      return <select {...input} value={String(value ?? '')} onChange={event => write(event.currentTarget.value)}>
        <option value="">不使用素材</option>
        {assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>;
    }
    if (builtin?.type === 'enum' || info?.options) {
      const choices = info?.options ? Object.entries(info.options).map(([value, label]) => ({ value, label })) : builtin?.options ?? [];
      return <select {...input} value={String(value ?? '')} onChange={event => write(event.currentTarget.value)}>
        {choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>;
    }
    if (builtin?.type === 'variable') {
      const variables = project.variables.filter(variable => parameterSuits(variable) && (!builtin.variableType || variable.type === builtin.variableType));
      return <select {...input} value={String(value ?? '')} onChange={event => write(event.currentTarget.value)}>
        <option value="">请选择变量…</option>
        {variables.map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}
      </select>;
    }
    if (builtin?.type === 'component' || builtin?.type === 'object') {
      if (!members) return <small>放入后在属性栏选择目标</small>;
      const targets = members.filter(item => (builtin.type === 'object' ? item.objectRoot : !item.objectRoot)
        && (!builtin.targetKind || (builtin.targetKind === 'stageDisplay' ? !!item.stageDisplay : item.kind === builtin.targetKind)));
      return <select {...input} value={String(value ?? '')} onChange={event => write(event.currentTarget.value)}>
        <option value="">请选择同页目标…</option>
        {targets.map(item => <option key={item.id} value={item.id}>{item.name || item.text || item.id}</option>)}
      </select>;
    }
    if (info?.color || builtin?.type === 'color') {
      return <SharedColorInput label={label} hexLabel={label} disabled={disabled} value={String(value ?? '#ffffff')}
        revision={[project.id, field.id, target.id].join('/')} onChange={write} />;
    }
    if (info?.type === 'number' || builtin?.type === 'number' || typeof value === 'number') {
      return <NumberInput {...input} value={typeof value === 'number' ? value : ''} min={info?.min ?? builtin?.min} max={info?.max ?? builtin?.max}
        step={info?.integer ? 1 : builtin?.step ?? 'any'} onChange={event => {
          if (Number.isFinite(event.currentTarget.valueAsNumber)) write(event.currentTarget.valueAsNumber);
        }} />;
    }
    if (typeof value === 'boolean') return <input {...input} type="checkbox" checked={value} onChange={event => write(event.target.checked)} />;
    if (typeof value === 'string' || value === undefined) {
      const props = { ...input, value: value ?? '', maxLength: info?.max ?? builtin?.maxLength };
      if (field.path === 'text' && value?.includes('\n')) return <textarea {...props} onChange={event => write(event.currentTarget.value)} />;
      return <input {...props} onChange={event => write(event.target.value)} />;
    }
    return <button type="button" className="text-button" disabled={!onSelect} onClick={() => onSelect?.(target.id)}>在控件属性中编辑</button>;
  };
  return <Field label={field.name}>{render()}</Field>;
}
