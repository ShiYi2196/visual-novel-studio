import { UiVideoView, type UiVideoFeedback } from './UiVideoView';
import { dialogueIndicatorForTarget, dialogueIndicatorSourceSize, isUiPageMedia } from '../core/ui-page-media';
import type { UiComponentState } from '../core/ui-component-state';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiLayoutStyle } from './ui-layout-style';
import type { UiLayoutGeometry } from '../core/ui-layout';
import { UiImageView, type UiImageFeedback } from './UiImageView';
import type { CSSProperties, ReactNode } from 'react';
import { type Project, type UiButtonState, type UiComponent, type UiTheme, type VariableValue } from '../core/model';
import { uiComponentTheme } from '../core/ui-page-settings';
import { uiCaptionInset, uiComponentBounds, uiComponentFontSize, uiSkinAsset, uiTextColor } from '../core/ui';
import { uiPropertyApplies, uiPropertyDefault } from '../core/ui-properties';
import { uiControlDefinition } from '../core/ui-control-properties';
import { UiSkinImage, uiFontFamily, uiStateColor, uiTextShadow } from './UiAppearance';
import { SpinePreview, type UiSpineFeedback } from './SpinePreview';
import type { AssetUrl } from './StageEditor';
import './ui-common-appearance.css';
import { confirmationMessageReceiver } from '../core/ui-native-confirmation';
import { UiConfirmationText } from './UiConfirmationPreview';
import { uiBuiltinRenderRoute, uiCornerBadgeForHost, uiCornerBadgeStyle } from '../core/ui-builtin-components';
import { uiButtonForegroundMember } from '../core/ui-object-projection';
import { uiComponentPageId } from '../core/ui-page-settings';
import { uiImagePaintsFill, uiImagePaintsPicture } from '../core/ui-image';
import { uiScrollbarMount } from '../core/ui-scrollbar';
import { UiLinkedScrollbar } from './UiLinkedScrollbar';
import { uiValueStackContentBinding } from '../core/ui-value-stack-schema';

function componentFrame(project: Project, component: UiComponent, scale: number, bounds: ReturnType<typeof uiComponentBounds>, geometry?: UiLayoutGeometry): CSSProperties {
  return {
    left: bounds.x * scale, top: bounds.y * scale, width: bounds.width * scale, height: bounds.height * scale,
    opacity: (component.style?.opacity ?? 1) * (component.style?.playerOpacity ? Number(project.playerDefaults?.dialogueOpacity ?? 1) : 1),
    ...uiLayoutStyle(geometry, scale),
  };
}

export function uiComponentHitStyle(project: Project, component: UiComponent, scale: number, geometry?: UiLayoutGeometry): CSSProperties {
  if (component.audioSource || isUiPageMedia(component)) return { display: 'none' };
  return componentFrame(project, component, scale, uiComponentBounds(component, project.width, project.height), geometry);
}

