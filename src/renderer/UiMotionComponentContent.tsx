import { memo, useMemo } from 'react';
import type { Project, UiButtonState, UiComponent, UiTheme } from '../core/model';
import { expandPreviewActions, previewActionContext } from '../core/preview-actions';
import { isStandaloneNode, standaloneChapter } from '../core/standalone-performance';
import { uiClipComponents } from '../core/ui-animation-clips';
import { uiImagePaintsPicture } from '../core/ui-image';
import { uiActionAvailable } from '../core/ui-availability';
import { collectionSupports } from '../core/ui-collection-layout';
import { resolveUiComponentStates } from '../core/ui-component-state';
import { confirmationMessageInputId, confirmationPageInterface, isConfirmationPage } from '../core/ui-confirmation';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from '../core/ui-design-page-preview';
import { uiDesignPreviewState } from '../core/ui-inspector-preview';
import type { UiLayoutGeometry } from '../core/ui-layout';
import type { BuiltinUiPage } from '../core/ui-page-catalog';
import { uiBuiltinPagePreviewProject, uiPageTheme } from '../core/ui-page-settings';
import { uiPreviewStorySample } from '../core/ui-preview-game-data';
import type { UiPropertyControlSnapshot } from '../core/ui-property-control-snapshot';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { uiStagePlan, uiStageStorySample } from '../core/ui-stage-preview';
import { AuthoredPreferencePreview } from './PlayerPreferences';
import type { AssetUrl } from './StageEditor';
import { useUiDesignerMotionSlots } from './UiDesignerMotionSlots';
import { ChoicePreview } from './UiChoicePreview';
import { UiCollectionEditProvider, type CollectionEditing } from './UiCollectionEditing';
import { UiCollectionPreview } from './UiCollectionPreview';
import { UiComponentContent, type UiPreviewBindings } from './UiComponentVisual';
import { UiFlowEditContext } from './UiFlowEditing';
import { uiConfirmationSamples } from './UiOverlayReference';
import { UiStageDisplaySurface } from './UiStageDisplaySurface';
import { PlaybackStage } from './UiStagePreview';
import './ui-stage-display.css';

const passiveCollection: CollectionEditing = { request: 0, select: () => {}, clear: () => {}, previewState: 'idle', savePreviewMode: 'save' };

export interface UiMotionContentBindings extends UiPreviewBindings {
  previewState?: UiButtonState;
  snapshots?: ReadonlyMap<string, UiPropertyControlSnapshot>;
  stage?: ReturnType<typeof uiStagePlan>['sample'];
  saveMode?: 'save' | 'load';
  saveFilled?: boolean;
}

function firstChapterSample(project: Project) {
  for (const node of project.nodes) {
    const chapter = standaloneChapter(node);
    if (chapter) return chapter;
    if (isStandaloneNode(node)) {
      const sample = expandPreviewActions(project, node.lines[0].actions, previewActionContext(project)).find(action => action.kind === 'chapter');
      if (sample) return sample;
    }
  }
}

export function prepareUiMotionPageContent(project: Project, pageId: string, uiInstanceId?: string, source?: readonly UiComponent[], overrides?: UiMotionContentBindings) {
  const builtin = pageId.startsWith('ui:');
  const scheme = uiInstanceId ?? (builtin ? undefined : project.ui.activeInstanceId);
  const activeInstanceId = scheme === 'base' ? undefined : scheme;
  const scoped = activeInstanceId === project.ui.activeInstanceId ? project : { ...project, ui: { ...project.ui, activeInstanceId } };
  const authored = source ?? uiClipComponents(scoped, { pageId, uiInstanceId: activeInstanceId });
  const projected = resolveUiDesignControllerPage(scoped, authored, pageId).components;
  const pageProject = builtin ? uiBuiltinPagePreviewProject(scoped, pageId.slice(3) as BuiltinUiPage, authored) : { ...scoped, ui: uiPageTheme(scoped, pageId) };
  const messageId = confirmationMessageInputId(scoped, pageId);
  const initialMessage = isConfirmationPage(scoped, pageId) ? confirmationPageInterface(scoped, pageId).inputs.find(input => input.id === messageId && input.dataType === 'string')?.defaultValue : undefined;
  const overlay = pageId === 'ui:messageBox' || scoped.ui.customPages.find(page => page.id === pageId)?.opening?.presentation === 'overlay';
  const confirmation = overrides?.confirmation ?? (typeof initialMessage === 'string' && initialMessage.trim() ? initialMessage : overlay ? uiConfirmationSamples.short.text : undefined);
  const inputs = confirmation === undefined || !messageId ? undefined : { [messageId]: confirmation };
  const snapshots = new Map(projected.map(component => [component.id, uiDesignPageSnapshot(scoped, component, inputs, { tooltip: overrides?.tooltip ?? '' })]));
  const components = [...snapshots.values()].map(snapshot => snapshot.component);
  const story = components.some(component => component.binding === 'speaker' || component.binding === 'dialogue') ? uiPreviewStorySample(scoped) : undefined;
  const chapter = components.some(component => component.kind === 'chapterTitle') ? firstChapterSample(scoped) : undefined;
  const saveMode = overrides?.saveMode ?? 'save';
  const bindings: UiMotionContentBindings = {
    ...story, chapterTitle: chapter?.title, chapterSubtitle: chapter?.subtitle, chapterTitleImageId: chapter?.titleImageId,
    ...overrides, confirmation, saveMode, snapshots, effectiveStates: resolveUiComponentStates(components, { design: true }),
    stage: overrides?.stage ?? (components.some(isUiStageDisplayActive) ? uiStagePlan([], 0, uiStageStorySample(scoped)).sample : undefined),
  };
  const options = { design: true, viewport: scoped, playerOpacity: Number(scoped.playerDefaults?.dialogueOpacity ?? 1),
    visible: (component: UiComponent) => (component.page !== 'save' || !component.saveMode || component.saveMode === saveMode) && snapshots.get(component.id)?.values.visible !== false,
    state: (component: UiComponent) => uiDesignPreviewState(overrides?.previewState ?? 'idle', component, snapshots.get(component.id)?.values, !component.action || uiActionAvailable(scoped.ui, component.action)),
  };
  return { scoped, pageProject, theme: pageProject.ui, components, options, bindings, snapshots };
}

