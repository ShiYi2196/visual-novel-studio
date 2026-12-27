import type { Project, UiButtonState, UiComponent } from '../core/model';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiAssetBinding, uiAssetBindingCandidates } from '../core/ui-asset-binding';
import { uiComponentCatalog } from '../core/ui-component-catalog';
import { uiInspectorIsInput, type UiInspectorContentFields } from '../core/ui-inspector-content';
import { uiInspectorSlicingLabels } from '../core/ui-inspector-appearance';
import { uiFitNames } from '../core/ui';
import { setUiImageMode, uiImageModeNames, uiLegacyImageFill, type UiImageMode } from '../core/ui-image';
import { requireProjectFormat, uiCaptionProjectFormat, uiControllerReuseProjectFormat } from '../core/project-format';
import { uiPropertyControlFor } from '../core/ui-property-control';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiAssetSelect } from './AssetPicker';
import { bindingNames } from './UiNames';
import { UiPreferenceFields } from './PlayerPreferences';
import { useUiPropertyExternallyDriven } from './UiPropertyControl';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiImageScaleFields } from './UiImageScaleFields';
import { SpinePlaybackFields } from './SpinePreview';
import type { AssetUrl } from './StageEditor';
import type { EditUiComponent } from './editor';
import type { UiComponentEdit } from './ui-design-field-editors';

export { uiInspectorContentSummary } from '../core/ui-inspector-content';

const systemContent: Partial<Record<UiComponent['kind'], string>> = {
  pauseMenu: '此控件整组显示内置暂停按钮，可调整整个区域和按钮共用外观。需要逐个设计时，可用独立按钮替代此控件，并在“页面设置 → 页面行为”关闭“显示系统默认内容”。',
  chapterTitle: '此控件保留旧版章节标题显示，文字来自剧情播放时传入的标题与副标题。这里调整标题区域和文字外观；当前章节演出在时间轴中编辑。',
  messageBox: '这是旧版确认对话框控件，目前仅显示它保存的说明文字。实际提示与确认、取消按钮由页面提供；在消息框页“添加组件 → 创建确认框布局”可生成可分别编辑的文字和按钮。',
  staffRoll: '在“名单文字”中按行填写制作人员，游戏中可滚动查看。这里设置名单显示区域与共用字体、字号和颜色。',
  keyboard: '此控件提供内置字母、数字和退格按键，用于当前文字输入。这里调整键盘区域及标题文字外观；键位与按键行为由系统提供，提交方式跟随正在进行的输入。',
  gameOver: '此控件整组显示游戏结束标题与“重新开始”“返回标题”按钮。这里调整整个区域及标题外观；需要分别设计按钮时，可用独立文字和按钮替代，并在页面设置中关闭系统默认内容。',
};

export function UiInspectorTextField({ project, component, edit }: {
  project: Project; component: UiComponent; edit: UiComponentEdit;
}) {
  const driven = useUiPropertyExternallyDriven('text');
  if (driven) return null;
  const binding = component.binding;
  if (!binding) return <Field label="文字" uiProperty="text">
    <input aria-label="文字" value={component.text} onChange={event => edit(target => { target.text = event.target.value; })} />
  </Field>;
  const name = bindingNames[binding];
  return <>
    <Field label="文字" uiProperty="text"><span>{name}</span></Field>
    <p className="ui-inspector-source" role="note">
      {uiPropertyControlFor(project, component, 'text') ? `文字属性关联优先；解除属性关联后仍使用旧绑定「${name}」。` : '此文字沿用旧绑定。'}
      {(binding === 'speaker' || binding === 'dialogue') && '可在「对白显示」组件中接入这段文字。'}{' '}
      <button type="button" className="text-button" title="只移除旧绑定，保留原文字、样式和属性关联。" onClick={() => edit(target => {
        if (target.binding === binding) delete target.binding;
      }, { separate: true })}>解除旧绑定</button>
    </p>
  </>;
}

