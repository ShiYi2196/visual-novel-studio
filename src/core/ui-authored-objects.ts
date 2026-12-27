import type { Project, UiComponent, UiTheme } from './model';
import { uiContentMatches, UnsupportedProjectFormatError } from './project-format';

function assertObjectRecord(component: UiComponent, location: string) {
  const root = component.objectRoot === true && component.kind === 'panel' && !component.objectId;
  const member = component.objectId && !component.objectRoot;
  if ((root || member) && component.template === undefined && component.templatePart === undefined && component.templateFontSize === undefined) return;
  const label = component.name?.trim() || component.text?.trim().slice(0, 32);
  const identity = label ? `“${label}”（${component.id}）` : `“${component.id}”`;
  throw new UnsupportedProjectFormatError(`${location}中的${identity}仍使用${root || member ? '旧控件模板' : '独立控件'}。请先转换为对象和组件，原文件和备份保持不变。`);
}

export function assertUiObjectRecords(components: readonly UiComponent[], location: string) {
  for (const component of components) assertObjectRecord(component, location);
}

export function assertProjectUiObjects(project: Project, before?: Project) {
  assertAuthoredUiObjects(project.ui, before?.ui);
  if (project.extensions && project.extensions !== before?.extensions) uiContentMatches({ ui: {}, extensions: project.extensions }, component => {
    assertObjectRecord(component, '扩展页面或还原记录');
    return false;
  });
}

export function assertAuthoredUiObjects(ui: UiTheme, before?: UiTheme) {
  if (ui === before) return;
  if (ui.components !== before?.components) assertUiObjectRecords(ui.components, '系统页面');
  if (ui.customPages !== before?.customPages) for (const [index, page] of ui.customPages.entries()) {
    if (page.components !== before?.customPages[index]?.components) assertUiObjectRecords(page.components, `页面“${page.name}”`);
  }
  if (ui.instances !== before?.instances) for (const instance of ui.instances ?? []) assertUiObjectRecords(instance.components, `界面方案“${instance.name}”`);
  if (ui.prefabs !== before?.prefabs) for (const prefab of ui.prefabs ?? []) assertUiObjectRecords(prefab.components, `预制体“${prefab.name}”`);
  if (ui.prefabInstances !== before?.prefabInstances) for (const instance of ui.prefabInstances ?? []) {
    assertUiObjectRecords(instance.baseline.components, `预制体“${instance.baseline.name}”的实例基准`);
  }
}
