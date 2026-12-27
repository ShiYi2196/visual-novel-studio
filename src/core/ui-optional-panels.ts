import { makeId, uiComponentLimit, type Project } from './model';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { enableUiPage } from './ui-page-authoring';
import { storedUiPagesInUse } from './ui-page-authoring-visibility';
import { builtinUiPages, isOptionalUiPanel, type OptionalUiPanel } from './ui-page-catalog';
import { uiPageTheme } from './ui-page-settings';
import { buildSystemUiPrefab } from './ui-system-prefabs';

export { optionalUiPanels, type OptionalUiPanel } from './ui-page-catalog';

export function createOptionalUiPanel(project: Project, role: OptionalUiPanel) {
  if (!isOptionalUiPanel(role)) throw new Error('不支持创建此系统页面。');
  if (storedUiPagesInUse(project, [role]).has(role)) throw new Error('「' + builtinUiPages[role].name + '」已存在，请从页面目录打开。');
  const { ui } = project;
  const owner = ui.activeInstanceId ? ui.instances?.find(instance => instance.id === ui.activeInstanceId) : ui;
  if (!owner) throw new Error('界面方案已不存在，请重新选择。');
  const pageId = 'ui:' + role;
  const components = buildSystemUiPrefab(project, role, pageId, makeId, uiPageTheme(project, pageId), 'optionalPage');
  if (owner.components.length + components.length > uiComponentLimit) throw new Error('创建后会超过当前方案的 ' + uiComponentLimit + ' 个界面对象上限。');
  (owner.pages ??= {})[role] = { layout: 'custom' };
  owner.components.push(...components);
  enableUiPage(project, role);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return pageId;
}