export function uiComponentPreviewStyle(project: Project, component: UiComponent, scale: number, state: UiButtonState = 'idle', point: { x: number; y: number } = component, geometry?: UiLayoutGeometry, resolvedTheme?: UiTheme): CSSProperties {
  if (component.audioSource || isUiPageMedia(component)) return { display: 'none', pointerEvents: 'none' };
  const theme = resolvedTheme ?? uiComponentTheme(project, component);
  const b = uiComponentBounds({ ...component, x: point.x, y: point.y }, project.width, project.height);
  const skin = uiSkinAsset(component.skin, state);
  const backgroundKey = state === 'idle' ? 'background' : `${state}Background` as const;
  const childBackground = uiPropertyApplies(component, backgroundKey)
    ? String(uiPropertyDefault(project, component, component.parentId && component.inheritState ? backgroundKey : 'background', undefined, undefined, theme))
    : component.parentId ? component.style?.[backgroundKey] ?? component.style?.background : component.style?.background;
  const framed = !component.stageDisplay && uiPropertyApplies(component, 'borderWidth');
  const radius = framed ? Math.max(0, Math.min(component.style?.radius ?? 0, b.width / 2, b.height / 2)) * scale : 0;
  const caption = uiCaptionInset(component);
  const choiceSurface = (component.kind === 'preferenceChoice' || component.kind === 'preference') && uiControlDefinition(project, component)?.choice;
  const transparentBackground = choiceSurface || component.kind === 'panel' || component.stageDisplay || component.kind === 'button' && skin || component.kind === 'progress' || component.kind === 'image' && !uiImagePaintsFill(component);
  return {
    ...componentFrame(project, component, scale, b, geometry),
    overflow: framed || component.kind === 'historyList' && component.list?.historyScrollbar ? 'visible' : undefined,
    borderRadius: radius,
    color: uiTextColor(component, theme, state),
    fontSize: uiComponentFontSize(component, theme, project.width, project.height) * scale,
    lineHeight: 'normal', textShadow: uiTextShadow(component, scale), fontFamily: uiFontFamily(component.style?.fontAssetId ?? theme.fontAssetId),
    textAlign: component.style?.align ?? (component.kind === 'text' ? 'left' : 'center'),
    alignItems: caption ? 'center' : undefined,
    justifyContent: component.style?.align === 'left' ? 'flex-start' : component.style?.align === 'right' ? 'flex-end' : component.kind === 'text' && !component.style?.align ? 'flex-start' : 'center',
    backgroundColor: transparentBackground ? 'transparent' : ['choiceList', 'saveSlots'].includes(component.kind) ? undefined : component.kind === 'button' ? uiStateColor(component, state, theme.accent) : childBackground,
    padding: caption ? `${caption.y * scale}px ${caption.x * scale}px` : component.kind === 'button' && !component.skin?.hideText ? `${4 * scale}px ${8 * scale}px` : 0,
    '--component-border-width': `${framed ? Math.max(0, Math.min(component.style?.borderWidth ?? 0, b.width / 2, b.height / 2)) * scale : 0}px`,
    '--component-border-color': component.style?.borderColor ?? '#ffffff',
    '--component-radius': `${radius}px`,
    '--component-surface': component.style?.background ?? '#283133',
  } as CSSProperties;
}

interface UiPaintContext {
  interactionOnly?: boolean;
  project: Project; assetUrl: AssetUrl; scale: number; nativeBackgroundOwner?: string; origin?: { x: number; y: number };
}

export function renderUiComponentRows<Row extends UiHierarchyRow>(rows: readonly Row[], { project, assetUrl, scale, nativeBackgroundOwner, origin, interactionOnly }: UiPaintContext,
  render: (row: Row, deferBadge: boolean) => ReactNode): ReactNode[] {
  const result: ReactNode[] = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index], { component, geometry } = row;
    if (interactionOnly || component.kind !== 'button' || !component.objectId || !component.scriptBehaviors?.length) {
      result.push(render(row, false));
      continue;
    }
    const badge = uiButtonForegroundMember(component, rows[index + 1]?.component) && uiCornerBadgeForHost(project, component, 'editor');
    result.push(render(row, !!badge));
    if (!badge) continue;
    while (uiButtonForegroundMember(component, rows[index + 1]?.component)) result.push(render(rows[++index], false));
    const frame = componentFrame(project, component, scale, uiComponentBounds(component, project.width, project.height), geometry);
    if (origin) { frame.left = -origin.x * scale; frame.top = -origin.y * scale; }
    if (component.objectId === nativeBackgroundOwner) frame.zIndex = -1;
    result.push(uiBuiltinCornerBadge(badge, component.id, assetUrl, scale, frame));
  }
  return result;
}

export interface UiPreviewBindings { speaker?: string; dialogue?: string; /** Styled dialogue words; replaces the plain text when set. */ dialogueContent?: ReactNode; dialogueAlign?: CSSProperties['textAlign']; effectiveStates?: ReadonlyMap<string, UiComponentState>; parameterValues?: Readonly<Record<string, VariableValue>>; confirmation?: string; tooltip?: string; chapterTitle?: string; chapterSubtitle?: string; chapterTitleImageId?: string }

export function ContinueIndicator({ project, assetUrl, scale, targetId, effectiveStates, parameterValues }: { project: Project; assetUrl: AssetUrl; scale: number; targetId?: string; effectiveStates?: ReadonlyMap<string, UiComponentState>; parameterValues?: Readonly<Record<string, VariableValue>> }) {
  const pageId = targetId ? uiComponentPageId(project, { id: targetId, page: 'custom' }) : 'ui:say';
  const setting = dialogueIndicatorForTarget(project, targetId, effectiveStates, pageId || 'ui:say', parameterValues);
  const asset = project.assets.find(a => a.id === setting.assetId && a.kind === 'image');
  if (!asset) return null;
  const source = dialogueIndicatorSourceSize(asset);
  const width = Math.max(1, Math.round(setting.width ?? source.width));
  return <img className="ui-continue-indicator" src={assetUrl(asset.id)} alt="" style={{ width: width * scale, height: Math.max(1, Math.round(width * source.height / source.width)) * scale }} />;
}

