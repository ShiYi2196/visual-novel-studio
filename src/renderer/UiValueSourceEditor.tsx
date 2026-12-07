import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { GripVertical, Plus, X } from 'lucide-react';
import { UiReferenceSelect } from './UiReferenceSelect';
import { makeId, variableAssetKind, type Asset, type GameListKey, type Project } from '../core/model';
import type { ComponentValue } from '../core/component-v2-schema';
import { gameData, gameDataCategory, gameDataEntry, gameListData } from '../core/game-data';
import { isGlobalGameDataKey } from '../core/game-data-keys';
import { parameterSetFor } from '../core/parameter-sets';
import { playerPreferenceKeys, preferenceInfo } from '../core/preferences';
import { uiPageInterface, uiPageInterfaceKnown } from '../core/ui-page-interface';
import { isUiTransform, uiTransformFieldNames, uiTransformFields, type UiTransformField } from '../core/ui-transform-value';
import { evaluateUiValueStack, uiValueSourceDesignContext, UiValueSourceUnavailableError, type UiValueSourceContext } from '../core/ui-value-source';
import { uiValueItemTypes, uiValueResourceTypes, uiValueRowFields, uiValueStackSchema, uiValueTypeMatches, type UiValueAtom, type UiValueItemType, type UiValueModifier, type UiValueSource, type UiValueStack, type UiValueType } from '../core/ui-value-stack-schema';
import { BlueprintValueInput } from './BlueprintValueInput';
import { NumberInput } from './NumberInput';
import { ParameterContextMenu } from './ParameterContextMenu';
import { UiCompositionTextInput } from './UiCompositionTextInput';
import { UiTextFormatFields } from './UiTextFormatFields';
import { UiTransformInput } from './UiTransformInput';
import './ui-value-source-editor.css';

export type UiValueSourceOption = { atom: UiValueAtom; label: string; type: UiValueType; defaultValue?: ComponentValue; itemType?: UiValueItemType; assetKind?: Asset['kind'] };
export type UiValueSourceScope = {
  project: Project;
  pageId?: string;
  rowList?: GameListKey;
  options?: readonly UiValueSourceOption[];
};

export type UiValueSourceEditorProps = UiValueSourceScope & {
  label: string;
  type: UiValueType;
  itemType?: UiValueItemType;
  assetKind?: Asset['kind'];
  choices?: readonly { id: string; label: string }[];
  value?: UiValueStack;
  onChange: (value: UiValueStack | undefined) => void | boolean;
  staticValue?: ComponentValue;
  disabled?: boolean;
  allowDesign?: boolean;
  defaultOpen?: boolean;
  inline?: boolean;
  preview?: (value: UiValueStack) => { value?: ComponentValue; problem?: string };
  children?: ReactNode;
};

export const uiValueSourceCommand = '设置属性来源与叠加…';
export const uiValueTypeLabels: Record<UiValueType, string> = {
  string: '文字', number: '数值', boolean: '开关', color: '颜色', asset: '素材', scene: '场景', character: '角色', ui: '页面',
  component: '组件', object: '对象', variable: '作品参数引用', uiTransform: '界面变换', list: '列表', story: '剧情位置',
};
const sourceLabels: Record<UiValueSource['kind'], string> = {
  design: '沿用设计值', literal: '固定值', resource: '固定资源', variable: '作品参数', pageInput: '页面输入', pageState: '页面变量',
  gameData: '游戏数据', preference: '玩家设置', content: '动态文字', row: '本行字段', stepOutput: '前面步骤的输出', planInput: '步骤预设输入', system: '系统上下文', template: '文字模板', select: '条件二选一',
};
const scalarTypes: readonly UiValueType[] = ['string', 'number', 'boolean'];

function atomKey(atom: UiValueAtom): string {
  switch (atom.kind) {
    case 'literal': case 'resource': return 'literal';
    case 'design': return 'design';
    case 'content': return `content:${atom.binding}`;
    case 'variable': return `variable:${atom.variableId}`;
    case 'gameData': return `gameData:${atom.field}`;
    case 'pageInput': return JSON.stringify(['pageInput', atom.pageId, atom.parameterId]);
    case 'pageState': return JSON.stringify(['pageState', atom.pageId, atom.variableId]);
    case 'preference': return `preference:${atom.key}:${atom.characterId ?? ''}`;
    case 'row': return `row:${atom.field}`;
    case 'stepOutput': return `stepOutput:${atom.stepId}:${atom.outputId}`;
    case 'planInput': return `planInput:${atom.inputId}`;
    case 'system': return `system:${atom.field}`;
  }
}

