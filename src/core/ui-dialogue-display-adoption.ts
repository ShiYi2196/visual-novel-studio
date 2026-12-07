import type { Project, UiComponent } from './model';
import { assertUnlocked, templatePage } from './ui-component-templates';
import { resolveUiControllerPage } from './ui-controller-routes';
import { isDialogueDisplayDefinition } from './ui-dialogue-display';
import { uiPrefabInstanceFor } from './ui-prefab';

export function existingDialogueTargets(project: Project, pageId: string, hostId: string, instanceId: string) {
  const page = templatePage(project, pageId);
  if (!page || page.page !== 'custom' && project.ui.instances?.length) return;
  const host = page.local.find(component => component.id === hostId && component.page === page.page);
  const mount = host?.scriptBehaviors?.find(instance => instance.id === instanceId);
  if (!host || !mount?.definition || mount.enabled === false || Object.keys(mount.inputs).length || uiPrefabInstanceFor(project, host.id, pageId)) return;
  if (!project.blueprints.some(graph => graph.id === mount.graphId && isDialogueDisplayDefinition(graph))) return;
  const projection = resolveUiControllerPage(project, page.components, pageId);
  const targets: { field: 'body' | 'speaker'; owner: UiComponent; text: UiComponent }[] = [];
  try {
    assertUnlocked(page, host);
    for (const binding of ['dialogue', 'speaker'] as const) {
      const matches = projection.components.filter(item => item.kind === 'text' && item.binding === binding);
      if (binding === 'speaker' && !matches.length) continue;
      if (matches.length !== 1) return;
      const text = page.local.find(item => item.id === matches[0].id && item.page === page.page);
      const owner = text && page.local.find(item => item.id === text.objectId && item.page === page.page);
      const controller = owner?.controller;
      if (!text || text.binding || !owner || controller?.routes.length !== 1 || controller.enabled === false || controller.openSlots?.length) return;
      const route = controller.routes[0];
      if (route.kind !== 'text' || route.targetId !== text.id || route.binding !== binding || uiPrefabInstanceFor(project, owner.id, pageId) || uiPrefabInstanceFor(project, text.id, pageId)) return;
      assertUnlocked(page, text);
      targets.push({ field: binding === 'dialogue' ? 'body' : 'speaker', owner, text });
    }
  } catch { return; }
  const inputs = Object.fromEntries(targets.map(({ field, text }) => [field, { source: 'component' as const, componentId: text.id }]));
  const proposed = page.components.map(item => {
    const owner = targets.some(target => target.owner === item) ? { ...item, controller: undefined } : item;
    return item === host ? { ...owner, scriptBehaviors: owner.scriptBehaviors?.map(instance => instance.id === instanceId ? { ...instance, inputs } : instance) } : owner;
  });
  const after = resolveUiControllerPage(project, proposed, pageId);
  if (!targets.every(({ text, field }) => after.behaviorRoutes?.some(link => link.owner.id === hostId && link.behavior.behaviorId === instanceId && link.behavior.pinId === field && link.route.targetId === text.id))) return;
  return { mount, targets, inputs };
}

export function adoptExistingDialogueTargets(project: Project, pageId: string, hostId: string, instanceId: string) {
  const proposal = existingDialogueTargets(project, pageId, hostId, instanceId);
  if (!proposal) throw new Error('原接线或目标已发生变化，未修改页面。');
  for (const { owner } of proposal.targets) delete owner.controller;
  proposal.mount.inputs = proposal.inputs;
}
