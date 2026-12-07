import type { Project, UiButtonState, UiComponent } from '../core/model';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiAssetBindable, uiAssetBinding, uiAssetBindingCandidates } from '../core/ui-asset-binding';
import { uiControlBindingName } from '../core/ui-control-authoring';
import { uiControlDefinition, uiControlPrimaryProperty } from '../core/ui-control-properties';
import { uiInspectorSearchLabels } from '../core/ui-inspector-search';
import { uiFitNames } from '../core/ui';
import { setUiImageMode, uiImageAuthoringMode, uiImageModeNames, uiLegacyImageFill, type UiImageMode } from '../core/ui-image';
import { uiRepeatRow, uiSystemRepeat } from '../core/ui-repeat';
import { requireProjectFormat, uiCaptionProjectFormat, uiControllerReuseProjectFormat } from '../core/project-format';
import { uiPropertyControlFor, uiPropertyControlSourceName } from '../core/ui-property-control';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiAssetSelect } from './AssetPicker';
import { bindingNames } from './UiNames';
import { UiPreferenceFields } from './PlayerPreferences';
import { UiCollectionInspector } from './UiCollectionInspector';
import { UiPropertyControlSummary } from './UiPropertyControl';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiInteractionIcons } from './UiInteractionIcons';
import { UiImageScaleFields } from './UiImageScaleFields';
import { SpinePlaybackFields } from './SpinePreview';
import type { AssetUrl } from './StageEditor';
import type { Commit, EditUiComponent } from './editor';
import { uiPageControllerTextLink, type UiPageControllerLink } from './UiPageControllerInspector';

export const inspectorCollectionKinds = new Set<UiComponent['kind']>([
  'choiceList', 'saveSlots', 'galleryGrid', 'musicTrackList', 'voiceCollection', 'chapterList', 'historyList',
]);

export function uiInspectorContentSummary(project: Project, component: UiComponent): string {
  if (component.kind === 'image' && uiImageAuthoringMode(component) === 'color') return uiImageModeNames.color;
  const control = uiControlDefinition(project, component);
  const property = control ? uiControlPrimaryProperty(control) : component.kind === 'text' || component.kind === 'button' ? 'text' : component.kind === 'image' ? 'image' : component.kind === 'video' ? 'video' : component.kind === 'progress' ? 'value' : undefined;
  const source = property && uiPropertyControlFor(project, component, property);
  if (source) return `${source.control.mode === 'sync' ? '同步' : '跟随'}：${uiPropertyControlSourceName(project, source.control)}`;
  if (component.binding) return bindingNames[component.binding];
  if (['preference', 'preferenceChoice'].includes(component.kind)) return uiControlBindingName(project, component);
  if (component.kind === 'text' || component.kind === 'button') return component.text || '固定文字';
  if (component.kind === 'staffRoll') return component.text || '按行填写名单';
  if (component.recordImage) return '本行缩略图';
  if (component.assetParameterId) return uiAssetBinding(project, component)?.name ?? '素材参数失效';
  if (component.assetId) return project.assets.find(asset => asset.id === component.assetId)?.name ?? '素材已移除';
  if (component.kind === 'image') return '未设置图片';
  if (component.kind === 'progress') return `${Math.round((component.value ?? 0) * 100)}%`;
  if (inspectorCollectionKinds.has(component.kind)) return component.kind === 'saveSlots' ? '存档与读档条目' : '列表来源与显示内容';
  return component.text || '内容来源';
}

const systemContent: Partial<Record<UiComponent['kind'], string>> = {
  panel: '容器只管理布局，不绘制外观。颜色、边框和图片由图像组件设置。',
  pauseMenu: '此控件整组显示内置暂停按钮，可调整整个区域和按钮共用外观。需要逐个设计时，可用独立按钮替代此控件，并在“页面设置 → 页面行为”关闭“显示系统默认内容”。',
  chapterTitle: '此控件保留旧版章节标题显示，文字来自剧情播放时传入的标题与副标题。这里调整标题区域和文字外观；当前章节演出在时间轴中编辑。',
  messageBox: '这是旧版确认对话框控件，目前仅显示它保存的说明文字。实际提示与确认、取消按钮由页面提供；在消息框页“添加组件 → 创建确认框布局”可生成可分别编辑的文字和按钮。',
  staffRoll: '在“名单文字”中按行填写制作人员，游戏中可滚动查看。这里设置名单显示区域与共用字体、字号和颜色。',
  keyboard: '此控件提供内置字母、数字和退格按键，用于当前文字输入。这里调整键盘区域及标题文字外观；键位与按键行为由系统提供，提交方式跟随正在进行的输入。',
  gameOver: '此控件整组显示游戏结束标题与“重新开始”“返回标题”按钮。这里调整整个区域及标题外观；需要分别设计按钮时，可用独立文字和按钮替代，并在页面设置中关闭系统默认内容。',
};

