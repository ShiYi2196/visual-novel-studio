import type { Project, UiComponent } from '../core/model';
import { uiButtonShortcut, uiButtonTooltipDefault, uiButtonTooltipFollowsText, type UiButtonBehavior } from '../core/ui-button-behavior-state';
import { setUiButtonBehavior, uiButtonBehaviorInstalled } from '../core/ui-button-behaviors';
import { uiInspectorPageId } from '../core/ui-inspector-interaction';
import { uiInspectorSoundSearchLabels } from '../core/ui-inspector-search';
import { uiPageComponents } from '../core/ui-logic';
import { uiComponentTheme } from '../core/ui-page-settings';
import { uiPropertyControlFor, uiPropertyControlSourceName } from '../core/ui-property-control';
import { uiShortcutKey, uiShortcutKeys } from '../core/ui-shortcuts';
import { immutableAuthoringIndex } from './authoring-index';
import { componentName } from './UiNames';
import { Field } from './components';
import { useUiInspectorContext } from './UiInspectorContext';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiSoundAssetField } from './UiSoundAssetField';
import type { EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';

interface Props {
  project: Project; component: UiComponent;
  edit: EditUiComponent;
}

const soundTriggers = [
  { field: 'clickSoundId', property: 'clickSound', label: '点击时', short: '点击' },
  { field: 'hoverSoundId', property: 'hoverSound', label: '鼠标移入时', short: '移入' },
] as const;

export function UiInteractionSoundGroup({ project, component, edit, assetUrl, inline }: Props & { assetUrl: AssetUrl; inline?: boolean }) {
  const searching = !!useUiInspectorContext()?.query.trim();
  const button = component.kind === 'button', enabled = !button || uiButtonBehaviorInstalled(component, 'sound');
  const theme = uiComponentTheme(project, component), assets = immutableAuthoringIndex.assets(project);
  const summary = enabled && soundTriggers.flatMap(({ field, property, short }) => {
    const binding = component.propertyControls?.[property];
    if (binding) return [short + '：' + uiPropertyControlSourceName(project, binding)];
    const id = component[field] === undefined ? theme[field] : component[field];
    if (!id) return [];
    const asset = assets.byId.get(id);
    return [`${short}：${asset?.kind === 'audio' ? asset.name : '音频不可用'}`];
  }).join(' · ');
  return <UiPropertyGroup id="interaction-sounds" title={button ? '按钮音效' : '声音反馈'} summary={enabled ? summary || '不播放' : '已关闭'} inline={inline} searchKeywords={searching ? uiInspectorSoundSearchLabels(project, component) : []}>
    {button && <Field label="启用按钮音效"><input type="checkbox" aria-label="启用按钮音效" checked={enabled} onChange={event => {
      const next = event.target.checked;
      edit((target, draft) => setUiButtonBehavior(draft, target, 'sound', next), { separate: true });
    }} /></Field>}
    {enabled && soundTriggers.map(({ field, property, label }) => <Field key={field} label={label} uiProperty={property}>
      <UiSoundAssetField project={project} assetUrl={assetUrl} label={label} value={component[field]} inherit={{ label: '跟随页面', assetId: theme[field] }} onChange={value => edit(target => {
        if (value === undefined) delete target[field]; else target[field] = value;
      }, { separate: true })} />
    </Field>)}
  </UiPropertyGroup>;
}

export function UiButtonBehaviorFields({ project, component, edit, pageId, behavior }: Props & { pageId?: string; behavior: Exclude<UiButtonBehavior, 'sound'> }) {
  if (behavior === 'tooltip') return <>
    <Field label="悬停提示" uiProperty="tooltip" hint={component.tooltip === undefined && uiButtonTooltipFollowsText(component) ? '沿用按钮保存的提示文字' : undefined}><input aria-label="悬停提示" maxLength={200} value={uiButtonTooltipDefault(component)} onChange={event => edit(target => { target.tooltip = event.target.value; })} /></Field>
    {component.tooltip !== undefined && !uiPropertyControlFor(project, component, 'tooltip') && <button type="button" className="text-button" onClick={() => edit(target => { delete target.tooltip; }, { separate: true })}>恢复默认悬停提示</button>}
  </>;
  const owner = uiInspectorPageId(project, component, pageId), shortcut = uiShortcutKey(uiButtonShortcut(component));
  const conflicts = owner && shortcut ? uiPageComponents(project, owner).filter(other => other.id !== component.id && uiShortcutKey(uiButtonShortcut(other)) === shortcut) : [];
  return <>
    <Field label="快捷键"><select aria-label="按钮快捷键" value={shortcut ?? component.shortcut ?? ''} onChange={event => edit(target => { target.shortcut = event.target.value || undefined; })}>
      <option value="">无</option>{component.shortcut && !shortcut && <option value={component.shortcut} disabled>{component.shortcut}（自定义键，预演未支持）</option>}{Object.entries(uiShortcutKeys).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select></Field>
    {conflicts.length > 0 && <p className="muted ui-field-help">此页面的{conflicts.map(other => '“' + componentName(other) + '”').join('、')}也使用此键；会优先命中显示在上层的按钮。</p>}
  </>;
}
