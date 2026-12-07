import type { Project, UiComponent } from './model';
import { assertUnlocked, templatePage } from './ui-component-templates';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiPrefabInstanceFor } from './ui-prefab';
import { uiButtonClickPlan } from './ui-click-steps';
import { uiBehaviorIsRouteOnly } from './ui-behavior-definition';
import { indexUiAuthorRoutes } from './ui-author-routes';
import { projectReferences } from './project-references';

export function localButtonActionCandidate(project: Project, pageId: string, buttonId: string) {
  const page = templatePage(project, pageId);
  if (!page || page.page !== 'custom' && project.ui.instances?.length) return;
  const button = page.local.find(item => item.id === buttonId && item.page === page.page && item.kind === 'button');
  if (!button?.objectId || button.nativeSlot || button.action || button.blueprintId || button.preference || button.recordAction || uiButtonClickPlan(project.ui, button)) return;
  const owner = page.local.find(item => item.id === button.objectId && item.page === button.page);
  if (!owner?.objectRoot) return;
  if (uiPrefabInstanceFor(project, owner.id, pageId) || uiPrefabInstanceFor(project, button.id, pageId)) return;
  try { assertUnlocked(page, button); } catch { return; }
  const projected = resolveUiControllerPage(project, page.components, pageId);
  if (!projected.actionTargets?.has(button.id)) return;
  const action = projected.components.find(item => item.id === button.id)?.action;
  if (!action || ['blueprint', 'setPlayerPreference', 'confirmYes', 'confirmNo'].includes(action)) return;
  const links = indexUiAuthorRoutes(project, page.components, pageId, projected).get(buttonId)?.filter(link => link.route.kind === 'action');
  if (links?.length !== 1) return;
  const [link] = links;
  if (link.owner.id !== owner.id || link.route.kind !== 'action' || link.route.action !== action) return;
  const behaviorId = link.behavior?.behaviorId;
  if (!behaviorId) {
    const controller = owner.controller;
    if (controller?.routes.length === 1 && !controller.openSlots?.length && controller.enabled !== false) return { owner, button, action };
    return;
  }
  const instance = owner.scriptBehaviors?.find(item => item.id === behaviorId);
  const graph = instance && project.blueprints.find(item => item.id === instance.graphId);
  if (!instance || !graph || !uiBehaviorIsRouteOnly(graph) || graph.exposedInputs.length !== 1 || graph.exposedOutputs.length
    || Object.keys(instance.inputs).length !== 1 || Object.keys(graph.componentDefinition?.routes ?? {}).length !== 1) return;
  const definition = graph.componentDefinition;
  if (definition?.version === 2 && (definition.events?.length || definition.state?.length || definition.messages?.length)) return;
  return { owner, button, action, instanceId: instance.id };
}

export function moveActionToButton(project: Project, pageId: string, buttonId: string, expected: NonNullable<UiComponent['action']>) {
  const current = localButtonActionCandidate(project, pageId, buttonId);
  if (!current || current.action !== expected) throw new Error('按钮的接线已变化，未转换。请重新查看来源。');
  if (current.instanceId) {
    if (projectReferences(project).some(ref => ref.kind === 'uiScriptBehavior' && ref.id === current.instanceId && ref.role === 'use')) throw new Error('这份组件实例仍被引用，已保留原接线。');
    const remaining = current.owner.scriptBehaviors!.filter(instance => instance.id !== current.instanceId);
    if (remaining.length) current.owner.scriptBehaviors = remaining; else delete current.owner.scriptBehaviors;
  } else delete current.owner.controller;
  current.button.action = current.action;
}
