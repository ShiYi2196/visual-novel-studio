import type { ReactNode } from 'react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import { uiComponentFontSize } from '../core/ui';
import { applyUiDesignProperty, resetUiDesignProperty, uiDesignPropertyApplies } from '../core/ui-design-properties';
import { uiInspectorAppearanceStates, uiInspectorStateNames } from '../core/ui-inspector-appearance';
import { uiInspectorTextEffectProperties, uiInspectorTextProperties, uiInspectorTextStateProperties } from '../core/ui-inspector-content';
import { uiInspectorTextEffectSearchLabels } from '../core/ui-inspector-search';
import { uiComponentTheme } from '../core/ui-page-settings';
import type { UiProperty } from '../core/ui-properties';
import { UiAssetSelect } from './AssetPicker';
import { Field } from './components';
import type { AssetUrl } from './StageEditor';
import { UiPropertyGroup } from './UiPropertyGroup';
import { useUiPropertyControlPreview } from './UiPropertyControl';
import { uiDesignFieldEditors, type UiComponentEdit } from './ui-design-field-editors';
import './ui-common-appearance.css';

const textColors = { idle: 'textColor', hover: 'hoverTextColor', pressed: 'hoverTextColor', selected: 'selectedTextColor', disabled: 'disabledTextColor' } as const satisfies Record<UiButtonState, UiProperty>;
const shadowOffsets = ['shadowX', 'shadowY', 'shadowBlur', 'shadowSpread'] as const;

export function editableTextStyleProperties(project: Project, component: UiComponent, states: readonly UiButtonState[]) {
  return uiInspectorTextProperties.filter(property => uiDesignPropertyApplies(component, property, project)
    && (!uiInspectorTextStateProperties.some(key => key === property) || states.some(state => textColors[state] === property)));
}

