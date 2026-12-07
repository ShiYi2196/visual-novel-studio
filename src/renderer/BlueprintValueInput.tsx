import { immutableAuthoringIndex } from './authoring-index';
import './blueprint-value-input.css';
import { uiAuthoringPages as uiPages } from '../core/ui-page-authoring-visibility';
import { uiComponentTargetLabels, uiScriptTextTargetIds } from '../core/ui-component-targets';
import type { UiAuthoringIndex } from '../core/authoring-index';
import { NumberInput } from './NumberInput';
import type { Asset, AssetCategory, Project, BlueprintValue, VariableValue, UiComponent } from '../core/model';
import { isUiTransform } from '../core/ui-transform-value';
import { UiTransformInput } from './UiTransformInput';
import { blueprintScreens, defaultBlueprintValue, type BlueprintDataType } from '../core/blueprint';
import { uiPageNames } from './UiNames';

import { AssetReferenceInput } from './AssetReferenceInput';
import { StoryPassagePicker, StoryPassageReference } from './StoryPlaybackFields';

const componentLabels = new WeakMap<UiAuthoringIndex, ReturnType<typeof uiComponentTargetLabels>>();
const textTargets = new WeakMap<Project, ReadonlySet<string>>();

function blueprintComponentChoices(project: Project, index: UiAuthoringIndex, value: BlueprintValue | undefined, kind: UiComponent['kind'] | undefined, ids: string[] | undefined, writesText: boolean) {
  let labels = componentLabels.get(index);
  if (!labels) {
    labels = uiComponentTargetLabels(index.all, { scopeLabel: item => item.page === 'custom' ? index.customPageByComponentId.get(item.id)?.name ?? uiPageNames.custom : uiPageNames[item.page] });
    componentLabels.set(index, labels);
  }
  let compatible = writesText ? textTargets.get(project) : undefined;
  if (writesText && !compatible) {
    compatible = new Set([...index.byPage].flatMap(([pageId, peers]) => [...uiScriptTextTargetIds(project, peers, pageId)]));
    textTargets.set(project, compatible);
  }
  const allowed = ids && new Set(ids);
  return labels.flatMap(({ component, label }) => {
    const { id } = component;
    const eligible = (!kind || component.kind === kind) && (!allowed || allowed.has(id)) && (!writesText || compatible?.has(id));
    if (!eligible && (id !== value || !writesText && !!kind && component.kind !== kind)) return [];
    const unavailable = writesText && !eligible;
    return [{ id, name: unavailable ? `${label}（原目标当前不可写文字）` : label, unavailable }];
  });
}