export function UiLegacyTextBinding({ project, component, label, edit }: {
  project: Project; component: UiComponent; label: string;
  edit: (change: (target: UiComponent) => void, options: { separate: boolean }) => void;
}) {
  const binding = component.binding;
  if (!binding) return null;
  const name = bindingNames[binding];
  return <>
    <Field label={label} uiProperty="text"><span>{name}</span></Field>
    <p className="ui-inspector-source" role="note">
      {uiPropertyControlFor(project, component, 'text') ? `文字属性关联优先；解除属性关联后仍使用旧绑定「${name}」。` : '此文字沿用旧绑定。'}
      {(binding === 'speaker' || binding === 'dialogue') && '可在「对白显示」组件中接入这段文字。'}{' '}
      <button type="button" className="text-button" title="只移除旧绑定，保留原文字、样式和属性关联。" onClick={() => edit(target => {
        if (target.binding === binding) delete target.binding;
      }, { separate: true })}>解除旧绑定</button>
    </p>
  </>;
}

export function UiImageModeFields({ component, edit }: { component: UiComponent; edit: EditUiComponent }) {
  const imageMode = uiImageAuthoringMode(component);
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
export function UiInspectorContent({ project, component, peers, edit, commit, assetUrl, pageId, onOpenGraph, onParameter, includeBindings = true, controllerLinks = [], controlledInput, previewRows, state = 'idle' }: {
  project: Project; component: UiComponent; peers: UiComponent[]; edit: EditUiComponent;
  commit: Commit; assetUrl: AssetUrl; pageId?: string; onOpenGraph?: (id: string, nodeId?: string) => void; onParameter?: (id: string) => void;
  includeBindings?: boolean;
  controllerLinks?: readonly UiPageControllerLink[]; controlledInput?: UiComponent;
  previewRows?: readonly UiHierarchyRow[]; state?: UiButtonState;
}) {
  const textDriven = !!uiPageControllerTextLink(controllerLinks);
  const mediaDriven = controllerLinks.some(({ route }) => (route.kind === 'display' || route.kind === 'pageInput') && route.property === 'asset');
  const valueDriven = controllerLinks.some(({ route }) => (route.kind === 'display' || route.kind === 'pageInput') && route.property === 'value');
  const isControl = component.kind === 'preference' || component.kind === 'preferenceChoice';
  const imageMode = component.kind === 'image' ? uiImageAuthoringMode(component) : undefined;
  const objectImage = component.kind === 'image' && !!component.objectId;
  const candidates = !objectImage && uiAssetBindable(component) ? uiAssetBindingCandidates(project, component) : [];
  const boundAsset = uiAssetBinding(project, component);
  const assetKind = ['image', 'video', 'spine'].includes(component.kind) ? component.kind as 'image' | 'video' | 'spine' : undefined;
  const sourceName = component.kind === 'video' ? '视频来源' : '图片来源';
  const materialName = component.kind === 'video' ? '视频素材' : component.kind === 'spine' ? '骨骼素材' : '图片素材';
  const textHidden = component.kind === 'button' && !!component.skin?.hideText;
  const textLabel = isControl ? '控件标题' : '文字';
  const mediaControl = component.kind === 'image' || component.kind === 'video' ? uiPropertyControlFor(project, component, component.kind) : undefined;
  const canUseRecordThumbnail = component.kind === 'image' && uiSystemRepeat(uiRepeatRow(peers, component)?.repeat?.source);
  return <>
    {!textDriven && component.kind === 'text' && component.binding && <UiLegacyTextBinding project={project} component={component} label={textLabel} edit={edit} />}
    {!textDriven && (component.kind === 'text' || component.kind === 'button' && !textHidden || isControl) && !component.binding && <Field label={isControl ? '标题' : textLabel} uiProperty={isControl ? undefined : 'text'}>
      <input aria-label={textLabel} value={component.text} onChange={event => edit(c => { c.text = event.target.value; })} />
    </Field>}
    {component.kind === 'text' && component.objectId && !component.binding && <Field label="文字排版"><select aria-label="文字排版" value={component.style?.textBox ?? ''} onChange={event => {
      const caption = event.currentTarget.value === 'caption';
      edit((target, draft) => {
        if (caption) { (target.style ??= {}).textBox = 'caption'; requireProjectFormat(draft, uiCaptionProjectFormat); }
        else if (target.style) delete target.style.textBox;
      }, { separate: true });
    }}><option value="">正文（从顶部滚动）</option><option value="caption">标题（垂直居中）</option></select></Field>}
    {component.kind === 'staffRoll' && <Field label="名单文字" hint="保留换行、空行和缩进；游戏中可滚动查看。">
      <textarea aria-label="名单文字" rows={6} value={component.text} onChange={event => edit(c => { c.text = event.target.value; })} />
    </Field>}
    {imageMode && <UiImageModeFields component={component} edit={edit} />}
    {assetKind && imageMode !== 'color' && <>
      {!mediaDriven && (component.recordImage || canUseRecordThumbnail) && <Field label="本行缩略图" hint="游戏中显示这个条目的截图或已解锁图片；没有缩略图时使用下方备用图片。"><input aria-label="使用本行缩略图" type="checkbox" checked={!!component.recordImage} disabled={!component.recordImage && (!!component.assetParameterId || !!mediaControl)} onChange={event => edit((target, draft) => { target.recordImage = event.target.checked ? 'thumbnail' : undefined; if (target.recordImage) requireProjectFormat(draft, uiControllerReuseProjectFormat); }, { separate: true })} /></Field>}
      {!mediaDriven && !component.recordImage && objectImage && component.assetParameterId && <p className="ui-inspector-source" role="note">
        {mediaControl ? '图片属性关联优先；保留的旧素材参数' : '旧素材参数'}：{boundAsset?.name ?? '已失效'}。
        {boundAsset && onParameter && <button type="button" className="text-button" onClick={() => onParameter(boundAsset.id)}>查看来源参数</button>}
        <button type="button" className="text-button" onClick={() => edit(target => { if (target.assetParameterId === component.assetParameterId) delete target.assetParameterId; }, { separate: true })}>解除旧素材关联</button>
      </p>}
      {!mediaDriven && !component.recordImage && !objectImage && uiAssetBindable(component) && <Field label={mediaControl ? `默认${sourceName}` : sourceName} hint={mediaControl ? '此默认来源已保留；解除素材属性关联后才会恢复。下方属性关联生效时，空参数会清空素材。' : '跟随素材参数时，参数为空会显示下方素材。'}>
        <select aria-label={sourceName} value={component.assetParameterId ?? ''} onChange={event => edit(c => { c.assetParameterId = event.target.value || undefined; })}>
          <option value="">固定{assetKind === 'video' ? '视频' : '图片'}</option>
          {candidates.map(variable => <option key={variable.id} value={variable.id}>参数：{variable.name}</option>)}
          {!!component.assetParameterId && !boundAsset && <option value={component.assetParameterId}>参数已删除或类型不符</option>}
        </select>
        {boundAsset && onParameter && <button type="button" className="text-button" onClick={() => onParameter(boundAsset.id)}>查看来源参数</button>}
      </Field>}
      <Field label={component.recordImage ? '备用图片' : mediaDriven || !mediaControl && component.assetParameterId ? '参数为空时显示' : objectImage ? '默认图片' : materialName} uiProperty={mediaDriven || component.recordImage ? undefined : component.kind === 'image' ? 'image' : component.kind === 'video' ? 'video' : 'spineAsset'}>
        <UiAssetSelect project={project} assetUrl={assetUrl} kind={assetKind} label={materialName} value={component.assetId} empty={objectImage ? '无默认图片' : undefined} onChange={value => edit(c => {
          c.assetId = value;
          if (c.kind === 'spine') c.spine = { ...c.spine, animation: project.assets.find(asset => asset.id === value)?.spine?.animations[0]?.name, skin: undefined };
        })} />
      </Field>
    </>}
    {imageMode === 'image' && <>
      {!objectImage && <UiInteractionIcons project={project} component={component} peers={peers} assetUrl={assetUrl} edit={edit} />}
      <Field label="图片缩放" uiProperty="imageFit"><select aria-label="图片缩放" value={component.style?.imageFit ?? 'contain'} onChange={event => edit(c => { c.style = { ...c.style, imageFit: event.target.value as NonNullable<UiComponent['style']>['imageFit'] }; })}>
        {Object.entries(uiFitNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></Field>
      <UiImageScaleFields project={project} component={component} peers={peers} previewRows={previewRows} state={state} edit={edit} assetUrl={assetUrl} />
      {component.style?.imageFit === 'nineSlice' && <UiPropertyGroup id="image-slicing" title="九宫格边距" defaultOpen summary="源图像素" searchKeywords="四角 切片 左 右 上 下">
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
    {!valueDriven && component.kind === 'progress' && <Field label="初始进度 %" uiProperty="value"><NumberInput aria-label="进度条初始值" min={0} max={100} step={1} value={Number(((component.value ?? 0) * 100).toFixed(2))} onChange={event => edit(c => { c.value = Number(event.target.value) / 100; })} /></Field>}
    {isControl && <UiPreferenceFields project={project} component={controlledInput ?? component} edit={edit} assetUrl={assetUrl} section="content" onParameter={onParameter} controllerDriven={!!controlledInput} />}
    {inspectorCollectionKinds.has(component.kind) && <UiCollectionInspector project={project} component={component} edit={edit} assetUrl={assetUrl} section="content" />}
    {systemContent[component.kind] && <p className="ui-inspector-source">{systemContent[component.kind]}</p>}
    {includeBindings && <UiInspectorBindings project={project} component={component} peers={peers} commit={commit} pageId={pageId} onOpenGraph={onOpenGraph} />}
  </>;
}

/** Secondary entry only; the source is configured at the field itself. */
export function UiInspectorBindings({ project, component, peers, commit, pageId, onOpenGraph }: {
  project: Project; component: UiComponent; peers: UiComponent[]; commit: Commit;
  pageId?: string; onOpenGraph?: (id: string, nodeId?: string) => void;
}) {
  return <UiPropertyControlSummary searchKeywords={uiInspectorSearchLabels(project, component, 'bindings')} />;
}
