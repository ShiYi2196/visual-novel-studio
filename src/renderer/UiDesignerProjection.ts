import { useCallback, useMemo, useState } from 'react';
import type { Project, UiComponent } from '../core/model';
import { uiTooltip } from '../core/ui';
import type { UiRectChange } from '../core/ui-arrange';
import { uiActionAvailable } from '../core/ui-availability';
import { resolveUiComponentStates } from '../core/ui-component-state';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from '../core/ui-design-page-preview';
import { resolveUiHierarchy } from '../core/ui-hierarchy';
import { uiDesignPreviewState } from '../core/ui-inspector-preview';
import type { UiPropertyControlSnapshot } from '../core/ui-property-control-snapshot';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { uiStagePlan, uiStageStorySample } from '../core/ui-stage-preview';
import type { UiDesignerPreview } from './UiDesignerPreview';
import { useManagedListDesign } from './useManagedListDesign';

interface ProjectionOptions {
  project: Project;
  pageId?: string;
  components: UiComponent[];
  preview: UiDesignerPreview;
  selectedId?: string;
  selectPrimary: (id?: string) => void;
  advanced: boolean;
  storyPosition?: { nodeId?: string; lineId?: string };
}

export function useUiDesignerProjection({ project, pageId, components, preview, selectedId, selectPrimary, advanced, storyPosition }: ProjectionOptions) {
  const { page, state, saveMode, saveFilled, bindings } = preview;
  const [hoveredButton, setHoveredButton] = useState<string>();
  const objectClickTargets = useMemo(() => new Map(components.flatMap(component =>
    component.objectId && component.kind === 'button' ? [[component.objectId, component.id] as const] : [])), [components]);
  const hoverHandlers = (component: UiComponent) => {
    const target = component.kind === 'button' ? component.id : component.objectId && objectClickTargets.get(component.objectId);
    return {
      onPointerEnter: () => { if (target) setHoveredButton(target); },
      onPointerLeave: () => { if (target) setHoveredButton(undefined); },
    };
  };

  const controller = useMemo(() => resolveUiDesignControllerPage(project, components, pageId), [project, components, pageId]);
  const hasStageDisplay = controller.components.some(isUiStageDisplayActive);
  const stage = useMemo(() => {
    if (!hasStageDisplay || advanced) return;
    const selection = storyPosition?.nodeId && storyPosition.lineId ? { nodeId: storyPosition.nodeId, lineId: storyPosition.lineId } : undefined;
    return uiStagePlan([], 0, uiStageStorySample(project, selection)).sample;
  }, [hasStageDisplay, advanced, project, storyPosition?.nodeId, storyPosition?.lineId]);

  const { samples: managed, selection: managedSelection } = useManagedListDesign(project, pageId, components, selectedId, selectPrimary);
  const { confirmation } = bindings;
  const inputs = useMemo(() => confirmation === undefined ? undefined : { message: confirmation }, [confirmation]);
  const designTooltip = useMemo(() => {
    const hovered = controller.components.find(component => component.id === hoveredButton);
    return hovered ? uiTooltip(uiDesignPageSnapshot(project, hovered, inputs).component) : '';
  }, [controller, project, hoveredButton, inputs]);
  const snapshots = useMemo(() => {
    const result = new Map<string, UiPropertyControlSnapshot>();
    for (const component of controller.components) {
      const snapshot = uiDesignPageSnapshot(project, component, inputs, { tooltip: designTooltip });
      const sample = managed.get(component.id);
      if (!sample) {
        result.set(component.id, snapshot);
        continue;
      }
      const projected = { ...snapshot.component, visible: sample.visible && snapshot.component.visible !== false };
      if (sample.text !== undefined) projected.text = sample.text;
      if (sample.image !== undefined) projected.assetId = sample.image ?? undefined;
      if (sample.scrollY !== undefined) projected.layout = { ...projected.layout, version: 1, scrollY: sample.scrollY };
      result.set(component.id, {
        ...snapshot, component: projected,
        values: { ...snapshot.values, visible: sample.visible && snapshot.values.visible !== false },
      });
    }
    return result;
  }, [controller, project, inputs, managed, designTooltip]);
  const designComponents = useMemo(() => [...snapshots.values()].map(snapshot => snapshot.component), [snapshots]);
  const effectiveStates = useMemo(() => resolveUiComponentStates(designComponents, { design: true }), [designComponents]);
  const visibleInHierarchy = useCallback((component: UiComponent) =>
    page !== 'save' || !component.saveMode || component.saveMode === saveMode, [page, saveMode]);
  const visibleOnCanvas = useCallback((component: UiComponent) =>
    visibleInHierarchy(component) && snapshots.get(component.id)?.values.visible !== false, [visibleInHierarchy, snapshots]);
  const stateFor = useCallback((component: UiComponent) => uiDesignPreviewState(
    state === 'idle' && hoveredButton === component.id ? 'hover' : state,
    component, snapshots.get(component.id)?.values, !component.action || uiActionAvailable(project.ui, component.action),
  ), [state, hoveredButton, snapshots, project.ui]);

  const hoveredComponent = hoveredButton ? snapshots.get(hoveredButton)?.component : undefined;
  const tooltip = hoveredComponent ? uiTooltip(hoveredComponent) : undefined;
  const sampleBindings = (showPlaceholder: boolean) => ({ ...bindings, effectiveStates, tooltip: tooltip ?? (showPlaceholder ? '按钮悬停提示' : '') });
  const motionBindings = useMemo(() => ({ ...bindings, tooltip, stage, saveMode, saveFilled, previewState: state }),
    [bindings, tooltip, stage, saveMode, saveFilled, state]);
  return {
    controller, snapshots, designComponents, visibleInHierarchy, visibleOnCanvas, stateFor, hoverHandlers,
    hasStageDisplay, stage, sampleBindings, motionBindings, managedSelection,
  };
}

export function useUiDesignerRows(project: Project, design: ReturnType<typeof useUiDesignerProjection>, preview: readonly UiRectChange[]) {
  const { designComponents, visibleOnCanvas, stateFor } = design;
  return useMemo(() => {
    const changes = new Map(preview.map(change => [change.id, change.rect]));
    const positioned = designComponents.map(component => changes.has(component.id) ? { ...component, ...changes.get(component.id) } : component);
    return resolveUiHierarchy(positioned, {
      design: true, viewport: project, playerOpacity: Number(project.playerDefaults?.dialogueOpacity ?? 1),
      visible: visibleOnCanvas, state: stateFor,
    });
  }, [designComponents, preview, project, visibleOnCanvas, stateFor]);
}
