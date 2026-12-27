import { addGameRuntimeObject, gameRuntimeVisualPage } from './game-runtime';
import { gameRuntimeResourceName } from './game-runtime-schema';
import { makeId, type CustomUiPage, type Project } from './model';
import { persistentUiProjectFormat, requireProjectFormat } from './project-format';
import { insertUiObject } from './ui-objects';
import { uiPageOpeningPresets } from './ui-page-opening';

export function ensureGameRuntimeUiPage(project: Project): CustomUiPage {
  const current = gameRuntimeVisualPage(project);
  if (current) return current;
  if (project.gameRuntime?.pageId) throw new Error('常驻画布已不存在，请恢复对应页面。');
  if (project.ui.customPages.length >= 64) throw new Error('自定义页面数量已达上限。');
  const runtime = project.gameRuntime ??= { version: 1, id: 'game_runtime', name: gameRuntimeResourceName, objects: [] };
  const page: CustomUiPage = { id: makeId('page'), name: '常驻对象画布', modal: false, components: [], opening: { ...uiPageOpeningPresets.hud.value } };
  project.ui.customPages.push(page);
  runtime.pageId = page.id;
  requireProjectFormat(project, persistentUiProjectFormat);
  return page;
}

export function ensureGameRuntimeUiObject(project: Project, objectId: string) {
  const object = project.gameRuntime?.objects.find(item => item.id === objectId);
  if (!object) throw new Error('常驻对象已不存在。');
  const page = ensureGameRuntimeUiPage(project);
  const current = page.components.find(component => component.id === object.uiObjectId && component.objectRoot && !component.parentId);
  if (current) return current;
  if (object.uiObjectId) throw new Error('关联的常驻可视对象已不存在。');
  const root = insertUiObject(project, page.id, undefined, { name: object.name });
  object.uiObjectId = root.id;
  return root;
}

export function enableGameRuntimeCanvas(project: Project) {
  ensureGameRuntimeUiPage(project);
  for (const object of project.gameRuntime!.objects) ensureGameRuntimeUiObject(project, object.id);
}

export function addGameRuntimeUiObject(project: Project, name: string) {
  const object = addGameRuntimeObject(project, name);
  return { object, root: ensureGameRuntimeUiObject(project, object.id) };
}

export function setGameRuntimeUiActive(project: Project, rootId: string, enabled: boolean) {
  const root = gameRuntimeVisualPage(project)?.components.find(component => component.id === rootId);
  if (!root?.objectRoot || root.propertyControls?.active) return false;
  const owner = project.gameRuntime?.objects.find(object => object.uiObjectId === rootId);
  if (owner) delete owner.enabled;
  if (enabled) delete root.active; else root.active = false;
  return true;
}