/** The caller supplies the actual title object (which can be a child) and its edit scope. */
export function UiTextStyleFields({ project, component, edit, assetUrl, state = 'idle', onStateChange, sizeField, withinAppearance = false }: {
  project: Project; component: UiComponent; edit: UiComponentEdit; assetUrl: AssetUrl;
  state?: UiButtonState; onStateChange?: (state: UiButtonState) => void; sizeField?: ReactNode; withinAppearance?: boolean;
}) {
  const states = uiInspectorAppearanceStates(project, component);
  const active = states.includes(state) ? state : 'idle';
  const ownStateColors = uiDesignPropertyApplies(component, 'hoverTextColor', project);
  const colorProperty = ownStateColors ? textColors[active] : 'textColor';
  const { read, write, field, number, color } = uiDesignFieldEditors(project, component, edit);
  const supported = editableTextStyleProperties(project, component, states);
  // A linked size/effect may differ from the saved fallback. Use its design preview for
  // the status and size hint, but preserve the authored value when resetting other fields.
  const preview = useUiPropertyControlPreview(component);
  const configuredSize = preview.style?.fontSize ?? Number(read('fontSize').value);
  const displayedSize = uiComponentFontSize(preview, uiComponentTheme(project, component), project.width, project.height);
  const effects = uiInspectorTextEffectProperties;
  const outlineEnabled = (preview.style?.outlineWidth ?? 0) > 0;
  const shadowEnabled = shadowOffsets.some(key => (preview.style?.[key] ?? 0) !== 0) && Number(preview.style?.shadowOpacity ?? read('shadowOpacity').value) > 0;
  const canReset = (keys: readonly UiProperty[]) => keys.some(key => !component.propertyControls?.[key] && read(key).canReset);
  const reset = (keys: readonly UiProperty[]) => edit(c => {
    for (const key of keys) if (!c.propertyControls?.[key] && uiDesignPropertyApplies(c, key, project)) resetUiDesignProperty(c, key, project);
  }, { separate: true });

  return <div className="ui-text-style-fields" data-ui-text-style={component.id}>
    {field('font', '字体', <UiAssetSelect project={project} assetUrl={assetUrl} kind="font" label="字体" value={component.style?.fontAssetId} empty="沿用页面字体" onChange={value => write('font', value ?? '')} />)}
    {sizeField ?? number('fontSize', '字号')}
    {['text', 'button', 'chapterTitle'].includes(component.kind) && displayedSize !== configuredSize && <p className="ui-appearance-note limit">{configuredSize < 12 ? `设置${configuredSize}，当前显示12；此控件的文字最小显示12。` : `设置${configuredSize}，当前显示${displayedSize}，受高度限制。增加控件高度可以显示更大的字。`}</p>}
    {field('align', '文字对齐', <select aria-label="文字对齐" value={String(read('align').value)} onChange={event => write('align', event.target.value)}><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select>)}
    {!withinAppearance && onStateChange && ownStateColors && states.length > 1 && <Field label="颜色状态"><select aria-label="文字颜色状态" value={active} onChange={event => onStateChange(event.target.value as UiButtonState)}>{states.map(value => <option key={value} value={value}>{uiInspectorStateNames[value]}</option>)}</select></Field>}
    {color(colorProperty, !ownStateColors && states.length > 1 ? '共用文字颜色' : '文字颜色', ownStateColors && states.length > 1 ? `${uiInspectorStateNames[active]}文字 · ${read(colorProperty).source}${active === 'pressed' ? ' · 与鼠标经过共用文字颜色' : ''}` : undefined)}
    {uiDesignPropertyApplies(component, 'outlineWidth', project) && <UiPropertyGroup id="appearance-text-effects" title="文字效果" summary={[outlineEnabled ? '描边' : '', shadowEnabled ? '阴影' : ''].filter(Boolean).join(' · ') || '未启用'} searchKeywords={uiInspectorTextEffectSearchLabels(project, component)}>
      <Field label="文字描边"><input aria-label="文字描边" type="checkbox" checked={outlineEnabled} disabled={!!component.propertyControls?.outlineWidth} onChange={event => write('outlineWidth', event.target.checked ? Math.max(1, component.style?.outlineWidth ?? 1) : 0)} /></Field>
      {(outlineEnabled || component.propertyControls?.outlineWidth) && <>{number('outlineWidth', '描边宽度')}{color('outlineColor', '描边颜色')}{number('outlineOpacity', '描边不透明度 %', 100)}</>}
      <Field label="文字阴影"><input aria-label="文字阴影" type="checkbox" checked={shadowEnabled} disabled={!!component.propertyControls?.shadowOpacity} onChange={event => {
        const enabled = event.target.checked;
        edit(c => {
          if (c.propertyControls?.shadowOpacity) return;
          applyUiDesignProperty(project, c, 'shadowOpacity', enabled ? c.style?.shadowOpacity || .7 : 0);
          if (enabled && !shadowOffsets.some(key => (preview.style?.[key] ?? 0) !== 0)) {
            if (!c.propertyControls?.shadowY) applyUiDesignProperty(project, c, 'shadowY', 2);
            if (!c.propertyControls?.shadowBlur) applyUiDesignProperty(project, c, 'shadowBlur', 4);
          }
        });
      }} /></Field>
      {(shadowEnabled || shadowOffsets.some(key => component.propertyControls?.[key]) || component.propertyControls?.shadowOpacity) && <>
        <div className="ui-appearance-columns">{number('shadowX', '阴影横向偏移')}{number('shadowY', '阴影纵向偏移')}</div>
        <div className="ui-appearance-columns">{number('shadowBlur', '阴影柔化')}{number('shadowSpread', '阴影扩展')}</div>
        {color('shadowColor', '阴影颜色')}{number('shadowOpacity', '阴影不透明度 %', 100)}
      </>}
      <button type="button" className="text-button" disabled={!canReset(effects)} onClick={() => reset(effects)}>恢复文字效果</button>
    </UiPropertyGroup>}
    {!withinAppearance && <button type="button" className="text-button ui-text-style-reset" disabled={!canReset(supported)} title="恢复字体、字号、对齐、各状态文字颜色和文字效果；保留文案与参数关联。" onClick={() => reset(supported)}>恢复文字样式</button>}
  </div>;
}
