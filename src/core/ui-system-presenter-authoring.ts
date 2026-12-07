import { makeId, uiComponentLimit, uiComponentSchema, type Project, type UiComponent } from './model';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { assertUnlocked, editTarget, templatePage } from './ui-component-templates';
import { confirmationPageInterface } from './ui-confirmation';
import { resolveUiControllerPage, uiControllerRouteKey } from './ui-controller-routes';
import { uiControllerRouteLimit, uiControllerViews, type UiControllerSlotSource } from './ui-controller-schema';
import { uiPageTheme } from './ui-page-settings';
import { dialogueDisplayDefinition, dialogueDisplayMount, withDialogueDisplayDefinition } from './ui-dialogue-display';
import { buildSystemUiPrefab, systemPrefabParts } from './ui-system-prefabs';
import { isUiSystemPageRole, isUiSystemPresenterHost, uiSystemPresenterMountProblem, uiSystemPresenterType } from './ui-system-presenters';
import { builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';

/** One source of truth for generated controller slots and the manual wiring UI. */
export const uiSystemPresenterSlots: Record<BuiltinUiPage, readonly UiControllerSlotSource[]> = {
  main: [{ kind: 'text', binding: 'title' }, { kind: 'action', action: 'start' }],
  say: [],
  choice: [{ kind: 'view', view: 'choiceList' }],
  save: [{ kind: 'view', view: 'saveSlots' }],
  preferences: [{ kind: 'preference', preference: 'musicVolume' }],
  voiceSettings: [{ kind: 'preference', preference: 'characterVolume' }],
  pause: [{ kind: 'view', view: 'pauseMenu' }],
  history: [{ kind: 'view', view: 'historyList' }],
  gallery: [{ kind: 'view', view: 'galleryGrid' }],
  musicRoom: [{ kind: 'view', view: 'musicTrackList' }],
  voiceCollection: [{ kind: 'view', view: 'voiceCollection' }],
  chapterSelect: [{ kind: 'view', view: 'chapterList' }],
  chapterTitle: [{ kind: 'view', view: 'chapterTitle' }],
  messageBox: [{ kind: 'text', binding: 'confirmation' }, { kind: 'action', action: 'confirmYes' }, { kind: 'action', action: 'confirmNo' }],
  staff: [{ kind: 'view', view: 'staffRoll' }],
  keyboard: [{ kind: 'view', view: 'keyboard' }],
  flowchart: [{ kind: 'view', view: 'flowchart' }],
  gameOver: [{ kind: 'view', view: 'gameOver' }],
};

export function buildSystemPresenterLayout(project: Project, pageId: string, role: BuiltinUiPage, ownerId: string, createId = makeId): UiComponent[] {
  const parts = systemPrefabParts(role).flatMap(part => buildSystemUiPrefab(project, part, pageId, createId, uiPageTheme(project, pageId)));
  const byId = new Map(parts.map(component => [component.id, component]));
  for (const part of parts) {
    if (!part.parentId && !part.objectId) part.parentId = ownerId;
    if (uiControllerViews.some(view => view === part.kind) && part.kind !== 'messageBox' && part.objectId) {
      const owner = byId.get(part.objectId)!;
      (owner.controller ??= { version: 1, routes: [] }).routes.push({ kind: 'view', view: part.kind as typeof uiControllerViews[number], targetId: part.id });
      part.kind = 'panel';
    }
  }
  return parts;
}

export function addUiSystemPresenter(project: Project, pageId: string, ownerId: string, role: BuiltinUiPage, layout: boolean) {
  const page = templatePage(project, pageId), component = page?.components.find(item => item.id === ownerId);
  if (!page || page.page !== 'custom' || !component || !isUiSystemPresenterHost(component) || !isUiSystemPageRole(role)) throw new Error('请选择自定义页面上的独立对象及有效的呈现用途。');
  assertUnlocked(page, component);
  const mountProblem = uiSystemPresenterMountProblem(component, page.components);
  if (mountProblem) throw new Error(mountProblem);
  if (page.components.some(item => item.scriptBehaviors?.some(behavior => behavior.builtin?.type === uiSystemPresenterType && behavior.builtin.fields.role === role))) throw new Error(`当前页面已添加「${builtinUiPages[role].name}」呈现用途。`);
  const definitions = role === 'say' ? withDialogueDisplayDefinition(project) : project;
  const generated = layout ? buildSystemPresenterLayout(definitions, pageId, role, ownerId) : [];
  if (page.local.length + generated.length > uiComponentLimit) throw new Error(`添加后会超过 ${uiComponentLimit} 个界面对象。`);
  const target: UiComponent = { ...component, scriptBehaviors: [...component.scriptBehaviors ?? []] };
  (target.scriptBehaviors ??= []).push({ id: makeId('builtin'), builtin: { type: uiSystemPresenterType, version: 1, fields: { role } }, graphId: '', event: 'show', inputs: {} });
  if (!layout && role === 'say') target.scriptBehaviors.push(dialogueDisplayMount(dialogueDisplayDefinition(definitions).id, makeId('behavior')));
  if (!uiComponentSchema.shape.scriptBehaviors.safeParse(target.scriptBehaviors).success) throw new Error('当前对象无法添加挂载，请检查现有组件或选择其他对象。');
  if (!layout && uiSystemPresenterSlots[role].length) {
    const controller = target.controller ?? { version: 1 as const, routes: [] };
    const known = new Set([...controller.routes, ...controller.openSlots ?? []].map(uiControllerRouteKey));
    const openSlots = [...controller.openSlots ?? [], ...uiSystemPresenterSlots[role].filter(slot => !known.has(uiControllerRouteKey(slot)))];
    if (controller.routes.length + openSlots.length > uiControllerRouteLimit) throw new Error('控制器槽位已达上限，请选择其他对象或释放现有槽位。');
    target.controller = { ...controller, openSlots: openSlots.length ? openSlots : undefined };
  }
  const confirmation = role === 'messageBox' ? confirmationPageInterface(project, pageId) : undefined;
  if (layout) {
    const proposedComponents = [...page.components.map(item => item === component ? target : item), ...generated];
    const proposed: Project = { ...definitions, ui: { ...project.ui,
      customPages: project.ui.customPages.map(item => item.id === pageId ? { ...item, components: proposedComponents } : item),
      ...(confirmation ? { pageInterfaces: { ...project.ui.pageInterfaces, [pageId]: confirmation } } : {}),
    } };
    const ids = new Set(generated.map(component => component.id));
    const problem = resolveUiControllerPage(proposed, proposedComponents, pageId).problems.find(problem => ids.has(problem.ownerId));
    if (problem) throw new Error(problem.message);
  }
  Object.assign(editTarget(project, page, component), target);
  project.blueprints = definitions.blueprints;
  if (layout) page.local.push(...generated);
  if (confirmation) (project.ui.pageInterfaces ??= {})[pageId] = confirmation;
  requireProjectFormat(project, pageAndBindingFormat({ ui: { components: [target, ...generated] } }));
}
