import { useMemo, useState, type ReactNode } from 'react';
import { ArrowUpRight, Box, Paintbrush, Type } from 'lucide-react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import { preferenceInfo, replacesStandardPreferences } from '../core/preferences';
import {
  editTarget, readUiTemplate, resolveUiTemplateIconForEdit, resolveUiTemplateTitleForEdit, setUiSharedTemplateFontSize, setUiTemplateChannel, setUiTemplateFontSize,
  setUiTemplateIcon, setUiTemplateSlot, setUiTemplateTitle, uiTemplateFontFollowers,
  uiTemplateNames, uiTemplateSlotProblem, uiVolumeChannels, type UiTemplateKind, type UiVolumeChannel,
} from '../core/ui-component-templates';
import { uiInspectorTextSearchLabels } from '../core/ui-inspector-search';
import { uiInteractionIconSearch } from '../core/ui-inspector-appearance';
import { uiImageAuthoringMode } from '../core/ui-image';
import { uiPageTheme } from '../core/ui-page-settings';
import { Field } from './components';
import { UiAssetSelect } from './AssetPicker';
import type { Commit, EditUiComponent } from './editor';
import { NumberInput } from './NumberInput';
import type { AssetUrl } from './StageEditor';
import { useUiInspectorContext, useUiInspectorGroupActive, useUiInspectorGroupPreference } from './UiInspectorContext';
import { UiPropertyControlProvider } from './UiPropertyControl';
import { UiPropertyGroup } from './UiPropertyGroup';
import { uiInspectorContentSummary, UiImageModeFields, UiLegacyTextBinding } from './UiInspectorContent';
import { UiCommonAppearance } from './UiCommonAppearance';
import { UiTextStyleFields } from './UiTextStyleFields';
import { UiInteractionIcons } from './UiInteractionIcons';
import { UiPageControllerLinkNotice, uiPageControllerLinks, uiPageControllerProperties, uiPageControllerTextLink, uiPageControllerTitle } from './UiPageControllerInspector';
import { resolveUiControllerPage } from '../core/ui-controller-routes';
import { hasUiBehaviorRoutes } from '../core/ui-behavior-routes';

const sharedFontKeywords = '共用字号 共用标题字号 共享字号 模板 批量 更新 影响范围';

interface InspectorProps {
  project: Project; component: UiComponent; peers: UiComponent[]; pageId: string; commit: Commit; assetUrl: AssetUrl; disabled: boolean;
  state?: UiButtonState; onStateChange?: (state: UiButtonState) => void;
  onLocateChildren: () => void; onSelect?: (id: string) => void;
  onOpenGraph?: (graphId: string, nodeId?: string) => void; onParameter?: (id: string) => void;
}