export function useUiMotionPageContent(project: Project, pageId: string, uiInstanceId?: string, components?: readonly UiComponent[], bindings?: UiMotionContentBindings) {
  const slots = useUiDesignerMotionSlots();
  bindings ??= slots?.bindings;
  return useMemo(() => prepareUiMotionPageContent(project, pageId, uiInstanceId, components, bindings), [project, pageId, uiInstanceId, components, bindings]);
}

export interface UiMotionComponentContentProps {
  project: Project; component: UiComponent; geometry?: UiLayoutGeometry; state?: UiButtonState; scale: number; assetUrl: AssetUrl; bindings?: UiMotionContentBindings; theme?: UiTheme; deferBadge?: boolean;
}

function sameSample(previous: Readonly<UiMotionComponentContentProps>, next: Readonly<UiMotionComponentContentProps>) {
  if (previous.project !== next.project || previous.state !== next.state || previous.scale !== next.scale || previous.assetUrl !== next.assetUrl || previous.bindings !== next.bindings || previous.theme !== next.theme || previous.deferBadge !== next.deferBadge) return false;
  if (previous.geometry?.width !== next.geometry?.width || previous.geometry?.height !== next.geometry?.height || previous.geometry?.clippedOut !== next.geometry?.clippedOut) return false;
  const before = previous.component, after = next.component;
  if (before === after) return true;
  // Across samples of this same prepared page the host owns position, transform and opacity.
  return !!next.bindings?.snapshots?.has(after.id) && before.id === after.id && before.kind === after.kind && before.width === after.width && before.height === after.height && before.value === after.value;
}

export const UiMotionComponentContent = memo(function UiMotionComponentContent({ project, component, geometry, state = 'idle', scale, assetUrl, bindings, theme, deferBadge }: UiMotionComponentContentProps) {
  const binding = component.binding;
  const fallback = useMemo(() => !bindings && (binding === 'speaker' || binding === 'dialogue') ? uiPreviewStorySample(project) : undefined, [project, binding, bindings]);
  const renderProject = useMemo(() => !theme || theme === project.ui ? project : { ...project, ui: theme }, [project, theme]);
  const shared = { project: renderProject, component, state, scale, assetUrl };
  if (collectionSupports(component) || component.kind === 'flowchart' || component.kind === 'pauseMenu') {
    return <UiCollectionEditProvider value={passiveCollection}><UiFlowEditContext.Provider value={undefined}><div inert style={{ display: 'contents' }}>
      {component.kind === 'choiceList' ? <ChoicePreview {...shared}/> : <UiCollectionPreview {...shared} geometry={geometry} filled={bindings?.saveFilled} saveMode={bindings?.saveMode ?? 'save'}/>}
    </div></UiFlowEditContext.Provider></UiCollectionEditProvider>;
  }
  if (component.kind === 'preference' || component.kind === 'preferenceChoice') {
    const values = bindings?.snapshots?.get(component.id)?.values;
    return <AuthoredPreferencePreview {...shared} value={values?.numberValue ?? values?.booleanValue ?? values?.stringValue}/>;
  }
  if (component.recordImage && !component.assetId && uiImagePaintsPicture(component)) return <span>本行缩略图</span>;
  return <>{component.stageDisplay && <>
    {bindings?.stage && !geometry?.clippedOut && <UiStageDisplaySurface project={project} component={component} width={geometry?.width ?? component.width * project.width} height={geometry?.height ?? component.height * project.height}><PlaybackStage project={project} sample={bindings.stage} assetUrl={assetUrl} mapStage={false}/></UiStageDisplaySurface>}
    <div className="ui-stage-display-guide" data-connected={isUiStageDisplayActive(component)}><span>{isUiStageDisplayActive(component) ? '演出显示 · 剧本示例' : '演出显示 · 未连接'}</span></div>
  </>}<UiComponentContent {...shared} bindings={bindings ?? fallback} theme={theme} deferBadge={deferBadge}/></>;
}, sameSample);