export function uiValueSourceOptions({ project, pageId, rowList, options }: UiValueSourceScope): UiValueSourceOption[] {
  const definition = pageId ? uiPageInterface(project, pageId) : undefined;
  const rowFields = rowList ? gameListData(rowList) : [];
  const contentOptions: UiValueSourceOption[] = [
    { atom: { kind: 'content', binding: 'title' }, label: '作品名称', type: 'string' },
    { atom: { kind: 'content', binding: 'tooltip' }, label: '当前悬停提示', type: 'string' },
  ];
  if (pageId) contentOptions.push({ atom: { kind: 'content', binding: 'confirmation' }, label: '本次弹窗提示', type: 'string' });
  return [...new Map([
    ...contentOptions,
    ...gameData.flatMap((entry): UiValueSourceOption[] => isGlobalGameDataKey(entry.key) ? [{ atom: { kind: 'gameData', field: entry.key }, label: entry.name, type: entry.type, defaultValue: entry.sample }] : []),
    ...project.variables.flatMap((variable): UiValueSourceOption[] => {
      return !variable.source ? [{
        atom: { kind: 'variable', variableId: variable.id }, label: variable.name, type: variable.type, assetKind: variableAssetKind(variable), defaultValue: variable.initial,
      }] : [];
    }),
    ...(pageId ? [
      ...(uiPageInterfaceKnown(definition) ? definition?.inputs ?? [] : []).map((input): UiValueSourceOption => ({
        atom: { kind: 'pageInput', pageId, parameterId: input.id }, label: input.name, type: input.dataType, defaultValue: input.defaultValue,
      })),
      ...(project.ui.pageVariables?.[pageId] ?? []).map((state): UiValueSourceOption => ({
        atom: { kind: 'pageState', pageId, variableId: state.id }, label: state.name, type: state.type, defaultValue: state.initial,
      })),
    ] : []),
    ...playerPreferenceKeys.flatMap((key): UiValueSourceOption[] => {
      const info = preferenceInfo(project, key);
      if (key === 'characterVolume') return project.characters.map(character => ({ atom: { kind: 'preference', key, characterId: character.id }, label: `${info.name} · ${character.name}`, type: 'number', defaultValue: info.initial }));
      return [{ atom: { kind: 'preference', key }, label: info.name, type: info.type, defaultValue: info.initial }];
    }),
    ...rowFields.flatMap((entry): UiValueSourceOption[] => {
      const field = uiValueRowFields.find(field => field === entry.key);
      return field ? [{ atom: { kind: 'row', field }, label: entry.name, type: entry.type, defaultValue: entry.sample }] : [];
    }),
    ...(options ?? []),
  ].map(option => [atomKey(option.atom), option])).values()];
}

function atomName(project: Project, atom: UiValueAtom, options: readonly UiValueSourceOption[]) {
  const candidate = options.find(option => atomKey(option.atom) === atomKey(atom));
  if (candidate) return `${sourceLabels[atom.kind]}：${candidate.label}`;
  if (atom.kind === 'resource') {
    const items = atom.resource === 'asset' ? project.assets : atom.resource === 'scene' ? project.scenes : atom.resource === 'character' ? project.characters : atom.resource === 'variable' ? project.variables : [];
    const match = items.find(item => item.id === atom.id);
    return `${uiValueTypeLabels[atom.resource]}：${match?.name ?? atom.id}`;
  }
  if (atom.kind === 'row') return `${sourceLabels.row}：${gameDataEntry(atom.field).name}`;
  if (atom.kind === 'gameData') return `${sourceLabels.gameData}：${gameDataEntry(atom.field).name}`;
  if (atom.kind === 'content') return `${sourceLabels.content}：${{ title: '作品名称', tooltip: '当前悬停提示', confirmation: '本次弹窗提示' }[atom.binding]}`;
  if (atom.kind === 'variable') return `${sourceLabels.variable}：${atom.variableId}`;
  if (atom.kind === 'pageInput') return `${sourceLabels.pageInput}：${atom.parameterId}`;
  if (atom.kind === 'pageState') return `${sourceLabels.pageState}：${atom.variableId}`;
  if (atom.kind === 'stepOutput') return `${sourceLabels.stepOutput}：${atom.outputId}`;
  if (atom.kind === 'planInput') return `${sourceLabels.planInput}：${atom.inputId}`;
  if (atom.kind === 'system') return `${sourceLabels.system}：${atom.field}`;
  return sourceLabels[atom.kind];
}

export function uiValueStackSourceLabel(project: Project, stack: UiValueStack, options: readonly UiValueSourceOption[] = uiValueSourceOptions({ project })) {
  const source = stack.base;
  return source.kind === 'template' || source.kind === 'select' ? sourceLabels[source.kind] : atomName(project, source, options);
}

const resourceTypes = new Set<UiValueType>(uiValueResourceTypes);
function defaultValue(type: UiValueType): ComponentValue {
  return type === 'number' ? 0 : type === 'boolean' ? false : type === 'uiTransform' ? {} : type === 'list' ? [] : type === 'color' ? '#ffffff' : '';
}

export function uiValueLiteral(type: UiValueType, value: ComponentValue | undefined, itemType?: UiValueItemType): UiValueAtom {
  return fixedAtom(type, value !== undefined && uiValueTypeMatches(type, value, itemType) ? value : defaultValue(type));
}

function fixedAtom(type: UiValueType, value: ComponentValue): UiValueAtom {
  return typeof value === 'string' && value && resourceTypes.has(type) ? { kind: 'resource', resource: type as typeof uiValueResourceTypes[number], id: value } : { kind: 'literal', value };
}

function atomType(atom: UiValueAtom, fallback: UiValueType, options: readonly UiValueSourceOption[]): UiValueType {
  if (atom.kind === 'resource') return atom.resource;
  if (atom.kind === 'literal') {
    if (Array.isArray(atom.value)) return 'list';
    if (typeof atom.value === 'object') return 'uiTransform';
    if (typeof atom.value === 'number') return 'number';
    if (typeof atom.value === 'boolean') return 'boolean';
    return 'string';
  }
  return options.find(option => atomKey(option.atom) === atomKey(atom))?.type ?? fallback;
}

