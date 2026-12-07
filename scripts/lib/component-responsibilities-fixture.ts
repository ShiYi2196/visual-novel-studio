import { createAuthoringProject, type Project } from '../../src/core/model';
import { createConfirmationPage } from '../../src/core/game-flow';
import { buildUiConfirmationLayout } from '../../src/core/ui-confirmation-layout';
import { attachRouteComponent } from './route-component-fixture';
import { insertUiObject, addUiObjectComponent } from '../../src/core/ui-objects';

export function componentResponsibilitiesFixture(name: string) {
  const project = createAuthoringProject(name);
  const dialog = createConfirmationPage(project, '旧确认框');
  let serial = 0;
  const layout = buildUiConfirmationLayout({ pageId: dialog.page.id, colors: project.ui, makeId: role => 'qa_legacy_' + role + '_' + ++serial });
  dialog.page.components = layout.components;
  const owner = layout.components.find(item => item.id === layout.windowRootId)!;
  delete layout.components.find(item => item.id === layout.textId)!.propertyControls;
  layout.components.filter(item => item.kind === 'button').forEach(item => { delete item.action; delete item.nativeSlot; });
  attachRouteComponent(project, owner, [layout.messageRoute, ...layout.actionRoutes]);
  const disabled = insertUiObject(project, 'ui:main', undefined, { name: '停用提示来源' });
  const tooltip = addUiObjectComponent(project, 'ui:main', disabled.id, 'text', { text: '' });
  attachRouteComponent(project, disabled, [{ kind: 'text', binding: 'tooltip', targetId: tooltip.id }]);
  disabled.scriptBehaviors![0].enabled = false;
  return { project, pageId: dialog.page.id, ownerId: owner.id, mount: owner.scriptBehaviors![0].id, graphId: owner.scriptBehaviors![0].graphId,
    textOwner: layout.objectId, textId: layout.textId, yesId: layout.buttonIds.confirmYes!, disabledId: disabled.id };
}

export function responsibilitiesSnapshot(project: Project) {
  return { nodes: project.nodes, scriptText: project.scriptText, assets: project.assets, blueprints: project.blueprints };
}
