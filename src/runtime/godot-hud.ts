import { disabledGameRuntimeVisualRoots, gameRuntimeVisualPage } from '../core/game-runtime';
import type { Diagnostic, Project, VariableValue } from '../core/model';
import { uiPageControllerProjection } from '../core/ui-logic';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import type { GodotUiHandlers } from './godot-ui-button';
import { buttonMayUseAction } from './godot-ui-click-plan';
import { projectGodotPage, type GodotUiAction } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

export function godotHudProjection(project: Project, source: ReturnType<typeof uiPageControllerProjection>) {
  const disabled = disabledGameRuntimeVisualRoots(project);
  const components = source.components.map(component => disabled.has(component.id)
    ? { ...component, active: false, visible: false, visibleWhen: undefined, propertyControls: undefined } : component);
  return { ...source, components };
}

export function prepareGodotHud(project: Project, requireMedia: GodotMediaRequest, warnings: Diagnostic[],
  values: Record<string, VariableValue>, events: GodotUiHandlers, hasFlowchart: () => boolean) {
  const page = gameRuntimeVisualPage(project);
  if (!page?.components.length) return;
  const source = godotHudProjection(project, uiPageControllerProjection(project, page.id));
  const { components } = source;
  const projection = projectGodotPage(project, page.id, 'hud', requireMedia, warnings, values, events, source);
  for (const problem of projection.problems) projection.warn(undefined, problem.message);
  const actions = new Set<GodotUiAction>(['blueprint', 'save', 'load', 'pause', 'history', 'rollback', 'voiceSettings', 'staff', 'chapterSelect']);
  if (!uiPage(project, presentedUiPageId(project, 'ui:preferences'))?.disabled) actions.add('preferences');
  if (projection.rows.some(row => row.visible && buttonMayUseAction(project, row.component, 'flowchart')) && hasFlowchart()) actions.add('flowchart');
  const compiled = projection.layers(projection.rows, actions);
  const inactive = new Set(compiled.filter(layer => layer.button?.action === 'unsupported').map(layer => layer.id));
  const layers = compiled.filter(layer => !inactive.has(layer.id));
  for (const layer of layers) {
    if (layer.actionOwner && inactive.has(layer.actionOwner)) delete layer.actionOwner;
    if (layer.owner && inactive.has(layer.owner)) delete layer.owner;
  }
  if (!layers.length && !components.some(component => component.audioSource) && !events.properties(page.id).fields().animationControls) return;
  const fields = projection.fields();
  if (!layers.length && !fields.audioSources && !fields.animationControls) return;
  const onShow = projection.onShow();
  return { ...fields, width: project.width, height: project.height, layout: projection.layout, layers, ...(onShow && { onShow }) };
}

export function finalizeGodotHud(hud: ReturnType<typeof prepareGodotHud>, referenced: ReadonlySet<string>) {
  if (!hud) return;
  if (hud.audioSources) {
    for (const [id, source] of Object.entries(hud.audioSources)) {
      if (!source.assetId && !referenced.has(id)) delete hud.audioSources[id];
    }
    if (!Object.keys(hud.audioSources).length) delete hud.audioSources;
  }
  if (hud.layers.length || hud.audioSources || hud.animationControls) return hud;
}