function valueText(project: Project, value: ComponentValue, type: UiValueType): string {
  if (Array.isArray(value)) return `${value.length} 项列表值`;
  if (typeof value === 'object') return Object.entries(value).map(([key, part]) => `${uiTransformFieldNames[key as UiTransformField] ?? key} ${typeof part === 'number' ? Number(part.toPrecision(12)) : part}`).join(' · ') || '不覆盖变换';
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (typeof value === 'number') return String(Number(value.toPrecision(12)));
  if (value === '') return '（空）';
  if (type === 'asset') return project.assets.find(asset => asset.id === value)?.name ?? String(value);
  if (type === 'story') return project.nodes.find(node => node.id === value)?.name ?? '剧情位置已不存在';
  return String(value);
}

function ValueNumber({ label, value, onChange, disabled, min, max }: {
  label: string; value: number; onChange: (value: number) => void; disabled?: boolean; min?: number; max?: number;
}) {
  return <NumberInput aria-label={label} value={value} step="any" min={min} max={max} disabled={disabled} onChange={event => {
    if (Number.isFinite(event.currentTarget.valueAsNumber)) onChange(event.currentTarget.valueAsNumber);
  }} />;
}

type LiteralInputProps = Pick<UiValueSourceEditorProps, 'label' | 'project' | 'type' | 'itemType' | 'assetKind' | 'choices' | 'disabled'> & {
  value: ComponentValue; onChange: (value: ComponentValue) => void;
};

