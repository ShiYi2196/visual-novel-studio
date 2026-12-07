import { effectiveUiComponents, effectiveUiTheme, inheritanceReaches, makeId, uiComponentLimit, type Project, type UiComponent, type UiPageInterface } from './model';
import { pageAndBindingFormat, requireProjectFormat, uiConfirmationProjectFormat, uiControllerProjectFormat } from './project-format';
import { sameProjectValue } from './project-history';
import { mutateProject, projectReadSnapshot } from './project-mutation';
import { editableUiPages } from './ui';
import { assertUnlocked, templatePage, type TemplatePage } from './ui-component-templates';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiControllerOwnerProblem, uiControllerRouteLimit, uiControllerSchema, type UiController, type UiControllerSlotSource } from './ui-controller-schema';
import { bindingNames } from './ui-names';
import { insertUiAuthoringObject } from './ui-object-recipes';
import { confirmationMessageReceiver } from './ui-native-confirmation';
import { buildUiConfirmationLayout, confirmationActions, type ConfirmationAction, type ConfirmationActionRoute } from './ui-confirmation-layout';
import { baseConfirmationInterface, defaultConfirmationPageId } from './ui-confirmation-schema';
import { uiPage } from './ui-pages';
import { uiRepeatRow } from './ui-repeat';
import { confirmationMessageParameterId } from './ui-dialog-contract';

const nativeTextPages = { title: 'main', speaker: 'say', dialogue: 'say', confirmation: 'messageBox' } as const;
export type UiNativeTextBinding = keyof typeof nativeTextPages;
type TextPlacement = Pick<UiComponent, 'x' | 'y' | 'width' | 'height' | 'style'>;

function context(project: Project, page: UiComponent['page'], instanceId = project.ui.activeInstanceId) {
  const scoped = { ...project, ui: { ...project.ui, activeInstanceId: instanceId } };
  const components = effectiveUiComponents(scoped.ui).filter(component => component.page === page);
  return { instanceId, components, definition: project.ui.pageInterfaces?.[`ui:${page}`], name: project.ui.instances?.find(instance => instance.id === instanceId)?.name,
    layout: page === 'messageBox' ? effectiveUiTheme(scoped.ui).pages?.messageBox?.layout : undefined,
    view: resolveUiControllerPage(scoped, components, `ui:${page}`) };
}
type PageContext = ReturnType<typeof context>;
type NativeTextRoute = { kind: 'text'; binding: UiNativeTextBinding };
type NewRoutes = { ownerId: string; offset: number; count: number };

function matchesNativeTextRoute(slot: UiControllerSlotSource, source: NativeTextRoute, definition?: UiPageInterface) {
  return slot.kind === 'text' && slot.binding === source.binding
    || source.binding === 'confirmation' && slot.kind === 'pageInput' && slot.pageId === defaultConfirmationPageId && slot.parameterId === confirmationMessageParameterId(definition) && slot.property === 'text';
}

function controllerOwner(project: Project, page: TemplatePage, route: NativeTextRoute, descendants: readonly PageContext[]) {
  const owners = page.components.filter(component => component.controller);
  const definition = project.ui.pageInterfaces?.[defaultConfirmationPageId];
  if (owners.some(owner => owner.controller!.routes.some(slot => matchesNativeTextRoute(slot, route, definition)))) {
    throw new Error(`已有「${bindingNames[route.binding]}」联动，请先修复该联动的目标。`);
  }
  const pending = owners.flatMap(owner => owner.controller!.openSlots?.flatMap((slot, index) => matchesNativeTextRoute(slot, route, definition) ? [{ owner, index }] : []) ?? []);
  const localCounts = new Map<string, number>();
  for (const { id } of page.local) localCounts.set(id, (localCounts.get(id) ?? 0) + 1);
  const prefabIds = new Set(project.ui.prefabInstances?.flatMap(instance => Object.values(instance.ids)));
  const instanceId = project.ui.activeInstanceId;
  const otherOwners = new Set([
    ...(instanceId ? project.ui.components : []),
    ...(project.ui.instances ?? []).filter(instance => instance.id !== instanceId).flatMap(instance => instance.components),
  ].map(component => component.id));
  const eligible = (owner: UiComponent) => {
    if (localCounts.get(owner.id) !== 1 || otherOwners.has(owner.id) || prefabIds.has(owner.id) || owner.editor?.hidden || owner.template || owner.templatePart
      || uiControllerOwnerProblem(owner) || owner.controller?.version !== 1 || owner.controller.enabled === false || uiRepeatRow(page.components, owner)
      || descendants.some(descendant => !descendant.components.some(component => component.id === owner.id))) return false;
    try { assertUnlocked(page, owner); return true; }
    catch { return false; }
  };
  if (pending.length > 1) throw new Error(`有多个待接的「${bindingNames[route.binding]}」槽位，请先在页面控制器中保留一个。`);
  if (pending.length) {
    if (!eligible(pending[0].owner)) throw new Error(`「${bindingNames[route.binding]}」的待接槽位不可在当前方案修改，请先解锁控制器或回到来源方案接线。`);
    return pending[0];
  }
  if (route.binding === 'confirmation') return { owner: undefined, index: undefined };
  const available = owners.filter(owner => eligible(owner) && owner.controller!.routes.length + (owner.controller!.openSlots?.length ?? 0) < uiControllerRouteLimit);
  if (available.length > 1) throw new Error(`当前页面有多个可用控制器，请先在指定控制器上添加「${bindingNames[route.binding]}」待接槽位，再点击内置文字或创建布局。`);
  return { owner: available[0], index: undefined };
}

