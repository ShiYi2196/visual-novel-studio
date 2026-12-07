import { Plus, Trash2 } from 'lucide-react';
import type { Project } from '../core/model';
import type { ComponentField, ComponentValue } from '../core/component-v2-schema';
import { componentFieldTypeDefault, componentFieldValueProblem } from '../core/component-v2-contract';
import { cloneData } from '../core/project-mutation';
import { isUiTransform } from '../core/ui-transform-value';
import { NumberInput } from './NumberInput';
import { UiTransformInput } from './UiTransformInput';
import { AssetReferenceInput } from './AssetReferenceInput';
import { UiReferenceSelect } from './UiReferenceSelect';
import { SharedColorInput } from './SharedColorPicker';

export const componentFieldNames: Record<ComponentField['type'], string> = {
  string: '文字', number: '数值', boolean: '开关', enum: '选项', color: '颜色', asset: '素材', variable: '作品变量', object: '对象引用', component: '组件引用', list: '列表', uiTransform: '界面变换',
};
export const componentAssetKinds = { image: '图片', audio: '音频', video: '视频', font: '字体', spine: '骨骼动画' } as const;

export function componentFieldInitialValue(field: ComponentField): ComponentValue | undefined {
  if (field.defaultValue !== undefined && !componentFieldValueProblem(field, field.defaultValue)) return cloneData(field.defaultValue);
  return componentFieldTypeDefault(field);
}

export interface ComponentFieldChoice { id: string; name: string }
interface ValueProps {
  project: Project; label: string; field: ComponentField; value?: ComponentValue;
  choices?: readonly ComponentFieldChoice[]; allowEmpty?: boolean;
  onChange: (value: ComponentValue | undefined) => void;
}

export function ComponentFieldValueEditor({ project, label, field, value, choices = [], allowEmpty = true, onChange }: ValueProps) {
  if (field.type === 'list') {
    const values = Array.isArray(value) ? value : [];
    const item: ComponentField = { ...field, type: field.itemType ?? 'string', itemType: undefined, maxItems: undefined, defaultValue: undefined };
    const initial = componentFieldInitialValue(item) ?? choices[0]?.id ?? (item.type === 'asset' ? project.assets.find(asset => !item.assetKind || item.assetKind === asset.kind)?.id : undefined);
    return <div className="component-v2-list" aria-label={label}>
      {values.map((entry, index) => <div className="component-v2-list-item" key={index}>
        <ComponentFieldValueEditor project={project} label={`${label} 第 ${index + 1} 项`} field={item} choices={choices} value={entry} allowEmpty={false} onChange={next => {
          if (next !== undefined && !Array.isArray(next)) onChange(values.map((value, position) => position === index ? next : value));
        }} />
        <button type="button" className="icon-button" title={`移除第 ${index + 1} 项`} aria-label={`移除${label}第 ${index + 1} 项`} onClick={() => onChange(values.filter((_, position) => position !== index))}><Trash2 size={13} /></button>
      </div>)}
      <button type="button" className="text-button" disabled={initial === undefined || Array.isArray(initial) || values.length >= (field.maxItems ?? 1024)} onClick={() => { if (initial !== undefined && !Array.isArray(initial)) onChange([...values, initial]); }}><Plus size={13} />添加一项</button>
    </div>;
  }
  if (field.type === 'uiTransform') return <UiTransformInput label={label} value={isUiTransform(value) ? value : undefined} onChange={next => onChange(next ?? (allowEmpty ? undefined : {}))} />;
  if (field.type === 'asset') return <AssetReferenceInput project={project} label={label} kind={field.assetKind} compact allowEmpty={allowEmpty} value={typeof value === 'string' ? value : undefined} onChange={next => { if (next || allowEmpty) onChange(next || undefined); }} />;
  if (field.type === 'boolean') return <select aria-label={label} value={typeof value === 'boolean' ? String(value) : ''} onChange={event => onChange(event.target.value === '' ? undefined : event.target.value === 'true')}>
    {(allowEmpty || value === undefined) && <option value="">未设置</option>}<option value="true">是</option><option value="false">否</option>
  </select>;
  if (field.type === 'number') return <NumberInput aria-label={label} value={typeof value === 'number' ? value : ''} min={field.min} max={field.max} step={field.step ?? 'any'} onChange={event => {
    const number = event.currentTarget.valueAsNumber;
    if (event.currentTarget.value === '' && allowEmpty) onChange(undefined);
    else if (Number.isFinite(number)) onChange(number);
  }} />;
  if (field.type === 'object' || field.type === 'component') return <UiReferenceSelect label={label} value={typeof value === 'string' ? value : ''} options={choices} empty={allowEmpty ? '请选择…' : undefined} onChange={id => onChange(id || undefined)} />;
  if (field.type === 'enum' || field.type === 'variable') {
    const options = field.type === 'enum' ? field.options?.map(option => ({ id: option.value, name: option.label })) ?? [] : choices;
    const selected = typeof value === 'string' ? value : '', found = options.some(choice => choice.id === selected);
    return <select aria-label={label} value={selected} onChange={event => onChange(event.target.value === '' && !options.some(choice => choice.id === '') ? undefined : event.target.value)}>
      {(allowEmpty && !options.some(choice => choice.id === '') || !found && !selected) && <option value="">请选择…</option>}
      {!!selected && !found && <option value={selected} disabled>原选择不适用 · {selected}</option>}
      {options.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
    </select>;
  }
  if (field.type === 'color') return <SharedColorInput label={label} hexLabel={label} value={typeof value === 'string' ? value : '#ffffff'} revision={`${project.id}/${label}/${value === undefined}`} onChange={onChange} />;
  return <input aria-label={label} value={typeof value === 'string' ? value : ''} maxLength={32768} onChange={event => onChange(event.target.value)} />;
}