/** Authored primitives shared by the UI canvas and dialogue preview. */
export function UiComponentContent({ project, component, assetUrl, scale, state = 'idle', bindings = {}, imageFeedback, videoFeedback, spineFeedback, theme, geometry, deferBadge }: {
  project: Project; component: UiComponent; assetUrl: AssetUrl; scale: number; state?: UiButtonState; bindings?: UiPreviewBindings; imageFeedback?: UiImageFeedback; videoFeedback?: UiVideoFeedback; spineFeedback?: UiSpineFeedback; theme?: UiTheme; geometry?: UiLayoutGeometry; deferBadge?: boolean;
}) {
  const content = UiComponentBaseContent({ project, component, assetUrl, scale, state, bindings, imageFeedback, videoFeedback, spineFeedback, theme });
  const scrollbar = uiScrollbarMount(component)?.builtin;
  const badge = !deferBadge && uiCornerBadgeForHost(project, component, 'editor');
  return scrollbar || badge ? <>{content}{scrollbar && <UiLinkedScrollbar project={project} host={component} fields={scrollbar.fields} geometry={geometry} assetUrl={assetUrl} scale={scale} state={state} />}{badge && uiBuiltinCornerBadge(badge, component.id, assetUrl, scale)}</> : content;
}

function uiBuiltinCornerBadge(badge: NonNullable<ReturnType<typeof uiCornerBadgeForHost>>, hostId: string, assetUrl: AssetUrl, scale: number, frame?: CSSProperties) {
  const { asset, label, ratio, top, right } = badge;
  const size = `max(${scale}px, ${ratio * 100}cqmin)`;
  const look = uiCornerBadgeStyle;
  const style: CSSProperties = {
    position: 'absolute', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: look.gap * scale,
    ...(top ? { top: 0 } : { bottom: 0 }), ...(right ? { right: 0 } : { left: 0 }), maxWidth: '100%',
    padding: label ? `${look.paddingY * scale}px ${look.paddingX * scale}px` : 0,
    color: look.color, background: label ? look.background : 'transparent',
    fontSize: `max(${look.minimumFontSize * scale}px, ${ratio * look.labelRatio * 100}cqmin)`, lineHeight: 1, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden',
  };
  return <div key={`badge:${hostId}`} className="ui-builtin-corner-badge" data-ui-builtin-host={hostId} data-ui-builtin-overlay={badge.mountId} aria-hidden="true" style={{ position: 'absolute', ...(frame ?? { inset: 0, zIndex: 1 }), overflow: 'hidden', pointerEvents: 'none', containerType: 'size' }}><span style={style}>
    {asset && <img src={assetUrl(asset.id)} alt="" style={{ width: size, height: size, objectFit: 'contain', flex: 'none' }} />}
    {label && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>}
  </span></div>;
}