type ValueInputProps = {
  project: Project; type: BlueprintDataType; value?: BlueprintValue;
  label: string; assetKind?: Asset['kind'] | 'all'; assetCategory?: AssetCategory | 'all'; componentKind?: UiComponent['kind']; componentIds?: string[]; writesText?: boolean; unit?: string; min?: number; max?: number; step?: number | 'any'; disabled?: boolean; compact?: boolean;
};
export function BlueprintValueInput(props: ValueInputProps & { type: Exclude<BlueprintDataType, 'uiTransform' | 'any'>; onChange: (value: VariableValue | undefined) => void }): React.JSX.Element;
export function BlueprintValueInput(props: ValueInputProps & { onChange: (value: BlueprintValue | undefined) => void }): React.JSX.Element;
export function BlueprintValueInput({ project, type, value, onChange, label, assetKind, assetCategory, componentKind, componentIds, writesText = false, unit, min, max, step = 'any', disabled = false, compact = false }: ValueInputProps & { onChange(value: BlueprintValue | undefined): void }) {
  const actualType = type === 'any' ? value === undefined ? 'string' : typeof value === 'object' ? 'uiTransform' : typeof value as 'number' | 'string' | 'boolean' : type;
  const invalidType = value !== undefined && (actualType === 'uiTransform' ? !isUiTransform(value) : actualType === 'number' ? typeof value !== 'number' || !Number.isFinite(value) : actualType === 'boolean' ? typeof value !== 'boolean' : typeof value !== 'string');
  const uiIndex = actualType === 'component' ? immutableAuthoringIndex.ui(project) : undefined;
  const choices: readonly { id: string; name: string; unavailable?: boolean }[] | undefined = actualType === 'character' ? project.characters : actualType === 'scene' ? project.scenes
      : actualType === 'ui' ? [...uiPages(project).filter(page => !page.disabled || page.id === value).map(page => ({ id: page.id, name: page.name })), ...(typeof value === 'string' && Object.hasOwn(blueprintScreens, value) ? [{ id: value, name: blueprintScreens[value] + '（旧名称兼容）' }] : [])] : uiIndex ? blueprintComponentChoices(project, uiIndex, value, componentKind, componentIds, writesText) : undefined;
  const control = actualType === 'uiTransform' ? <UiTransformInput label={label} value={isUiTransform(value) ? value : undefined} disabled={disabled} onChange={onChange} /> : actualType === 'asset' ? <AssetReferenceInput compact={compact} project={project} kind={assetKind} category={assetCategory} value={typeof value === 'string' ? value : undefined} onChange={onChange} label={label} disabled={disabled} /> : choices ? <select aria-label={label} disabled={disabled} value={String(value ?? '')} onChange={event => onChange(event.target.value || undefined)}>
    <option value="">{actualType === 'component' && writesText ? choices.some(item => !item.unavailable) ? '请选择可写文字组件' : '没有可写文字组件' : '请选择' + (actualType === 'character' ? '角色' : actualType === 'scene' ? '场景' : actualType === 'component' ? '组件' : '界面')}</option>
    {value && !choices.some(item => item.id === value) ? <option value={String(value)}>原选择已不存在，请重新选择</option> : null}
    {choices.map(item => <option key={item.id} value={item.id} disabled={item.unavailable}>{item.name}</option>)}
  </select> : actualType === 'boolean' ? <select aria-label={label} disabled={disabled} value={value === undefined ? '' : invalidType ? '__invalid__' : String(value)} onChange={event => onChange(event.target.value === '' ? undefined : event.target.value === 'true')}>
    {value === undefined && <option value="">请选择</option>}{invalidType && <option value="__invalid__" disabled>无效开关值 · {String(value)}</option>}<option value="true">是</option><option value="false">否</option>
  </select> : <NumberInput aria-label={label} disabled={disabled} type={actualType === 'number' ? 'number' : 'text'} min={min} max={max} step={step} value={value === undefined ? '' : String(value)}
    onChange={event => {
      if (actualType !== 'number') onChange(event.target.value);
      else if (event.target.value === '') onChange(undefined);
      else if (Number.isFinite(event.target.valueAsNumber)) onChange(event.target.valueAsNumber);
    }} />;
  return <div className="blueprint-value-input" data-invalid={invalidType || undefined} data-value-unit={actualType === 'number' ? unit : undefined}>
    {type === 'any' && <select className="blueprint-value-kind" aria-label={`${label}的值类型`} disabled={disabled} value={actualType} onChange={event => onChange(defaultBlueprintValue(event.target.value as BlueprintDataType))}>
      <option value="string">文字</option><option value="number">数值</option><option value="boolean">开关</option><option value="uiTransform">界面变换</option>
    </select>}
    {actualType === 'story' ? compact ? <StoryPassageReference project={project} value={typeof value === 'string' ? value : undefined} onChange={onChange} label={label} disabled={disabled} /> : <fieldset disabled={disabled} aria-label={label} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><StoryPassagePicker project={project} value={typeof value === 'string' ? value : undefined} onChange={onChange} /></fieldset> : control}{actualType === 'number' && unit && <small className="blueprint-value-unit" title={unit}>{unit}</small>}{invalidType && <small className="blueprint-value-error" role="status">原值类型不符（{typeof value === 'number' ? '数值' : typeof value === 'boolean' ? '开关' : '文字'}）；请重新输入，不会自动转换。</small>}
  </div>;
}
