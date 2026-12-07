import { blueprintPin } from '../../src/core/blueprint';
import { effectiveUiComponents, effectiveUiTheme, type BlueprintGraph, type Project, type UiComponent } from '../../src/core/model';
import { preferenceSliderSlot, replacesStandardPreferences } from '../../src/core/preferences';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { sameProjectValue } from '../../src/core/project-history';
import { stageViewport, stageViewportProblems } from '../../src/core/stage-viewport';
import { uiControlDefinition } from '../../src/core/ui-control-properties';
import { resolveUiControllerPage } from '../../src/core/ui-controller-routes';
import { uiControllerRouteSchema, uiControllerViews, type UiControllerRoute, type UiControllerSlotSource } from '../../src/core/ui-controller-schema';
import { confirmationSlot } from '../../src/core/ui-native-confirmation';
import { uiPageNames } from '../../src/core/ui-names';
import { bundledUiObjectId, type BundledUiObjectHooks } from './bundled-ui-objects';

export const bundledDialoguePresentationId = 'studio_dialogue_presentation';
export const bundledDialogueRoutes = {
  speaker: { kind: 'text', binding: 'speaker' },
  dialogue: { kind: 'text', binding: 'dialogue' },
  stage_display: { kind: 'stageDisplay' },
} as const satisfies Record<string, UiControllerSlotSource>;

function dialoguePresentation(): BlueprintGraph {
  return { id: bundledDialoguePresentationId, kind: 'function', name: '对白呈现',
    nodes: [], links: [], exposedInputs: [blueprintPin('speaker', '说话人文字', 'input', 'component'), blueprintPin('dialogue', '对白正文', 'input', 'component'), blueprintPin('stage_display', '演出显示', 'input', 'component')], exposedOutputs: [],
    componentDefinition: { version: 2, routes: { ...bundledDialogueRoutes },
      targets: { speaker: 'text', dialogue: 'text', stage_display: 'stageDisplay' } } };
}

type Change = { route: UiControllerRoute; next: UiComponent; pin?: keyof typeof bundledDialogueRoutes };
const nativeViews = new Set<UiComponent['kind']>(uiControllerViews);

function legacyChanges(component: UiComponent, customConfirmation: boolean, prefabMembers: ReadonlySet<string>): Change[] {
  if (!component.objectId || component.template || component.templatePart || component.editor?.hidden || prefabMembers.has(component.id)) return [];
  const targetId = component.id, changes: Change[] = [];
  const add = (route: UiControllerRoute, next: UiComponent, pin?: Change['pin']) => changes.push({ route, next, pin });
  if (component.kind === 'text' && component.binding && !component.propertyControls?.text
      && (component.binding !== 'confirmation' || customConfirmation || component.nativeSlot === confirmationSlot.confirmation)) {
    const pin = component.page === 'say' && (component.binding === 'speaker' || component.binding === 'dialogue') ? component.binding : undefined;
    const next = { ...component }; delete next.binding;
    add({ kind: 'text', targetId, binding: component.binding }, next, pin);
  }
  const { action } = component;
  if (component.kind === 'button' && action && (action !== 'confirmYes' && action !== 'confirmNo' || customConfirmation || component.nativeSlot === confirmationSlot[action])) {
    const route = uiControllerRouteSchema.safeParse({ kind: 'action', targetId, action, ...(action === 'blueprint' ? { blueprintId: component.blueprintId } : {}),
      ...(action === 'setPlayerPreference' ? { preference: component.preference, preferenceValue: component.preferenceValue, characterId: component.preferenceCharacterId } : {}) });
    if (route.success) {
      const next = { ...component }; delete next.action;
      if (action === 'blueprint') delete next.blueprintId;
      if (action === 'setPlayerPreference') { delete next.preference; delete next.preferenceValue; delete next.preferenceCharacterId; }
      add(route.data, next);
    }
  }
  if (nativeViews.has(component.kind) && component.kind !== 'messageBox') {
    add({ kind: 'view', targetId, view: component.kind as Extract<UiControllerRoute, { kind: 'view' }>['view'] }, { ...component, kind: 'panel' });
  }
  if (component.kind === 'preference' || component.kind === 'preferenceChoice') {
    if (component.preference && !component.parameterId && (component.nativeSlot === undefined || component.nativeSlot === preferenceSliderSlot(component.preference))) {
      const next = { ...component }; delete next.preference; delete next.preferenceCharacterId;
      add({ kind: 'preference', targetId, preference: component.preference, ...(component.preferenceCharacterId ? { characterId: component.preferenceCharacterId } : {}) }, next);
    } else if (component.parameterId && !component.preference && component.nativeSlot === undefined) {
      const next = { ...component }; delete next.parameterId;
      add({ kind: 'input', targetId, parameterId: component.parameterId }, next);
    }
  }
  return changes;
}

