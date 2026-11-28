import { RotateCcw } from 'lucide-react';
import type { Project, UiButtonState, UiComponent, UiSkin } from '../core/model';
import { uiFitNames } from '../core/ui';
import { uiInspectorAppearanceStates, uiInspectorSkinApplies, uiInspectorStateNames as stateLabels } from '../core/ui-inspector-appearance';
import { uiInspectorUsesTextSection } from '../core/ui-inspector-content';
import { uiAssetBinding, uiBoundAssetId } from '../core/ui-asset-binding';
import { applyUiDesignProperty, resetUiDesignProperty, uiDesignPropertyApplies } from '../core/ui-design-properties';
import type { UiProperty } from '../core/ui-properties';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiAssetSelect } from './AssetPicker';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiImageEffectsFields } from './UiImageEffectsFields';
import { UiInspectorOpacity } from './UiInspectorVisibility';
import { editableTextStyleProperties, UiTextStyleFields } from './UiTextStyleFields';
import { uiDesignFieldEditors, type UiComponentEdit } from './ui-design-field-editors';
import type { AssetUrl } from './StageEditor';
import './ui-common-appearance.css';

export { UiDesignColorField } from './UiDesignColorField';

const backgroundProperties: Record<UiButtonState, UiProperty> = { idle: 'background', hover: 'hoverBackground', pressed: 'pressedBackground', selected: 'selectedBackground', disabled: 'disabledBackground' };
const imageProperties: Record<UiButtonState, UiProperty> = { idle: 'idleImage', hover: 'hoverImage', pressed: 'pressedImage', selected: 'selectedImage', disabled: 'disabledImage' };
const repeatedKinds: ReadonlySet<UiComponent['kind']> = new Set(['choiceList', 'saveSlots', 'historyList', 'galleryGrid', 'musicTrackList', 'voiceCollection', 'chapterList', 'pauseMenu']);
const imageEffectProperties: readonly UiProperty[] = ['imageCropX', 'imageCropY', 'imageCropWidth', 'imageCropHeight', 'imageFlipX', 'imageFlipY', 'imageTint'];

function skinSource(project: Project, component: UiComponent, state: UiButtonState) {
  const binding = uiAssetBinding(project, component);
  const skin = component.kind === 'image' ? { ...component.skin, idle: uiBoundAssetId(project, component, binding?.initial) } : component.skin;
  if (skin?.[state]) return { value: skin[state], source: state === 'idle' && component.kind === 'image' ? binding ? '来自图片参数' : '来自图片内容' : '本控件' };
  if ((state === 'pressed' || state === 'selected') && skin?.hover) return { value: skin.hover, source: '沿用鼠标经过图片' };
  if (state !== 'idle' && skin?.idle) return { value: skin.idle, source: '沿用普通图片' };
  return { value: undefined, source: '未设置图片' };
}

/** Common appearance fields share defaults and resets with the design adapter;
 * repeated/native controls expose only the surfaces their renderer consumes. */