function UiImageModeFields({ component, imageMode, edit }: { component: UiComponent; imageMode: UiImageMode; edit: EditUiComponent }) {
  const changeImageMode = (mode: UiImageMode) => edit(target => setUiImageMode(target, mode), { separate: true });
  return <>
    <div className="segmented ui-image-modes" role="group" aria-label="图像类型">
      {(Object.keys(uiImageModeNames) as UiImageMode[]).map(mode => <button type="button" key={mode} aria-pressed={imageMode === mode} className={imageMode === mode ? 'active' : undefined} onClick={() => { if (imageMode !== mode) changeImageMode(mode); }}>{uiImageModeNames[mode]}</button>)}
    </div>
    {imageMode === 'image' && uiLegacyImageFill(component) && <UiPropertyGroup id="legacy-image-fill" title="旧版图片底色" searchKeywords="兼容 图片 背景 颜色">
      <button type="button" className="text-button" onClick={() => changeImageMode('image')}>仅显示图片</button>
    </UiPropertyGroup>}
  </>;
}

/** Source editing is separate from appearance: changing a state never changes text or an asset binding. */
export function UiInspectorContent({ project, component, peers, edit, assetUrl, onParameter, fields, controlledInput, previewRows, state = 'idle' }: {
  project: Project; component: UiComponent; peers: UiComponent[]; edit: EditUiComponent;
  assetUrl: AssetUrl; onParameter?: (id: string) => void;
  fields: UiInspectorContentFields; controlledInput?: UiComponent;
  previewRows?: readonly UiHierarchyRow[]; state?: UiButtonState;
}) {
  if (!component.objectId) return null;
  const { imageMode, mediaDriven } = fields;
  const isControl = uiInspectorIsInput(component);
  const boundAsset = uiAssetBinding(project, component);
  const assetKind = uiComponentCatalog[component.kind].asset;
  const materialName = component.kind === 'video' ? '视频素材' : component.kind === 'spine' ? '骨骼素材' : '图片素材';
  const mediaControl = component.kind === 'image' || component.kind === 'video' ? uiPropertyControlFor(project, component, component.kind) : undefined;
  return <>
    {fields.text && <UiInspectorTextField project={project} component={component} edit={edit} />}
    {fields.title && <Field label="标题">
      <input aria-label="控件标题" value={component.text} onChange={event => edit(target => { target.text = event.target.value; })} />
    </Field>}
    {fields.textLayout && <Field label="文字排版"><select aria-label="文字排版" value={component.style?.textBox ?? ''} onChange={event => {
      const caption = event.currentTarget.value === 'caption';
      edit((target, draft) => {
        if (caption) { (target.style ??= {}).textBox = 'caption'; requireProjectFormat(draft, uiCaptionProjectFormat); }
        else if (target.style) delete target.style.textBox;
      }, { separate: true });
    }}><option value="">正文（从顶部滚动）</option><option value="caption">标题（垂直居中）</option></select></Field>}
    {component.kind === 'staffRoll' && <Field label="名单文字" hint="保留换行、空行和缩进；游戏中可滚动查看。">
      <textarea aria-label="名单文字" rows={6} value={component.text} onChange={event => edit(c => { c.text = event.target.value; })} />
    </Field>}
    {imageMode && !component.tableFieldId && <UiImageModeFields component={component} imageMode={imageMode} edit={edit} />}
    {assetKind && imageMode !== 'color' && !component.tableFieldId && <>
      {fields.thumbnail && <Field label="本行缩略图" hint="游戏中显示这个条目的截图或已解锁图片；没有缩略图时使用下方备用图片。"><input aria-label="使用本行缩略图" type="checkbox" checked={!!component.recordImage} disabled={!component.recordImage && (!!component.assetParameterId || !!mediaControl)} onChange={event => edit((target, draft) => { target.recordImage = event.target.checked ? 'thumbnail' : undefined; if (target.recordImage) requireProjectFormat(draft, uiControllerReuseProjectFormat); }, { separate: true })} /></Field>}
      {!mediaDriven && !component.recordImage && assetKind === 'image' && component.assetParameterId && <p className="ui-inspector-source" role="note">
        {mediaControl ? '图片属性关联优先；保留的旧素材参数' : '旧素材参数'}：{boundAsset?.name ?? '已失效'}。
        {boundAsset && onParameter && <button type="button" className="text-button" onClick={() => onParameter(boundAsset.id)}>查看来源参数</button>}
        <button type="button" className="text-button" onClick={() => edit(target => { if (target.assetParameterId === component.assetParameterId) delete target.assetParameterId; }, { separate: true })}>解除旧素材关联</button>
      </p>}
      {!mediaDriven && !component.recordImage && assetKind === 'video' && <Field label={mediaControl ? '默认视频来源' : '视频来源'} hint={mediaControl ? '此默认来源已保留；解除素材属性关联后才会恢复。下方属性关联生效时，空参数会清空素材。' : '跟随素材参数时，参数为空会显示下方素材。'}>
        <select aria-label="视频来源" value={component.assetParameterId ?? ''} onChange={event => edit(target => { target.assetParameterId = event.target.value || undefined; })}>
          <option value="">固定视频</option>
          {uiAssetBindingCandidates(project, component).map(variable => <option key={variable.id} value={variable.id}>参数：{variable.name}</option>)}
          {!!component.assetParameterId && !boundAsset && <option value={component.assetParameterId}>参数已删除或类型不符</option>}
        </select>
        {boundAsset && onParameter && <button type="button" className="text-button" onClick={() => onParameter(boundAsset.id)}>查看来源参数</button>}
      </Field>}
      <Field label={component.recordImage ? '备用图片' : mediaDriven || !mediaControl && component.assetParameterId ? '参数为空时显示' : assetKind === 'image' ? '默认图片' : materialName} uiProperty={mediaDriven || component.recordImage ? undefined : assetKind === 'spine' ? 'spineAsset' : assetKind}>
        <UiAssetSelect project={project} assetUrl={assetUrl} kind={assetKind} label={materialName} value={component.assetId} empty={assetKind === 'image' ? '无默认图片' : undefined} onChange={value => edit(c => {
          c.assetId = value;
          if (c.kind === 'spine') c.spine = { ...c.spine, animation: project.assets.find(asset => asset.id === value)?.spine?.animations[0]?.name, skin: undefined };
        })} />
      </Field>
    </>}
    {imageMode === 'image' && <>
      <Field label="图片缩放" uiProperty="imageFit"><select aria-label="图片缩放" value={component.style?.imageFit ?? 'contain'} onChange={event => edit(c => { c.style = { ...c.style, imageFit: event.target.value as NonNullable<UiComponent['style']>['imageFit'] }; })}>
        {Object.entries(uiFitNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></Field>
      <UiImageScaleFields project={project} component={component} peers={peers} previewRows={previewRows} state={state} edit={edit} assetUrl={assetUrl} />
      {component.style?.imageFit === 'nineSlice' && <UiPropertyGroup id="image-slicing" title="九宫格边距" defaultOpen summary="源图像素" searchKeywords={uiInspectorSlicingLabels}>
        <div className="ui-inspector-transform">{(['left', 'top', 'right', 'bottom'] as const).map(edge => <Field key={edge} label={`${{ left: '左', top: '上', right: '右', bottom: '下' }[edge]}边距 px`}>
          <NumberInput aria-label={`图片${{ left: '左', top: '上', right: '右', bottom: '下' }[edge]}边距`} min={0} value={component.skin?.borders?.[edge] ?? 12} onChange={event => edit(c => { c.skin = { ...c.skin, borders: { left: 12, top: 12, right: 12, bottom: 12, ...c.skin?.borders, [edge]: Number(event.target.value) } }; })} />
        </Field>)}</div>
      </UiPropertyGroup>}
    </>}
    {component.kind === 'video' && <>
      <Field label="循环播放" uiProperty="videoLoop"><input aria-label="循环播放" type="checkbox" checked={component.loop ?? true} onChange={event => edit(c => { c.loop = event.target.checked; })} /></Field>
      <Field label="加载时显示图片" uiProperty="videoPoster"><UiAssetSelect project={project} assetUrl={assetUrl} kind="image" label="加载时显示图片" value={component.posterId} onChange={value => edit(c => { c.posterId = value; })} /></Field>
    </>}
    {component.kind === 'spine' && <SpinePlaybackFields asset={project.assets.find(asset => asset.id === component.assetId)} value={component.spine} onChange={settings => edit(c => { c.spine = settings; })} />}
    {fields.progress && <Field label="初始进度 %" uiProperty="value"><NumberInput aria-label="进度条初始值" min={0} max={100} step={1} value={Number(((component.value ?? 0) * 100).toFixed(2))} onChange={event => edit(c => { c.value = Number(event.target.value) / 100; })} /></Field>}
    {isControl && <UiPreferenceFields project={project} component={controlledInput ?? component} edit={edit} assetUrl={assetUrl} section="content" onParameter={onParameter} controllerDriven={!!controlledInput} />}
    {systemContent[component.kind] && <p className="ui-inspector-source">{systemContent[component.kind]}</p>}
  </>;
}