function hasConfirmationSlot(component: UiComponent, action: ConfirmationAction) {
  return [...(component.controller?.routes ?? []), ...(component.controller?.openSlots ?? [])].some(slot => slot.kind === 'action' && slot.action === action);
}

function appendConfirmationLayout(project: Project, page: TemplatePage, projected: readonly UiComponent[], descendants: readonly PageContext[]) {
  const buttons = confirmationActions.filter(action => !projected.some(component => component.kind === 'button' && component.action === action));
  if (page.components.some(component => buttons.some(action => hasConfirmationSlot(component, action)))) {
    throw new Error('已有未生效的确认或取消按钮槽位，请先在页面控制器中修复目标。');
  }
  const firstLayer = [page.components, ...descendants.map(item => item.components)].reduce((lowest, components) => components.reduce((layer, item) => Math.min(layer, item.layer ?? 0), lowest), 0);
  const layout = buildUiConfirmationLayout({ pageId: defaultConfirmationPageId, colors: effectiveUiTheme(project.ui), makeId: role => makeId('ui_confirm_' + role), layer: firstLayer - 1, buttons });
  const messageId = confirmationMessageParameterId(project.ui.pageInterfaces?.[defaultConfirmationPageId]);
  const text = layout.components.find(component => component.id === layout.textId)!;
  text.propertyControls!.text.stack!.base = messageId ? { kind: 'pageInput', pageId: defaultConfirmationPageId, parameterId: messageId } : { kind: 'content', binding: 'confirmation' };
  if (page.local.length + layout.components.length > uiComponentLimit) throw new Error('当前页面或方案的控件数量已达到上限。');
  page.local.push(...layout.components);
  requireProjectFormat(project, uiConfirmationProjectFormat);
  (project.ui.pageInterfaces ??= {})[defaultConfirmationPageId] ??= baseConfirmationInterface();
  const pages = editableUiPages(project.ui);
  pages.messageBox = { ...pages.messageBox, layout: 'custom' };
  return layout;
}

function assertNativeTextInsertion(original: PageContext, updated: PageContext, source: NativeTextRoute,
    routes: readonly NewRoutes[], textId: string, addedActions?: readonly ConfirmationActionRoute[]) {
  const prefix = updated.name ? `为保留方案“${updated.name}”的配置，` : '';
  const isNewRoute = ({ ownerId, routeIndex }: PageContext['view']['problems'][number]) => routeIndex !== undefined
    && routes.some(route => route.ownerId === ownerId && routeIndex >= route.offset && routeIndex < route.offset + route.count);
  const newProblem = updated.view.problems.find(isNewRoute);
  const byId = new Map(updated.view.components.map(component => [component.id, component]));
  const otherReservation = updated.components.some(component => !routes.some(route => route.ownerId === component.id) && component.controller?.openSlots?.some(slot => matchesNativeTextRoute(slot, source, updated.definition)));
  const target = byId.get(textId);
  const directTitle = (component: UiComponent) => component.propertyControls?.text?.stack?.base.kind === 'content' && component.propertyControls.text.stack.base.binding === 'title';
  const receivesText = target && (addedActions ? confirmationMessageReceiver(target, defaultConfirmationPageId, updated.definition) : target.binding === source.binding || source.binding === 'title' && directTitle(target));
  if (newProblem || !receivesText || otherReservation
    || source.binding === 'title' && target && directTitle(target) && original.view.components.some(component => component.binding === 'title' || directTitle(component))
    || !sameProjectValue(original.view.problems, updated.view.problems.filter(problem => !isNewRoute(problem)))
    || original.view.components.some(component => !routes.some(route => route.ownerId === component.id) && !sameProjectValue(component, byId.get(component.id)))) {
    throw new Error(`${prefix}未创建系统文字：${newProblem?.message ?? '新增联动与已有文字或控制器槽位冲突。'}`);
  }
  if (addedActions && (updated.layout !== 'custom' || original.view.components.some(component => confirmationMessageReceiver(component, defaultConfirmationPageId, original.definition)) || confirmationActions.some(action => {
    const isButton = (component: UiComponent) => component.kind === 'button' && component.action === action;
    const requested = addedActions.find(route => route.action === action), providers = updated.view.components.filter(isButton);
    return !providers.length || requested && (providers.length !== 1 || providers[0].id !== requested.targetId
      || original.view.components.some(isButton) || original.components.some(component => hasConfirmationSlot(component, action)));
  }))) throw new Error(`${prefix}未创建确认框：已有布局设置与完整确认框冲突，或系统按钮会缺失或重复。`);
}