export function UiCommonAppearance({ project, component, edit, assetUrl, state = 'idle', onStateChange, includeVisibility = true, compact = false }: {
  project: Project; component: UiComponent; edit: UiComponentEdit; assetUrl: AssetUrl;
  state?: UiButtonState; onStateChange?: (state: UiButtonState) => void; includeVisibility?: boolean;
  compact?: boolean;
}) {
  const availableStates = uiInspectorAppearanceStates(project, component);
  const activeState = availableStates.includes(state) ? state : 'idle';
  const repeated = repeatedKinds.has(component.kind), skin = uiInspectorSkinApplies(project, component), hasBrightness = skin || component.kind === 'image';
  const textInAppearance = !uiInspectorUsesTextSection(component) && component.kind !== 'button' && uiDesignPropertyApplies(component, 'textColor', project);
  const hasBorder = uiDesignPropertyApplies(component, 'borderWidth', project);
  const { read, number, color } = uiDesignFieldEditors(project, component, edit);
  const supportedStateColor = !repeated && (component.kind === 'button' || component.kind === 'text' || component.kind === 'image');
  const backgroundProperty = supportedStateColor ? backgroundProperties[activeState] : 'background';
  const image = skinSource(project, component, activeState);
  const hasImageControl = !!component.propertyControls?.image || availableStates.some(key => !!component.propertyControls?.[imageProperties[key]]);
  const skinFit = component.skin?.fit ?? 'stretch';

  const resetProperties: UiProperty[] = includeVisibility ? ['opacity'] : [];
  if (uiDesignPropertyApplies(component, 'background', project)) resetProperties.push('background');
  if (supportedStateColor && availableStates.length > 1) resetProperties.push('hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground');
  if (component.kind === 'progress') resetProperties.push('selectedBackground');
  if (textInAppearance) resetProperties.push(...editableTextStyleProperties(project, component, availableStates));
  if (hasBorder) resetProperties.push('borderWidth', 'borderColor', 'radius');
  const stateImages = skin && component.kind !== 'image' && availableStates.some(key => !component.propertyControls?.[imageProperties[key]] && component.skin?.[key] !== undefined);
  const stateBrightness = hasBrightness && availableStates.some(key => component.skin?.brightness?.[key] !== undefined);
  const canResetSkinFit = skin && component.kind !== 'image' && (component.skin?.fit !== undefined || component.skin?.borders !== undefined);
  const canResetGroup = resetProperties.some(property => !component.propertyControls?.[property] && read(property).canReset) || stateImages || stateBrightness || canResetSkinFit || component.kind === 'image' && imageEffectProperties.some(property => !component.propertyControls?.[property] && read(property).canReset) || includeVisibility && component.style?.playerOpacity !== undefined;
  const groupHasControls = [...resetProperties, ...(component.kind === 'image' ? imageEffectProperties : []), ...(skin ? availableStates.map(key => imageProperties[key]) : [])].some(property => component.propertyControls?.[property]);

  const skinConfigured = !!(component.skin?.idle || component.skin?.hover || component.skin?.pressed || component.skin?.selected || component.skin?.disabled || component.propertyControls?.idleImage || component.propertyControls?.hoverImage);
  const skinFields = <>
    {skin && component.kind !== 'image' && <div className="ui-design-property" data-ui-design-field={imageProperties[activeState]}>
      <div className="ui-design-property-control"><Field label={`${stateLabels[activeState]}图片`} uiProperty={imageProperties[activeState]}><UiAssetSelect project={project} assetUrl={assetUrl} kind="image" label={`${stateLabels[activeState]}图片`} value={component.skin?.[activeState]}
        empty={image.value && component.skin?.[activeState] === undefined ? image.source : activeState === 'idle' ? '使用背景颜色' : '沿用其他状态'} onChange={value => edit(c => {
          if (c.kind === 'button') applyUiDesignProperty(project, c, imageProperties[activeState], value ?? '');
          else if (value) c.skin = { ...c.skin, [activeState]: value };
          else if (c.skin) delete c.skin[activeState];
        })} /></Field>
        {component.skin?.[activeState] !== undefined && !component.propertyControls?.[imageProperties[activeState]] && <button type="button" className="ui-design-reset" aria-label={`恢复${stateLabels[activeState]}图片`} title={`恢复${stateLabels[activeState]}图片`} onClick={() => edit(c => { if (c.skin && !c.propertyControls?.[imageProperties[activeState]]) delete c.skin[activeState]; }, { separate: true })}><RotateCcw size={12} aria-hidden="true" /></button>}
      </div><small className="ui-design-source" data-ui-design-source={imageProperties[activeState]}>{image.source}{image.value && component.skin?.[activeState] === undefined ? ` · ${project.assets.find(asset => asset.id === image.value)?.name ?? '素材已移除'}` : ''}</small>
    </div>}
    {hasBrightness && (image.value || component.assetParameterId || hasImageControl || component.skin?.brightness?.[activeState] !== undefined) && <div className="ui-design-property" data-ui-design-field={`brightness.${activeState}`}>
      <div className="ui-design-property-control"><Field label="图片亮度 %"><NumberInput aria-label="图片亮度 %" min={0} max={100} step={1} value={Math.round((component.skin?.brightness?.[activeState] ?? 1) * 100)} onChange={event => edit(c => { c.skin = { ...c.skin, brightness: { ...c.skin?.brightness, [activeState]: Number(event.target.value) / 100 } }; })} /></Field>
        {component.skin?.brightness?.[activeState] !== undefined && <button type="button" className="ui-design-reset" aria-label="恢复图片亮度" title="恢复图片亮度" onClick={() => edit(c => { if (c.skin?.brightness) delete c.skin.brightness[activeState]; }, { separate: true })}><RotateCcw size={12} aria-hidden="true" /></button>}
      </div><small className="ui-design-source" data-ui-design-source={`brightness.${activeState}`}>{component.skin?.brightness?.[activeState] === undefined ? '原图亮度' : '本控件'}{activeState === 'disabled' && !component.skin?.disabled ? ' · 未指定不可用图片时，还会自动降低图片不透明度' : ''}</small>
    </div>}
    {skin && component.kind !== 'image' && <UiPropertyGroup id="appearance-skin-fit" title="图片缩放" summary={uiFitNames[skinFit]} searchKeywords="图片 缩放 拉伸 完整显示 裁切 九宫格 边距">
      <p className="ui-appearance-note">全部状态共用这组图片缩放设置。</p>
      <Field label="图片缩放方式"><select aria-label="图片缩放方式" value={skinFit} onChange={event => edit(c => { c.skin = { ...c.skin, fit: event.target.value as UiSkin['fit'] }; })}>{Object.entries(uiFitNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      {skinFit === 'nineSlice' && <><p className="ui-appearance-note">保持四角大小，拉伸边缘与中间。边距使用原图片像素。</p><div className="ui-appearance-columns">{(['left', 'top', 'right', 'bottom'] as const).map(edge => {
        const label = `${{ left: '左', top: '上', right: '右', bottom: '下' }[edge]}边距`;
        return <Field key={edge} label={label}><NumberInput aria-label={label} min={0} step={1} value={component.skin?.borders?.[edge] ?? 12} onChange={event => edit(c => { c.skin = { ...c.skin, borders: { left: 12, top: 12, right: 12, bottom: 12, ...c.skin?.borders, [edge]: Number(event.target.value) } }; })} /></Field>;
      })}</div></>}
      <button type="button" className="text-button" aria-label="恢复图片缩放" disabled={!canResetSkinFit} onClick={() => edit(c => { if (c.skin) { delete c.skin.fit; delete c.skin.borders; } }, { separate: true })}>恢复图片缩放</button>
    </UiPropertyGroup>}
  </>;

  return <div className="ui-common-appearance">
    {onStateChange && availableStates.length > 1 && <div className="ui-appearance-state"><Field label="预览状态" hint={repeated ? '预览列表条目在此状态下的样子。' : component.parentId && component.kind !== 'button' ? '此控件跟随父对象的交互状态。' : '只切换编辑预览，不会改变游戏里的按钮行为。'}>
      <select aria-label="外观预览状态" value={activeState} onChange={event => onStateChange(event.target.value as UiButtonState)}>{availableStates.map(value => <option value={value} key={value}>{stateLabels[value]}</option>)}</select>
    </Field></div>}

    {!compact && skinFields}
    {uiDesignPropertyApplies(component, 'background', project) && <>
      {color(backgroundProperty, component.kind === 'progress' ? '轨道颜色' : repeated ? '条目普通背景颜色' : '背景颜色', availableStates.length > 1 && !repeated ? `${stateLabels[supportedStateColor ? activeState : 'idle']}背景 · ${read(backgroundProperty).source}` : undefined)}
      {image.value && (component.kind === 'button' || repeated) && <p className="ui-appearance-note">使用图片时，背景颜色只在该状态没有可用图片时显示。</p>}
    </>}
    {component.kind === 'progress' && color('selectedBackground', '填充颜色')}

    {compact && hasBorder && <div className="ui-appearance-columns">{number('borderWidth', '边框宽度')}{number('radius', '圆角半径')}</div>}
    {compact && hasBorder && Number(read('borderWidth').value) > 0 && color('borderColor', '边框颜色')}
    {compact && skin && component.kind !== 'image' && <UiPropertyGroup id="appearance-skin" title="贴图与状态图" summary={skinConfigured ? '已设置贴图' : '使用纯色'} defaultOpen={skinConfigured} searchKeywords="普通图片 鼠标经过图片 按住图片 开启图片 不可用图片 图片缩放 九宫格 图片亮度">
      {skinFields}
    </UiPropertyGroup>}
    {compact && component.kind === 'image' && hasBrightness && (image.value || component.assetParameterId || hasImageControl || component.skin?.brightness?.[activeState] !== undefined) && <div className="ui-design-property" data-ui-design-field={`brightness.${activeState}`}>
      <div className="ui-design-property-control"><Field label="图片亮度 %"><NumberInput aria-label="图片亮度 %" min={0} max={100} step={1} value={Math.round((component.skin?.brightness?.[activeState] ?? 1) * 100)} onChange={event => edit(c => { c.skin = { ...c.skin, brightness: { ...c.skin?.brightness, [activeState]: Number(event.target.value) / 100 } }; })} /></Field>
        {component.skin?.brightness?.[activeState] !== undefined && <button type="button" className="ui-design-reset" aria-label="恢复图片亮度" title="恢复图片亮度" onClick={() => edit(c => { if (c.skin?.brightness) delete c.skin.brightness[activeState]; }, { separate: true })}><RotateCcw size={12} aria-hidden="true" /></button>}
      </div><small className="ui-design-source" data-ui-design-source={`brightness.${activeState}`}>{component.skin?.brightness?.[activeState] === undefined ? '原图亮度' : '本控件'}</small>
    </div>}

    {textInAppearance && <UiPropertyGroup id="appearance-text" title="文字" summary={`${read('fontSize').value}px`} searchKeywords="字体 字号 文字颜色 文字对齐 左对齐 居中 右对齐 描边 阴影" defaultOpen>
        <UiTextStyleFields project={project} component={component} edit={edit} assetUrl={assetUrl} state={activeState} withinAppearance />
        {repeated && <p className="ui-appearance-note">这是条目的默认文字；内部单独设置的文字继续使用自己的样式。</p>}
    </UiPropertyGroup>}

    {!compact && hasBorder && <UiPropertyGroup id="appearance-frame" title="边框与圆角" summary={`${Number(read('borderWidth').value)}px · 圆角 ${Number(read('radius').value)}px`} searchKeywords="描边 边框颜色 边框宽度 圆角 半径">
      <div className="ui-appearance-columns">{number('borderWidth', '边框宽度')}{number('radius', '圆角半径')}</div>
      {Number(read('borderWidth').value) > 0 && color('borderColor', '边框颜色')}
      {Number(read('radius').value) > 0 && <p className="ui-appearance-note">圆角只作用于自身背景和图片；子控件及文字阴影保持原来的显示范围。</p>}
    </UiPropertyGroup>}

    {component.kind === 'image' && <UiImageEffectsFields project={project} component={component} edit={edit} />}
    {includeVisibility && <UiInspectorOpacity project={project} component={component} edit={edit} />}
    {(!compact || canResetGroup) && <>
      {groupHasControls && <p className="ui-appearance-note">恢复本组外观只影响未关联项；已关联项的原设计默认值保留。</p>}
      <button type="button" className="text-button" aria-label="恢复本组外观" disabled={!canResetGroup} onClick={() => edit(c => {
        for (const property of resetProperties) if (!c.propertyControls?.[property]) resetUiDesignProperty(c, property, project);
        if (includeVisibility && c.style) delete c.style.playerOpacity;
        if (c.kind === 'image') for (const property of imageEffectProperties) if (!c.propertyControls?.[property]) resetUiDesignProperty(c, property);
        if (hasBrightness && c.skin?.brightness) for (const key of availableStates) delete c.skin.brightness[key];
        if (skin && c.skin) {
          for (const key of availableStates) {
            if (c.kind !== 'image' && !c.propertyControls?.[imageProperties[key]]) delete c.skin[key];
          }
          if (c.kind !== 'image') { delete c.skin.fit; delete c.skin.borders; }
        }
      }, { separate: true })}>恢复本组外观</button>
    </>}
  </div>;
}