function UiComponentBaseContent({ project, component, assetUrl, scale, state = 'idle', bindings = {}, imageFeedback, videoFeedback, spineFeedback, theme }: {
  project: Project; component: UiComponent; assetUrl: AssetUrl; scale: number; state?: UiButtonState; bindings?: UiPreviewBindings; imageFeedback?: UiImageFeedback; videoFeedback?: UiVideoFeedback; spineFeedback?: UiSpineFeedback; theme?: UiTheme;
}) {
  if (isUiPageMedia(component)) return null;
  project = { ...project, ui: theme ?? uiComponentTheme(project, component) };
  const editorRoute = uiBuiltinRenderRoute(component.kind, 'editor');
  const contentBinding = uiValueStackContentBinding(component.propertyControls?.text?.stack);
  if (component.binding === 'tooltip' || contentBinding === 'tooltip') {
    const text = contentBinding === 'tooltip' ? component.text : bindings.tooltip;
    return text ? <><span className="ui-component-own-surface"><UiSkinImage skin={component.skin} state="idle" assetUrl={assetUrl} scale={scale} /></span><span className="ui-text-content">{text}</span></> : null;
  }
  if (editorRoute === 'spine') return <span className="ui-component-own-surface ui-component-media-surface"><SpinePreview asset={project.assets.find(a => a.id === component.assetId)} settings={component.spine} feedback={spineFeedback} width={Math.round(component.width * project.width)} height={Math.round(component.height * project.height)} /></span>;
  if (editorRoute === 'video') return <span className="ui-component-own-surface ui-component-media-surface"><UiVideoView project={project} component={component} assetUrl={assetUrl} feedback={videoFeedback} /></span>;
  if (editorRoute === 'image') return uiImagePaintsPicture(component) ? <span className="ui-component-own-surface ui-component-media-surface"><UiImageView project={project} component={component} state={component.parentId && component.inheritState ? state : 'idle'} assetUrl={assetUrl} feedback={imageFeedback} /></span> : null;
  if (editorRoute === 'container') return null;
  if (component.kind === 'text' && (component.binding === 'confirmation' || confirmationMessageReceiver(component, uiComponentPageId(project, component), project.ui.pageInterfaces?.[uiComponentPageId(project, component)]))) return <UiConfirmationText message={component.binding === 'confirmation' ? bindings.confirmation ?? (component.text || '确定要继续吗？') : component.text} scale={scale} typographyKey={`${uiComponentFontSize(component, project.ui, project.width, project.height)}:${component.style?.fontAssetId ?? project.ui.fontAssetId ?? ''}`} />;
  if (component.kind === 'staffRoll') return <div style={{ whiteSpace: 'pre-wrap', textAlign: 'center', overflowY: 'auto', width: '100%', height: '100%' }}>{component.text || '制作人员'}</div>;
  if (component.kind === 'keyboard') return <div className="ui-keyboard-sample" style={{ width: '100%', height: '100%', overflowY: 'auto' }}>{component.text && <div>{component.text}</div>}{['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'].map(keys => <div key={keys} style={{ display: 'flex', gap: 3 * scale }}>{Array.from(keys, key => <span key={key} style={{ flex: 1, textAlign: 'center' }}>{key}</span>)}</div>)}<div>退格</div></div>;
  if (component.kind === 'gameOver') return <div className="ui-special-preview"><div>{component.text || '游戏结束'}</div><div>重新开始</div><div>返回标题</div></div>;
  if (component.kind === 'messageBox') return <div className="ui-special-preview">{component.text}</div>;
  if (editorRoute === 'progress') return <div className="ui-component-own-surface ui-progress-preview"><span style={{ width: `${(component.value ?? 0) * 100}%`, background: component.style?.selectedBackground ?? project.ui.accent }} /></div>;
  if (component.kind === 'chapterTitle') {
    const bounds = uiComponentBounds(component, project.width, project.height);
    const fontSize = uiComponentFontSize(component, project.ui, project.width, project.height);
    // Lay out at project resolution, then scale the result. Scaling the font
    // first rounds its metrics and accumulates drift over long paragraphs.
    return <div className="ui-chapter-text" style={{ position: 'absolute', left: 0, top: 0, width: bounds.width, height: bounds.height, gap: 12, fontSize, textShadow: uiTextShadow(component, 1), transform: `scale(${scale})`, transformOrigin: 'top left' }}>
    {bindings.chapterTitleImageId ? <img src={assetUrl(bindings.chapterTitleImageId)} alt={bindings.chapterTitle ?? ''} style={{ width: '100%', height: '100%' }} /> : <span>{bindings.chapterTitle ?? '第一章'}</span>}
    {!bindings.chapterTitleImageId && bindings.chapterSubtitle && <span style={{ fontSize: Math.min(fontSize, 32) }}>{bindings.chapterSubtitle}</span>}
  </div>;
  }
  const text = component.binding === 'title' ? project.name : component.binding === 'speaker' ? bindings.speaker : component.binding === 'dialogue' ? bindings.dialogue : component.binding === 'confirmation' ? '确定要继续吗？' : component.binding === 'minigameTitle' ? '小游戏标题' : component.binding === 'minigamePrompt' ? '请完成当前互动' : component.binding === 'minigameStatus' ? '等待玩家操作' : component.text;
  return <>{editorRoute === 'button' && <span className="ui-component-own-surface"><UiSkinImage skin={component.skin} state={state} assetUrl={assetUrl} scale={scale} /></span>}
    {!(component.kind === 'button' && component.skin?.hideText) && <span className="ui-text-content" style={component.binding === 'dialogue' && bindings.dialogueAlign ? { textAlign: bindings.dialogueAlign } : undefined}>{component.binding === 'dialogue' && bindings.dialogueContent !== undefined ? bindings.dialogueContent : text}{component.binding === 'dialogue' && text && <ContinueIndicator project={project} assetUrl={assetUrl} scale={scale} targetId={component.id} effectiveStates={bindings.effectiveStates} parameterValues={bindings.parameterValues} />}</span>}
  </>;
}