function insertNativeText(project: Project, binding: UiNativeTextBinding, placement: TextPlacement, confirmationLayout = false) {
  const pageKind = nativeTextPages[binding], pageId = `ui:${pageKind}`;
  const before = projectReadSnapshot(project);
  const initial = context(before, pageKind);
  const existing = initial.view.components.find(component => confirmationLayout ? confirmationMessageReceiver(component, pageId, initial.definition) : component.kind === 'text' && (component.binding === binding || binding === 'title' && component.propertyControls?.text?.stack?.base.kind === 'content' && component.propertyControls.text.stack.base.binding === 'title'));
  if (existing) {
    const objectId = existing.objectId ?? existing.id;
    const windowRootId = confirmationLayout ? initial.components.find(component => component.id === objectId)?.parentId : undefined;
    return { objectId, textId: existing.id, ...(windowRootId ? { windowRootId } : {}) };
  }
  const instances = before.ui.instances ?? [], activeId = before.ui.activeInstanceId;
  const descendants = instances.filter(instance => instance.id !== activeId && (!activeId || inheritanceReaches(instances, instance.id, activeId, item => item.baseUiId)))
    .map(instance => context(before, pageKind, instance.id));
  const source = { kind: 'text', binding } as const;
  let objectId = '', textId = '', windowRootId: string | undefined;
  const routes: NewRoutes[] = [];
  let addedActions: ConfirmationActionRoute[] | undefined;
  const next = mutateProject(before, draft => {
    const page = templatePage(draft, pageId);
    if (!page) throw new Error('页面或界面方案已不存在，请重新选择。');
    if (binding === 'title' && !page.components.some(component => component.controller?.openSlots?.some(slot => slot.kind === 'text' && slot.binding === 'title'))) {
      const object = insertUiAuthoringObject(draft, pageId, 'text', { ...placement, name: bindingNames.title, propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'content', binding: 'title' } } } } });
      objectId = object.id;
      textId = page.local.find(component => component.objectId === object.id && component.kind === 'text')!.id;
      requireProjectFormat(draft, pageAndBindingFormat(draft));
      return;
    }
    const { owner, index } = controllerOwner(draft, page, source, descendants);
    const layout = confirmationLayout ? appendConfirmationLayout(draft, page, initial.view.components, descendants) : undefined;
    addedActions = layout?.actionRoutes;
    windowRootId = layout?.windowRootId;
    const object = layout ? page.local.find(component => component.id === layout.objectId)!
      : insertUiAuthoringObject(draft, pageId, 'text', { ...placement, name: bindingNames[binding], text: '' });
    const target = page.local.find(component => component.objectId === object.id && component.kind === 'text');
    if (!target) throw new Error('未找到新对象上的文字组件。');
    objectId = object.id; textId = target.id;
    if (layout) {
      if (owner && index !== undefined) {
        const controller = page.local.find(component => component.id === owner.id)!.controller!;
        controller.openSlots = controller.openSlots?.filter((_slot, slotIndex) => slotIndex !== index);
        if (!controller.openSlots?.length) delete controller.openSlots;
        routes.push({ ownerId: owner.id, offset: controller.routes.length, count: 0 });
      }
      requireProjectFormat(draft, pageAndBindingFormat(draft));
      return;
    }
    const controller = (owner && page.local.find(component => component.id === owner.id)) ?? insertUiAuthoringObject(draft, pageId, undefined,
      { name: `${uiPage(draft, pageId)?.name ?? '页面'}控制器`, x: 0, y: 0, width: 0, height: 0 });
    const openSlots = (controller.controller?.openSlots ?? []).filter((_slot, slotIndex) => slotIndex !== index);
    const offset = controller.controller?.routes.length ?? 0;
    const config: UiController = { ...controller.controller, version: 1, routes: [...(controller.controller?.routes ?? []), { ...source, targetId: target.id }],
      ...(openSlots.length ? { openSlots } : {}) };
    if (!openSlots.length) delete config.openSlots;
    if (config.routes.length + openSlots.length > uiControllerRouteLimit) throw new Error('当前页面控制器没有足够的槽位承接新增联动，请先释放槽位。');
    controller.controller = uiControllerSchema.parse(config);
    requireProjectFormat(draft, uiControllerProjectFormat);
    routes.push({ ownerId: controller.id, offset, count: 1 });
  });
  for (const original of [initial, ...descendants]) {
    assertNativeTextInsertion(original, context(next, pageKind, original.instanceId), source, routes, textId, addedActions);
  }
  project.ui = next.ui;
  project.schemaVersion = next.schemaVersion;
  return { objectId, textId, ...(windowRootId ? { windowRootId } : {}) };
}

export function materializeUiNativeText(project: Project, binding: Exclude<UiNativeTextBinding, 'confirmation'>, placement: TextPlacement) {
  return insertNativeText(project, binding, placement);
}

export function createUiConfirmationLayout(project: Project) {
  return insertNativeText(project, 'confirmation', { x: .3, y: .34, width: .4, height: .16, style: { align: 'center' } }, true);
}