function LiteralInput({ label, project, type, itemType, assetKind, choices, disabled, value, onChange }: LiteralInputProps) {
  if (type === 'list') return <ListLiteralInput {...{ label, project, type, itemType, assetKind, disabled, value, onChange }} />;
  if (type === 'number') return <ValueNumber label={label} value={typeof value === 'number' ? value : 0} disabled={disabled} onChange={onChange} />;
  if (type === 'boolean') return <label className="ui-value-source-check"><input type="checkbox" aria-label={label} checked={value === true} disabled={disabled} onChange={event => onChange(event.currentTarget.checked)} />开启</label>;
  if (type === 'color') return <UiCompositionTextInput label={label} value={typeof value === 'string' ? value : ''} maxLength={9} disabled={disabled} onChange={onChange} />;
  if (type === 'uiTransform') return <UiTransformInput label={label} summaryLabel="界面变换" value={isUiTransform(value) ? value : undefined} disabled={disabled} onChange={next => onChange(next ?? {})} />;
  if (type === 'object' || type === 'variable' || choices) {
    const list = choices ?? (type === 'variable' ? project.variables : [
      ...project.ui.components, ...(project.ui.instances ?? []).flatMap(instance => instance.components), ...project.ui.customPages.flatMap(page => page.components),
    ].filter(component => component.objectRoot)).map(item => ({ id: item.id, label: item.name || item.id }));
    const selected = typeof value === 'string' ? value : '';
    if (type === 'object' || type === 'component') return <UiReferenceSelect label={label} value={selected} disabled={disabled} empty="未选择" options={[...new Map(list.filter(item => item.id).map(item => [item.id, { id: item.id, name: item.label }])).values()]} onChange={onChange} />;
    return <select aria-label={label} value={selected} disabled={disabled} onChange={event => onChange(event.currentTarget.value)}>
      {!list.some(item => item.id === '') && <option value="">未选择</option>}
      {selected && !list.some(item => item.id === selected) && <option value={selected}>原值未找到：{selected}</option>}
      {[...new Map(list.map(item => [item.id, item])).values()].map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>;
  }
  if (type === 'string') return <UiCompositionTextInput label={label} value={typeof value === 'string' ? value : ''} maxLength={32768} disabled={disabled} onChange={onChange} />;
  return <BlueprintValueInput compact project={project} type={type} label={label} assetKind={assetKind} value={typeof value === 'string' && value ? value : undefined} disabled={disabled}
    onChange={next => onChange(next ?? '')} />;
}

function ListLiteralInput({ label, project, itemType, assetKind, disabled, value, onChange }: LiteralInputProps) {
  const values = Array.isArray(value) ? value : [];
  return <details className="ui-value-source-list">
    <summary>{values.length} 项列表值</summary>
    {values.map((item, index) => <div className="ui-value-source-pair" key={index}>
      <LiteralInput label={`${label}第 ${index + 1} 项`} project={project} type={itemType ?? (isUiTransform(item) ? 'uiTransform' : typeof item === 'number' ? 'number' : typeof item === 'boolean' ? 'boolean' : 'string')} assetKind={assetKind} disabled={disabled} value={item}
        onChange={next => { if (!Array.isArray(next)) onChange(values.map((part, position) => position === index ? next : part)); }} />
      <button type="button" className="icon-button" disabled={disabled} aria-label={`删除第 ${index + 1} 项`} onClick={() => onChange(values.filter((_, position) => position !== index))}><X size={13} /></button>
    </div>)}
    <button type="button" className="text-button" disabled={disabled || values.length >= 1024} onClick={() => {
      const initial = defaultValue(itemType ?? 'string');
      if (!Array.isArray(initial)) onChange([...values, initial]);
    }}>添加列表项</button>
  </details>;
}

type SourcePickerProps = Pick<UiValueSourceEditorProps, 'project' | 'type' | 'itemType' | 'assetKind' | 'choices' | 'disabled' | 'staticValue'> & {
  name: string; value: UiValueSource; onChange: (value: UiValueSource) => void; candidates: readonly UiValueSourceOption[];
  allowDesign?: boolean; allowComposite?: boolean; additionalTypes?: readonly UiValueType[];
};

function SourcePicker({ name, value, onChange, candidates, allowDesign, allowComposite, additionalTypes = [], ...props }: SourcePickerProps) {
  const { project, type, itemType, assetKind, disabled, staticValue } = props;
  const currentAtom = value.kind === 'template' || value.kind === 'select' ? undefined : value;
  const current = currentAtom ? atomKey(currentAtom) : value.kind;
  const groups = new Map<string, UiValueSourceOption[]>();
  for (const option of candidates) {
    if (option.type !== type && !additionalTypes.includes(option.type) && !(type === 'color' && option.type === 'string')) continue;
    if (assetKind && option.assetKind && option.assetKind !== assetKind || type === 'list' && itemType && option.itemType && itemType !== option.itemType) continue;
    const atom = option.atom;
    const variable = atom.kind === 'variable' ? project.variables.find(item => item.id === atom.variableId) : undefined;
    const category = atom.kind === 'gameData' ? '游戏数据 · ' + gameDataCategory(atom.field) : variable ? '参数集 · ' + parameterSetFor(project, variable).name : sourceLabels[atom.kind];
    const entries = groups.get(category) ?? [];
    entries.push(option); groups.set(category, entries);
  }
  const fixed = value.kind === 'literal' || value.kind === 'resource';
  const missing = currentAtom && !fixed && currentAtom.kind !== 'design' && ![...groups.values()].some(entries => entries.some(option => atomKey(option.atom) === current));
  const fixedValue = value.kind === 'literal' ? value.value : value.kind === 'resource' ? value.id : undefined;
  const literalType = type === 'string' && typeof fixedValue === 'number' ? 'number' : type === 'string' && typeof fixedValue === 'boolean' ? 'boolean' : type;
  const initial = () => uiValueLiteral(type, staticValue, itemType);
  return <div className="ui-value-source-picker">
    <label className="ui-value-source-line"><span>{name}</span><select data-ui-value-base={name === '基础来源' || undefined} aria-label={name} disabled={disabled} value={current} onChange={event => {
      const key = event.currentTarget.value;
      if (key === 'design') onChange({ kind: 'design' });
      else if (key === 'literal') onChange(initial());
      else if (key === 'template') {
        const part = typeof fixedValue === 'string' && value.kind === 'literal' ? fixedValue
          : currentAtom && !missing && !fixed && currentAtom.kind !== 'design' ? currentAtom
          : typeof staticValue === 'string' ? staticValue : '';
        onChange({ kind: 'template', parts: [part] });
      }
      else if (key === 'select') {
        onChange({ kind: 'select', condition: { kind: 'literal', value: true }, whenTrue: currentAtom ?? initial(), whenFalse: allowDesign ? { kind: 'design' } : initial() });
      } else {
        const next = candidates.find(option => atomKey(option.atom) === key);
        if (next) onChange(next.atom);
      }
    }}>
      {allowDesign && <option value="design">沿用设计值</option>}
      <option value="literal">固定值</option>
      {missing && currentAtom && <option value={current}>当前来源不在此作用域：{atomName(project, currentAtom, candidates)}</option>}
      {[...groups].map(([category, entries]) => <optgroup key={category} label={category}>{entries.map(option => <option key={atomKey(option.atom)} value={atomKey(option.atom)}>{option.label}</option>)}</optgroup>)}
      {allowComposite && <optgroup label="组合来源">{type === 'string' && <option value="template">文字模板</option>}<option value="select">条件二选一</option></optgroup>}
    </select></label>
    {fixed && fixedValue !== undefined && <LiteralInput {...props} type={literalType} label={`${name}固定值`} value={fixedValue} onChange={next => onChange(fixedAtom(type, next))} />}
    {value.kind === 'select' && <div className="ui-value-source-branch">
      <SourcePicker {...props} name="判断条件" type="boolean" itemType={undefined} assetKind={undefined} choices={undefined} staticValue={true} value={value.condition} candidates={candidates} onChange={next => { if (next.kind !== 'select' && next.kind !== 'template') onChange({ ...value, condition: next }); }} />
      <SourcePicker {...props} name="条件成立时" allowDesign={allowDesign} additionalTypes={additionalTypes} value={value.whenTrue} candidates={candidates} onChange={next => { if (next.kind !== 'select' && next.kind !== 'template') onChange({ ...value, whenTrue: next }); }} />
      <SourcePicker {...props} name="条件不成立时" allowDesign={allowDesign} additionalTypes={additionalTypes} value={value.whenFalse} candidates={candidates} onChange={next => { if (next.kind !== 'select' && next.kind !== 'template') onChange({ ...value, whenFalse: next }); }} />
    </div>}
    {value.kind === 'template' && <div className="ui-value-source-branch" aria-label="文字模板片段">
      {value.parts.map((part, index) => <div className="ui-value-source-pair" key={index}>
        {typeof part === 'string' ? <UiCompositionTextInput label={`第 ${index + 1} 段固定文字`} maxLength={32768} disabled={disabled} value={part} onChange={next => onChange({ ...value, parts: value.parts.map((item, position) => position === index ? next : item) })} /> :
          <SourcePicker {...props} name={`第 ${index + 1} 段动态文字`} type="string" itemType={undefined} assetKind={undefined} choices={undefined} allowDesign={allowDesign && scalarTypes.includes(type)} additionalTypes={scalarTypes}
            value={part} candidates={candidates} onChange={next => { if (next.kind !== 'select' && next.kind !== 'template') onChange({ ...value, parts: value.parts.map((item, position) => position === index ? next : item) }); }} />}
        <button type="button" className="icon-button" disabled={disabled} aria-label={`删除第 ${index + 1} 段模板`} onClick={() => {
          const parts = value.parts.filter((_, position) => position !== index);
          onChange({ ...value, parts: parts.length ? parts : [''] });
        }}><X size={13} /></button>
      </div>)}
      <div className="ui-value-source-tools">
        <button type="button" className="text-button" disabled={disabled || value.parts.length >= 64} onClick={() => onChange({ ...value, parts: [...value.parts, ''] })}>添加文字</button>
        <button type="button" className="text-button" disabled={disabled || value.parts.length >= 64} onClick={() => onChange({ ...value, parts: [...value.parts, candidates.find(option => scalarTypes.includes(option.type))?.atom ?? { kind: 'literal', value: '' }] })}>插入来源</button>
      </div>
    </div>}
  </div>;
}

const modifierLabels: Record<UiValueModifier['kind'], string> = {
  number: '数值运算', clamp: '限制范围', transform: '界面变换', affix: '文字前后缀', format: '文字格式', color: '混合颜色', opacity: '不透明度',
};

function modifierKinds(type: UiValueType): readonly UiValueModifier['kind'][] {
  if (type === 'number') return ['number', 'clamp', 'opacity'];
  if (type === 'string') return ['affix', 'format'];
  if (type === 'uiTransform') return ['transform'];
  if (type === 'color') return ['color', 'opacity'];
  return [];
}

function newModifier(kind: UiValueModifier['kind']): UiValueModifier {
  const id = makeId('mod');
  switch (kind) {
    case 'number': return { id, kind, operation: 'add', value: 0 };
    case 'clamp': return { id, kind, min: 0, max: 1 };
    case 'transform': return { id, kind, operation: 'offset', value: {} };
    case 'affix': return { id, kind, prefix: '', suffix: '' };
    case 'format': return { id, kind, format: { version: 1 } };
    case 'color': return { id, kind, color: '#ffffff', amount: 0 };
    case 'opacity': return { id, kind, factor: 1 };
  }
}

function ModifierFields({ row, sourceType, disabled, change }: {
  row: UiValueModifier; sourceType: UiValueType; disabled?: boolean; change: (row: UiValueModifier) => void;
}) {
  if (row.kind === 'number') return <>
    <select aria-label="数值运算方式" disabled={disabled} value={row.operation} onChange={event => {
      const operation = event.currentTarget.value as typeof row.operation;
      change({ ...row, operation, value: operation === 'divide' && row.value === 0 ? 1 : row.value });
    }}><option value="add">加</option><option value="subtract">减</option><option value="multiply">乘</option><option value="divide">除</option></select>
    <ValueNumber label="运算数值" value={row.value} onChange={value => change({ ...row, value })} disabled={disabled} />
  </>;
  if (row.kind === 'clamp') return <div className="ui-value-source-grid">
    <label className="ui-value-source-line">下限<ValueNumber label="下限" value={row.min} disabled={disabled} onChange={min => change({ ...row, min })} /></label>
    <label className="ui-value-source-line">上限<ValueNumber label="上限" value={row.max} disabled={disabled} onChange={max => change({ ...row, max })} /></label>
  </div>;
  if (row.kind === 'transform') return <>
    <select aria-label="界面变换修改方式" disabled={disabled} value={row.operation} onChange={event => {
      const operation = event.currentTarget.value as typeof row.operation;
      change({ ...row, operation, value: operation === 'override' && !isUiTransform(row.value) ? {} : row.value });
    }}><option value="offset">偏移</option><option value="scale">缩放</option><option value="override">覆盖</option></select>
    {row.operation === 'override' ? <UiTransformInput value={row.value} disabled={disabled} onChange={value => change({ ...row, value: value ?? {} })} /> :
      <details className="ui-value-source-list"><summary>{Object.keys(row.value).length} 项{row.operation === 'offset' ? '偏移' : '缩放'}</summary>
        {uiTransformFields.map(key => {
          const name = uiTransformFieldNames[key], current = row.value[key];
          return <div className="ui-value-source-transform-field" key={key}>
            <label className="ui-value-source-check"><input type="checkbox" aria-label={`${row.operation === 'offset' ? '偏移' : '缩放'}${name}`} checked={current !== undefined} disabled={disabled}
              onChange={event => {
                const value = { ...row.value };
                if (event.currentTarget.checked) value[key] = row.operation === 'offset' ? 0 : 1; else delete value[key];
                change({ ...row, value });
              }} />{name}</label>
            {current !== undefined && <ValueNumber label={name} value={current} disabled={disabled} onChange={next => change({ ...row, value: { ...row.value, [key]: next } })} />}
          </div>;
        })}
      </details>}
  </>;
  if (row.kind === 'affix') return <>
    <label className="ui-value-source-line">前缀<UiCompositionTextInput label="前缀" value={row.prefix ?? ''} maxLength={200} disabled={disabled} onChange={prefix => change({ ...row, prefix })} /></label>
    <label className="ui-value-source-line">后缀<UiCompositionTextInput label="后缀" value={row.suffix ?? ''} maxLength={200} disabled={disabled} onChange={suffix => change({ ...row, suffix })} /></label>
  </>;
  if (row.kind === 'format') return <div className="ui-value-source-format">
    <UiTextFormatFields value={row.format} type={sourceType} sample={sourceType === 'number' ? .42 : sourceType === 'boolean' ? true : '示例'} alwaysOn disabled={disabled} onChange={format => change({ ...row, format: format ?? { version: 1 } })} />
  </div>;
  if (row.kind === 'color') return <>
    <label className="ui-value-source-line">混合色<UiCompositionTextInput label="混合颜色" value={row.color} maxLength={9} disabled={disabled} onChange={color => change({ ...row, color })} /></label>
    <label className="ui-value-source-line">混合比例<ValueNumber label="混合比例" value={row.amount} min={0} max={1} disabled={disabled} onChange={amount => change({ ...row, amount })} /></label>
  </>;
  return <label className="ui-value-source-line">不透明度<ValueNumber label="不透明度倍数" value={row.factor} min={0} max={1} disabled={disabled} onChange={factor => change({ ...row, factor })} /></label>;
}

function ModifierList({ value, onChange, type, sourceType, disabled }: {
  value: readonly UiValueModifier[]; onChange: (value: UiValueModifier[]) => void; type: UiValueType; sourceType: UiValueType; disabled?: boolean;
}) {
  const dragging = useRef<string>(undefined), root = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const [modifier, setModifier] = useState<UiValueModifier['kind'] | ''>('');
  const [announcement, setAnnouncement] = useState('');
  const kinds = modifierKinds(type);
  const reorder = (id: string, targetId: string, after: boolean) => {
    if (disabled || id === targetId) return;
    const row = value.find(item => item.id === id);
    if (!row) return;
    const next = value.filter(item => item !== row), position = next.findIndex(item => item.id === targetId);
    if (position < 0) return;
    next.splice(position + Number(after), 0, row);
    if (next.every((item, index) => item === value[index])) return;
    onChange(next);
    setAnnouncement(`${modifierLabels[row.kind]}移到第 ${position + Number(after) + 1} 项`);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-ui-value-modifier-id="${id}"] .ui-value-source-grip`)?.focus({ preventScroll: true }));
  };
  if (!kinds.length && !value.length) return null;
  return <div ref={root} className="ui-value-source-modifiers">
    <div className="ui-value-source-section-title">叠加修改器 <small>{value.length || '无'}</small></div>
    {value.length > 0 && <ol className="ui-value-source-rows" aria-label="叠加修改器">
      {value.map((row, index) => <li data-ui-value-modifier={row.kind} data-ui-value-modifier-id={row.id} data-drop={drop?.id === row.id ? drop.after ? 'after' : 'before' : undefined} key={row.id}
        onDragOver={event => {
          if (disabled || !dragging.current || dragging.current === row.id) return;
          event.stopPropagation(); event.preventDefault(); event.dataTransfer.dropEffect = 'move';
          const bounds = event.currentTarget.getBoundingClientRect();
          const after = event.clientY >= bounds.top + bounds.height / 2;
          setDrop(previous => previous?.id === row.id && previous.after === after ? previous : { id: row.id, after });
        }} onDrop={event => {
          if (disabled || !dragging.current) return;
          event.stopPropagation(); event.preventDefault();
          const bounds = event.currentTarget.getBoundingClientRect();
          reorder(dragging.current, row.id, event.clientY >= bounds.top + bounds.height / 2);
          dragging.current = undefined; setDrop(undefined);
        }}>
        <div className="ui-value-source-row-heading">
          <button type="button" className="icon-button ui-value-source-grip" aria-label={`排序第 ${index + 1} 项`} title="拖动排序；也可用方向键" disabled={disabled || value.length < 2} draggable={!disabled && value.length > 1}
            onDragStart={event => { event.stopPropagation(); dragging.current = row.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', row.id); }}
            onDragEnd={event => { event.stopPropagation(); dragging.current = undefined; setDrop(undefined); }} onKeyDown={event => {
              if (event.nativeEvent.isComposing || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
              event.preventDefault(); event.stopPropagation();
              const after = event.key === 'ArrowDown', target = value[index + (after ? 1 : -1)];
              if (target) reorder(row.id, target.id, after);
            }}><GripVertical size={13} aria-hidden="true" /></button>
          <label className="ui-value-source-check"><input type="checkbox" aria-label={`启用第 ${index + 1} 项 ${modifierLabels[row.kind]}`} checked={row.enabled !== false} disabled={disabled} onChange={event => {
            const enabled = event.currentTarget.checked;
            onChange(value.map(item => item === row ? { ...item, enabled: enabled ? undefined : false } : item));
          }} /><span>{modifierLabels[row.kind]}</span></label>
          <button type="button" className="icon-button ui-value-source-delete" aria-label={`删除第 ${index + 1} 项 ${modifierLabels[row.kind]}`} title="删除修改器" disabled={disabled} onClick={() => {
            onChange(value.filter(item => item !== row));
            requestAnimationFrame(() => {
              const target = root.current?.querySelectorAll<HTMLElement>('.ui-value-source-delete')[Math.min(index, value.length - 2)];
              (target ?? root.current?.querySelector<HTMLElement>('[data-ui-value-add-modifier]'))?.focus({ preventScroll: true });
            });
          }}><X size={13} aria-hidden="true" /></button>
        </div>
        <div className="ui-value-source-row-fields"><ModifierFields row={row} sourceType={value.slice(0, index).some(item => item.enabled !== false && (item.kind === 'affix' || item.kind === 'format')) ? 'string' : sourceType} disabled={disabled || row.enabled === false} change={next => onChange(value.map(item => item === row ? next : item))} /></div>
      </li>)}
    </ol>}
    {kinds.length > 0 && <div className="ui-value-source-pair">
      <select data-ui-value-add-modifier aria-label="添加修改器类型" disabled={disabled || value.length >= 32} value={modifier} onChange={event => setModifier(event.currentTarget.value as typeof modifier)}>
        <option value="">选择修改器…</option>{kinds.map(kind => <option key={kind} value={kind}>{modifierLabels[kind]}</option>)}
      </select>
      <button type="button" className="icon-button" aria-label="添加修改器" title="添加修改器" disabled={disabled || !modifier || value.length >= 32} onClick={() => {
        if (modifier && kinds.includes(modifier)) onChange([...value, newModifier(modifier)]);
        setModifier('');
      }}><Plus size={14} aria-hidden="true" /></button>
    </div>}
    <span className="sr-only" aria-live="polite">{announcement}</span>
  </div>;
}

function previewSource(project: Project, pageId: string | undefined, design: ComponentValue | undefined, stack: UiValueStack, options: readonly UiValueSourceOption[]) {
  const context = uiValueSourceDesignContext(project, { pageId, design });
  const stepOutputs: Record<string, Record<string, ComponentValue>> = Object.create(null);
  const planInputs: Record<string, ComponentValue> = Object.create(null);
  const row: Partial<Record<Extract<UiValueAtom, { kind: 'row' }>['field'], ComponentValue>> = {};
  const system: Partial<Record<Extract<UiValueAtom, { kind: 'system' }>['field'], ComponentValue>> = {};
  for (const { atom, defaultValue } of options) {
    if (defaultValue === undefined) continue;
    if (atom.kind === 'stepOutput') (stepOutputs[atom.stepId] ??= Object.create(null))[atom.outputId] = defaultValue;
    if (atom.kind === 'planInput') planInputs[atom.inputId] = defaultValue;
    if (atom.kind === 'row') row[atom.field] = defaultValue;
    if (atom.kind === 'system') system[atom.field] = defaultValue;
  }
  const sourceContext: UiValueSourceContext = { ...context, stepOutputs, planInputs, row, system };
  try { return { value: evaluateUiValueStack(project, stack, sourceContext) }; }
  catch (error) { return error instanceof UiValueSourceUnavailableError && error.message.endsWith('不可用。') ? {} : { problem: error instanceof Error ? error.message : String(error) }; }
}

export function UiValueSourceEditor({ value, onChange, defaultOpen = false, inline = false, preview, children, ...props }: UiValueSourceEditorProps) {
  const { project, pageId, rowList, options, label, type, itemType, staticValue, allowDesign, disabled } = props;
  const id = useId(), host = useRef<HTMLDivElement>(null), anchor = useRef<HTMLElement>(undefined);
  const [open, setOpen] = useState(defaultOpen), [menu, setMenu] = useState<{ x: number; y: number }>();
  const savedKey = JSON.stringify(value), owner = JSON.stringify([project.id, project.ui.activeInstanceId, pageId, rowList, label, type, itemType]);
  const [failed, setFailed] = useState<{ value: UiValueStack; savedKey: string | undefined; owner: string; problem: string }>();
  const previousOwner = useRef(owner);
  useEffect(() => {
    if (previousOwner.current !== owner) { previousOwner.current = owner; setOpen(defaultOpen); setMenu(undefined); setFailed(undefined); }
  }, [owner, defaultOpen]);
  useEffect(() => { if (disabled) { setMenu(undefined); setFailed(undefined); } }, [disabled]);
  const candidates = useMemo(() => uiValueSourceOptions({ project, pageId, rowList, options }), [project, pageId, rowList, options]);
  const defaultBase: UiValueSource = allowDesign ? { kind: 'design' } : uiValueLiteral(type, staticValue, itemType);
  const draft = failed && failed.savedKey === savedKey && failed.owner === owner ? failed : undefined;
  const stack: UiValueStack = draft?.value ?? value ?? { version: 1, type, itemType, base: defaultBase };
  const modifiers = stack.modifiers ?? [], expanded = inline || open;
  const dynamic = !!value && (value.modifiers?.length || value.base.kind !== 'literal' && value.base.kind !== 'resource');
  const base = stack.base;
  const selectedType = base.kind === 'select' ? atomType(base.whenTrue, type, candidates) : undefined;
  const sourceType = base.kind === 'template' ? 'string' : base.kind === 'select'
    ? selectedType === atomType(base.whenFalse, type, candidates) ? selectedType : type
    : atomType(base, type, candidates);
  const proposed = (next: UiValueStack | undefined) => {
    if (disabled) return;
    const emptyDesign = next?.base.kind === 'design' && !next.modifiers?.length;
    const actual = emptyDesign ? undefined : next;
    try {
      if (actual) {
        const parsed = uiValueStackSchema.safeParse(actual);
        if (!parsed.success) {
          setFailed({ value: actual, savedKey, owner, problem: parsed.error.issues[0]?.message ?? '来源或修改器格式无效。' }); return;
        }
      }
      if (JSON.stringify(actual) !== savedKey && onChange(actual) === false) {
        setFailed({ value: actual ?? stack, savedKey, owner, problem: '此值未能应用。请检查来源、权限及编辑目标。' }); return;
      }
      setFailed(undefined);
    } catch (error) {
      setFailed({ value: actual ?? stack, savedKey, owner, problem: error instanceof Error ? error.message : String(error) });
    }
  };
  const edit = (patch: Partial<UiValueStack>) => proposed({ ...stack, ...patch });
  const reveal = () => {
    setOpen(true);
    requestAnimationFrame(() => host.current?.querySelector<HTMLElement>('[data-ui-value-base]')?.focus({ preventScroll: true }));
  };
  const restore = () => {
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      if (anchor.current?.isConnected && !anchor.current.matches(':disabled') && anchor.current.getClientRects().length) anchor.current.focus({ preventScroll: true });
      else host.current?.querySelector<HTMLElement>('[data-ui-source-badge], input:not(:disabled), select:not(:disabled), [tabindex="0"]')?.focus({ preventScroll: true });
    });
  };
  const close = () => { setOpen(false); setFailed(undefined); restore(); };
  const actions = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    if (inline || disabled || expanded || event.defaultPrevented || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)
      || event.target.closest('[data-ui-value-source]') !== event.currentTarget
      || event.target.closest('a, summary, .field-help, fieldset:disabled, [inert], button:not(.ui-value-source-badge, .ui-asset-thumbnail), [role="button"]:not(.ui-asset-thumbnail)')) return;
    event.preventDefault(); event.stopPropagation();
    anchor.current = event.target.closest<HTMLElement>('select, input, textarea, button, [tabindex]') ?? event.currentTarget;
    const rect = anchor.current.getBoundingClientRect();
    setMenu({ x: 'clientX' in event ? event.clientX : rect.left, y: 'clientY' in event ? event.clientY : rect.bottom });
  };
  const newBase = stack.base;
  const fallback = newBase.kind === 'literal' ? newBase.value : newBase.kind === 'resource' ? newBase.id : newBase.kind === 'design' ? staticValue
    : newBase.kind === 'select' || newBase.kind === 'template' ? undefined : candidates.find(option => atomKey(option.atom) === atomKey(newBase))?.defaultValue;
  const sample = expanded ? preview?.(stack) ?? previewSource(project, pageId, staticValue, stack, candidates) : undefined;
  const problem = draft?.problem ?? sample?.problem;
  return <div ref={host} className={`ui-value-source${inline ? ' ui-value-source-inline' : ''}`} data-ui-value-source data-ui-value-source-label={label}
    onContextMenu={actions} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') actions(event);
    }}>
    {!inline && dynamic ? <button type="button" className="ui-value-source-badge" data-ui-source-badge aria-label={`${label}来源与叠加`} aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      onClick={event => { anchor.current = event.currentTarget; if (expanded) close(); else reveal(); }} title={value ? uiValueStackSourceLabel(project, value, candidates) : undefined}>
      <span>{value ? uiValueStackSourceLabel(project, value, candidates) : '已设置来源'}</span>{modifiers.length > 0 && <small>＋{modifiers.length}</small>}
    </button> : !inline && !expanded ? children ?? <LiteralInput {...props} value={fallback ?? defaultValue(type)} onChange={next => proposed({ version: 1, type, itemType, base: fixedAtom(type, next) })} /> : null}
    {!expanded && draft && <p className="ui-value-source-problem" role="status">{draft.problem}</p>}
    {expanded && <div id={id} className="ui-value-source-editor" data-ui-value-source-editor aria-label={`${label}来源与叠加`} role="group" onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented || event.key !== 'Escape' || inline) return;
      event.stopPropagation(); event.preventDefault(); close();
    }}>
      {type === 'list' && !itemType && <label className="ui-value-source-line">列表项目类型<select aria-label="列表项目类型" value={stack.itemType ?? ''} disabled={disabled} onChange={event => {
        const next = event.currentTarget.value as UiValueItemType | '';
        edit({ itemType: next || undefined });
      }}><option value="">类型未限定</option>{uiValueItemTypes.map(item => <option key={item} value={item}>{uiValueTypeLabels[item]}</option>)}</select></label>}
      <SourcePicker {...props} itemType={stack.itemType ?? itemType} name="基础来源" value={stack.base} candidates={candidates} allowComposite onChange={base => edit({ base })}
        additionalTypes={type === 'string' && modifiers.some(row => row.kind === 'format' && row.enabled !== false) ? scalarTypes : undefined} />
      <ModifierList value={modifiers} type={type} sourceType={sourceType} disabled={disabled} onChange={rows => edit({ modifiers: rows.length ? rows : undefined })} />
      <output className="ui-value-source-preview" data-ui-value-preview aria-label={`${label}结果预览`}>
        <span>结果预览</span><strong>{sample?.value === undefined ? '运行时求值' : valueText(project, sample.value, type)}</strong>
      </output>
      {problem && <p className="ui-value-source-problem" role="status">{problem}</p>}
      <div className="ui-value-source-tools">
        {!!value && <button type="button" className="text-button" disabled={disabled} onClick={() => proposed(undefined)}>{allowDesign ? '恢复设计值' : '恢复默认值'}</button>}
        {draft && <button type="button" className="text-button" onClick={() => setFailed(undefined)}>撤销未应用修改</button>}
        {!inline && <button type="button" className="text-button" onClick={close}>收起</button>}
      </div>
    </div>}
    {menu && <ParameterContextMenu label={`${label}来源菜单`} x={menu.x} y={menu.y} close={() => { setMenu(undefined); restore(); }} actions={[
      { label: uiValueSourceCommand, run: reveal },
      ...(value ? [{ label: '恢复默认值', run: () => proposed(undefined) }] : []),
    ]} />}
  </div>;
}