function sameBehavior(project: Project, before: UiComponent, after: UiComponent, route: UiControllerRoute, customConfirmation: boolean) {
  const next = { ...after };
  if (route.kind === 'preference' || route.kind === 'input') {
    if (!sameProjectValue(uiControlDefinition(project, before), uiControlDefinition(project, after))) return false;
    next.nativeSlot = before.nativeSlot;
  }
  if (customConfirmation && (route.kind === 'text' && route.binding === 'confirmation' || route.kind === 'action' && (route.action === 'confirmYes' || route.action === 'confirmNo'))) next.nativeSlot = before.nativeSlot;
  return sameProjectValue(before, next);
}

export const migrateBundledUiRoutes: NonNullable<BundledUiObjectHooks['afterObjects']> = (project, ids, original) => {
  const before = structuredClone(project);
  const occupied = new Set([...(project.ui.customPages ?? []).flatMap(page => page.components), ...project.ui.components,
    ...(project.ui.instances ?? []).flatMap(instance => instance.components)].map(component => component.id));
  const prefabMembers = new Set(project.ui.prefabInstances?.flatMap(instance => Object.values(instance.ids)));
  const identities = new Map<string, string>();
  const stableId = (pageId: string, role: 'controller' | 'dialogue' | 'behavior') => {
    const key = `${pageId}:${role}`;
    let id = identities.get(key);
    if (!id) { id = bundledUiObjectId(`studio_${pageId.replace(':', '_').toLowerCase()}`, role === 'behavior' ? 'interaction' : role === 'dialogue' ? 'text' : 'owner', occupied); occupied.add(id); identities.set(key, id); }
    return id;
  };
  let needsDialogue = false;
  const installDialogue = () => {
    if (needsDialogue) return;
    const definition = dialoguePresentation();
    const existing = project.blueprints.find(graph => graph.id === definition.id);
    if (existing && !sameProjectValue(existing, definition)) throw new Error('随附界面的对白呈现定义编号已被其他蓝图占用。');
    if (!existing) project.blueprints.push(definition);
    needsDialogue = true;
  };
  const configure = (source: UiComponent[], local: UiComponent[], pageId: string, scoped: Project, legacy?: Project) => {
    const page = source[0]?.page;
    if (!page || source.some(component => component.controller || component.scriptBehaviors?.some(behavior => behavior.definition))) return;
    const settings = effectiveUiTheme(scoped.ui).pages;
    const customConfirmation = page === 'messageBox' && settings?.messageBox?.layout === 'custom';
    const customPreferences = page === 'preferences' && settings?.preferences?.layout === 'custom';
    const candidates = source.flatMap(component => {
      const changes = legacyChanges(component, customConfirmation, prefabMembers);
      return changes.length === 1 ? changes : [];
    });
    const duplicateText = ({ route }: Change) => route.kind === 'text' && source.filter(component => component.binding === route.binding).length > 1;
    let accepted = candidates.filter(change => !duplicateText(change));
    const savedStage = page === 'say' && legacy ? effectiveUiTheme(legacy.ui).pages?.say?.stageViewport : undefined;
    const legacyObject = savedStage && savedStage.objectId;
    const objectId = legacyObject && (ids.get(legacyObject)?.owner ?? legacyObject);
    const stageRoute: UiControllerRoute[] = objectId && legacy && !stageViewportProblems(legacy).length && source.some(component => component.objectRoot && component.id === objectId)
      && sameProjectValue({ ...stageViewport(legacy), objectId }, stageViewport(scoped)) ? [{ kind: 'stage', targetId: objectId }] : [];
    const controllerId = stableId(pageId, 'controller'), dialogueId = stableId(pageId, 'dialogue');
    const makeOwner = (id: string, name: string): UiComponent => ({ id, page, kind: 'panel', objectRoot: true, text: '', name, x: 0, y: 0, width: 0, height: 0 });
    const byId = new Map(source.map(component => [component.id, component]));
    for (;;) {
      const replacements = new Map(accepted.map(change => [change.route.targetId, change.next]));
      const routes = [...accepted.filter(change => !change.pin).map(change => change.route), ...stageRoute];
      const inputs = Object.fromEntries(accepted.flatMap(change => change.pin ? [[change.pin, { source: 'component' as const, componentId: change.route.targetId }]] : []));
      const output = source.map(component => replacements.get(component.id) ?? component);
      const controller = routes.length ? { ...makeOwner(controllerId, `${uiPageNames[page]}控制器`), controller: { version: 1 as const, routes } } : undefined;
      const dialogue = Object.keys(inputs).length ? { ...makeOwner(dialogueId, '对白呈现'), scriptBehaviors: [{ id: stableId(pageId, 'behavior'), graphId: bundledDialoguePresentationId, event: 'show' as const, inputs, definition: true as const, version: 2 as const }] } : undefined;
      if (controller) output.push(controller);
      if (dialogue) output.push(dialogue);
      const blueprints = dialogue && !needsDialogue ? [...project.blueprints.filter(graph => graph.id !== bundledDialoguePresentationId), dialoguePresentation()] : project.blueprints;
      const projected = resolveUiControllerPage({ ...scoped, blueprints }, output, pageId);
      const projectedById = new Map(projected.components.map(component => [component.id, component]));
      const sameCustomSettings = customPreferences || replacesStandardPreferences(source) === replacesStandardPreferences(projected.components);
      const retained = accepted.filter(change => {
        const index = routes.indexOf(change.route);
        if (projected.problems.some(problem => change.pin ? problem.ownerId === dialogueId && problem.behavior?.pinId === change.pin
          : problem.ownerId === controllerId && (problem.routeIndex === undefined || problem.routeIndex === index))) return false;
        const target = projectedById.get(change.route.targetId);
        return target && (sameCustomSettings || change.route.kind !== 'preference') && sameBehavior(scoped, byId.get(target.id)!, target, change.route, customConfirmation);
      });
      if (retained.length !== accepted.length) { accepted = retained; continue; }
      if (stageRoute.length && projected.stageObjectId !== objectId) { stageRoute.length = 0; continue; }
      const localIds = new Set(local.map(component => component.id));
      for (const [index, component] of local.entries()) if (component.page === page && replacements.has(component.id)) local[index] = replacements.get(component.id)!;
      for (const [id, component] of replacements) if (!localIds.has(id)) local.push(component);
      if (controller) local.push(controller);
      if (dialogue) { installDialogue(); local.push(dialogue); }
      return;
    }
  };
  const configureScheme = (instanceId?: string) => {
    const scheme = project.ui.instances?.find(item => item.id === instanceId), scoped = { ...before, ui: { ...before.ui, activeInstanceId: instanceId } };
    const legacy = { ...original, ui: { ...original.ui, activeInstanceId: instanceId } };
    const local = scheme?.components ?? project.ui.components, source = effectiveUiComponents(scoped.ui);
    const pages = new Set(local.map(component => component.page));
    for (const page of pages) configure(source.filter(component => component.page === page), local, `ui:${page}`, scoped, legacy);
  };
  configureScheme();
  for (const scheme of project.ui.instances ?? []) configureScheme(scheme.id);
  for (const page of project.ui.customPages) configure([...page.components], page.components, page.id, project);
  requireProjectFormat(project, pageAndBindingFormat(project));
};