export function UiComponentTemplateInspector({ project, component, peers, pageId, commit, assetUrl, disabled, state, onStateChange, onSelect, onLocateChildren, onOpenGraph, onParameter }: InspectorProps) {
  const instance = useMemo(() => readUiTemplate(project, pageId, component.id), [project, pageId, component.id]);
  const [, showChildren] = useUiInspectorGroupPreference('children', false);
  const active = useUiInspectorGroupActive();
  const searching = !!useUiInspectorContext()?.query.trim();
  const [problem, setProblem] = useState('');
  const projection = useMemo(() => peers.some(item => item.controller) || hasUiBehaviorRoutes(project, peers) ? resolveUiControllerPage(project, peers, pageId) : undefined, [project, peers, pageId]);
  if (!instance) return null;
  const { kind, title, slider, icon, fontSize, fontMode, sharedFontSize } = instance;
  const button = kind === 'imageButton';
  const titleLinks = title ? uiPageControllerLinks(project, peers, title.id, projection) : [];
  const iconLinks = icon ? uiPageControllerLinks(project, peers, icon.id, projection) : [];
  const sliderLinks = slider ? uiPageControllerLinks(project, peers, slider.id, projection) : [];
  const controllerTitle = uiPageControllerTitle(project, pageId);
  const titleDriver = uiPageControllerTextLink(titleLinks);
  const iconDriven = iconLinks.some(({ route }) => route.kind === 'display' && route.property === 'asset');
  const pictureIcon = icon && uiImageAuthoringMode(icon) === 'image';
  const sliderDriven = sliderLinks.some(({ route }) => route.kind === 'preference' || route.kind === 'input');
  const titleLabel = button ? '按钮文字' : '本行标题';
  const legacyParameter = slider?.parameterId && project.variables.find(item => item.id === slider.parameterId);
  const instanceKeywords = ['编辑内部结构 部件'];
  if (searching && button && icon) instanceKeywords.push('图标 图片 素材 参数 图像类型 自定义色块', ...uiInteractionIconSearch);
  if (searching && !button && slider) instanceKeywords.push('控制哪项音量 声道 音乐 音效 语音 音量 来源 参数 滑条', legacyParameter ? legacyParameter.name : '');
  const hasSystemRows = !button && pageId === 'ui:preferences' && uiPageTheme(project, pageId).pages?.preferences?.layout !== 'custom' && !replacesStandardPreferences(peers, project);
  const apply = (label: string, edit: (draft: Project) => void, separate = false, submit = commit) => {
    try { submit(label, edit, { separate }); setProblem(''); }
    catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const titleCommit: Commit = (label, edit, options) => {
    if (!title || disabled || !active) return;
    return commit(label, draft => {
      resolveUiTemplateTitleForEdit(draft, pageId, component.id, title);
      edit(draft);
    }, options);
  };
  const editTitle = (change: (target: UiComponent) => void, options?: { separate?: boolean }) => {
    if (!title || disabled || !active) return;
    apply('修改标题文字组件', draft => {
      const current = resolveUiTemplateTitleForEdit(draft, pageId, component.id, title);
      change(editTarget(draft, current.page, current.title));
    }, options?.separate);
  };
  const editIcon: EditUiComponent = (change, options) => {
    if (!icon || disabled || !active) return;
    apply('修改图像组件', draft => {
      const current = resolveUiTemplateIconForEdit(draft, pageId, component.id, icon.id);
      change(editTarget(draft, current.page, current.icon), draft);
    }, options?.separate);
  };
  const forPart = (part: UiComponent, children: ReactNode, submit?: Commit) => !submit && part.id === component.id ? children : (
    <UiPropertyControlProvider project={project} component={part} pageId={pageId} disabled={disabled || !active} commit={submit ?? commit} onOpenGraph={onOpenGraph} onParameter={onParameter} externallyDriven={uiPageControllerProperties(part, uiPageControllerLinks(project, peers, part.id, projection))}>
      {children}
    </UiPropertyControlProvider>
  );
  return <>
    {title && <UiPropertyGroup id="template-title" title="文字" icon={<Type size={15} />} summary={titleDriver?.label ?? uiInspectorContentSummary(project, title)} defaultOpen
      searchChildren="title" searchGroupNames={titleLabel} searchKeywords={['标题 标题字号 大小 参数', sharedFontKeywords, ...(searching ? uiInspectorTextSearchLabels(project, title) : [])]}>
      {forPart(title, <>
        {title.id !== component.id && <UiPageControllerLinkNotice links={titleLinks} title={controllerTitle} onSelect={onSelect} />}
        {!titleDriver && (title.binding ? <UiLegacyTextBinding project={project} component={title} label={titleLabel} edit={editTitle} /> : <Field label={titleLabel} uiProperty="text">
          <input aria-label={titleLabel} value={title.text} onChange={event => {
            const text = event.currentTarget.value;
            apply(`修改${titleLabel}`, draft => setUiTemplateTitle(draft, pageId, component.id, text), false, titleCommit);
          }} />
        </Field>)}
        <UiTextStyleFields project={project} component={title} edit={editTitle} assetUrl={assetUrl} state={state} onStateChange={onStateChange} sizeField={<div className="ui-template-font">
          <Field label="标题字号" uiProperty="fontSize"><NumberInput aria-label="标题字号" min={1} step={1} value={fontSize} onChange={event => {
            const size = Math.round(event.currentTarget.valueAsNumber);
            apply('修改本项标题字号', draft => setUiTemplateFontSize(draft, pageId, component.id, size), false, titleCommit);
          }} /></Field>
          {fontMode === 'shared' && <small>沿用共用字号</small>}
          {fontMode === 'local' && <div className="ui-template-font-source"><small>单独设置</small><button type="button" className="text-button" onClick={() => apply('还原为共用字号', draft => setUiTemplateFontSize(draft, pageId, component.id), true, titleCommit)}>还原为共用字号</button></div>}
        </div>} />
      </>, titleCommit)}
      <UiPropertyGroup id="template-shared-font" title="共用字号" icon={<Paintbrush size={15} />} summary={`${sharedFontSize} px`} searchKeywords={sharedFontKeywords}>
        <SharedFontField key={sharedFontSize} project={project} kind={kind} sharedSize={sharedFontSize} apply={(size, expectedFollowers) => {
          apply('应用共用字号', draft => {
            if (uiTemplateFontFollowers(draft, kind) !== expectedFollowers || readUiTemplate(draft, pageId, component.id)?.sharedFontSize !== sharedFontSize) {
              throw new Error('共用字号或使用范围刚刚有变，请核对后重新应用。');
            }
            setUiSharedTemplateFontSize(draft, kind, size);
          }, true);
        }} />
      </UiPropertyGroup>
    </UiPropertyGroup>}
    <UiPropertyGroup id="template-instance" title={button ? icon ? '图片' : '按钮结构' : '本行设置'} icon={<Box size={15} />} defaultOpen searchKeywords={instanceKeywords} searchChildren="title">
      {instance.problems.map(message => <p key={message} className="ui-inspector-notice" role="status">{message}</p>)}
      {button && icon && icon.id !== component.id && <UiPageControllerLinkNotice links={iconLinks} title={controllerTitle} onSelect={onSelect} />}
      {button && icon && <UiImageModeFields component={icon} edit={editIcon} />}
      {button && icon && pictureIcon && !iconDriven && forPart(icon, <Field label="图标" uiProperty="image">
        {icon.assetParameterId ? <button type="button" className="text-button" disabled={!onSelect} onClick={() => onSelect?.(icon.id)}>素材参数 · {project.variables.find(item => item.id === icon.assetParameterId)?.name ?? '参数已删除'}</button>
          : <UiAssetSelect kind="image" project={project} assetUrl={assetUrl} value={icon.assetId} category="all" label="按钮图标" empty="无图标"
            onChange={assetId => apply('更换按钮图标', draft => setUiTemplateIcon(draft, pageId, component.id, assetId, icon.id), true)} />}
      </Field>)}
      {button && icon && pictureIcon && <UiInteractionIcons project={project} component={icon} peers={peers} assetUrl={assetUrl} edit={editIcon} />}
      {button && icon && !pictureIcon && forPart(icon, <UiCommonAppearance project={project} component={icon} edit={editIcon} assetUrl={assetUrl} state={state} onStateChange={onStateChange} includeVisibility={false} compact />)}
      {!button && slider && slider.id !== component.id && <UiPageControllerLinkNotice links={sliderLinks} title={controllerTitle} onSelect={onSelect} />}
      {!button && slider && !sliderDriven && forPart(slider, <Field label="控制哪项音量" uiProperty="numberValue" hint="选择同一声道的滑条会同步。玩家调整的音量会在读档后保留。">
        {slider.parameterId ? <button type="button" className="text-button" disabled={!onSelect} onClick={() => onSelect?.(slider.id)}>作品参数 · {legacyParameter ? legacyParameter.name : '参数已删除'}</button>
          : <select aria-label="控制哪项音量" value={instance.channel ?? ''} onChange={event => {
            const channel = event.currentTarget.value as UiVolumeChannel;
            apply('更换音量来源', draft => setUiTemplateChannel(draft, pageId, component.id, channel), true);
          }}>
            {!instance.channel && <option value="" disabled>选择音量</option>}
            {uiVolumeChannels.map(channel => <option value={channel} key={channel}>{preferenceInfo(project, channel).name}</option>)}
          </select>}
      </Field>)}
      <button type="button" className="text-button ui-template-structure" aria-label="编辑内部结构" onClick={() => { showChildren(true); onLocateChildren(); }}><ArrowUpRight size={13} aria-hidden="true" />编辑内部结构</button>
    </UiPropertyGroup>
    {slider && !sliderDriven && (hasSystemRows || instance.slot) && <UiPropertyGroup id="template-system-slot" title="系统音量行" summary={instance.slot ? `替换${preferenceInfo(project, instance.slot).name}` : '保留'} searchKeywords="默认 原生 替换 系统设置 位置 音量行">
      <SystemSlotField project={project} pageId={pageId} rootId={component.id} current={instance.slot} hasSystemRows={hasSystemRows}
        onChange={channel => apply('选择要替换的系统音量行', draft => setUiTemplateSlot(draft, pageId, component.id, channel), true)} />
    </UiPropertyGroup>}
    {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
  </>;
}

function SharedFontField({ project, kind, sharedSize, apply }: { project: Project; kind: UiTemplateKind; sharedSize: number; apply: (size: number, followers: number) => void }) {
  const [input, setInput] = useState(String(sharedSize));
  const active = useUiInspectorGroupActive();
  const followers = useMemo(() => active ? uiTemplateFontFollowers(project, kind) : 0, [project, kind, active]);
  const size = Number(input);
  const valid = Number.isSafeInteger(size) && size > 0;
  return <>
    <Field label="共用标题字号"><input type="number" aria-label="共用标题字号" min={1} step={1} value={input} onChange={event => setInput(event.currentTarget.value)} /></Field>
    <p className="ui-template-scope" data-ui-template-followers={followers} role="status">{followers ? `将更新 ${followers} 个${uiTemplateNames[kind]}，单独设置的保留原字号。` : `当前没有跟随的组件。新添加的${uiTemplateNames[kind]}将使用这个字号。`}</p>
    <button type="button" className="small-button" disabled={!valid || size === sharedSize} onClick={() => apply(size, followers)}>应用共用字号</button>
  </>;
}

function SystemSlotField({ project, pageId, rootId, current, hasSystemRows, onChange }: {
  project: Project; pageId: string; rootId: string; current?: UiVolumeChannel; hasSystemRows: boolean; onChange: (channel?: UiVolumeChannel) => void;
}) {
  const active = useUiInspectorGroupActive();
  const options = useMemo(() => active ? uiVolumeChannels.map(channel => ({ channel, label: preferenceInfo(project, channel).name, problem: uiTemplateSlotProblem(project, pageId, rootId, channel) })) : [], [project, pageId, rootId, active]);
  return <>
    <Field label="系统音量行"><select aria-label="系统音量行" value={current ?? ''} onChange={event => onChange(event.currentTarget.value as UiVolumeChannel || undefined)}>
      <option value="">保留系统音量行</option>
      {options.map(({ channel, label, problem }) => <option key={channel} value={channel} disabled={!!problem || !hasSystemRows} title={problem}>{`替换${label}`}{problem ? '（不可用）' : ''}</option>)}
    </select></Field>
    <p className="ui-template-scope">{hasSystemRows ? '替换后，设置页会隐藏选中的系统滑条。' : '当前页面使用自定义布局，系统滑条已隐藏。'}</p>
  </>;
}
