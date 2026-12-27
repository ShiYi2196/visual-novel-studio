import type { UiButtonState, UiComponent } from './model';
import { uiHierarchyDepthLimit } from './ui-component-state';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { uiComponentRegion } from './ui-component-region';

export { uiHierarchyDepthLimit };

const independentInput = Symbol('independentInput');
type ProjectedInput = UiComponent & { [independentInput]?: true };

export function withUiIndependentInput(component: UiComponent): UiComponent {
  if (!component.objectId || component.kind !== 'button' || (component as ProjectedInput)[independentInput]) return component;
  const projected: ProjectedInput = { ...component, [independentInput]: true };
  return projected;
}

function uiInputPaintsIndependently(component: UiComponent) {
  return (component as ProjectedInput)[independentInput] || component.active === false || component.visible === false || component.visibleWhen || component.propertyControls?.visible || component.propertyControls?.active || uiControllerPageInputs(component)?.visible;
}

const drawingKinds: ReadonlySet<UiComponent['kind']> = new Set(['panel', 'text', 'image', 'progress', 'video', 'spine', 'chapterTitle', 'staffRoll']);

export function uiObjectComponentCount(owner: UiComponent, memberCount: number): number {
  return memberCount + Number(!!owner.controller) + (owner.scriptBehaviors?.length ?? 0);
}

export function uiObjectComponentHasInput(component: UiComponent): boolean {
  return !component.objectRoot && !drawingKinds.has(component.kind);
}

export function uiObjectParentId(component: UiComponent): string | undefined {
  return component.parentId ?? component.objectId;
}

function uiObjectMembers(components: readonly UiComponent[]) {
  const roots = new Map(components.filter(component => component.objectRoot && component.kind === 'panel' && !component.objectId).map(component => [component.id, component]));
  const inputs = new Map<string, UiComponent>();
  for (const component of components) {
    if (!component.objectId || inputs.has(component.objectId) || !uiObjectComponentHasInput(component)) continue;
    const owner = roots.get(component.objectId);
    if (owner?.page === component.page) inputs.set(owner.id, component);
  }
  return { roots, inputs };
}

export function uiObjectStateSources(components: readonly UiComponent[]): ReadonlyMap<string, UiComponent> {
  const { inputs } = uiObjectMembers(components), sources = new Map<string, UiComponent>();
  for (const component of components) {
    if (!component.parentId || !component.inheritState || inputs.has(component.id) || uiObjectComponentHasInput(component)) continue;
    if (component.objectId && component.parentId !== component.objectId) continue;
    const source = inputs.get(component.parentId);
    if (source?.kind === 'button' && source.page === component.page) sources.set(component.id, source);
  }
  return sources;
}

export function uiVisualStateResolver(components: ReadonlyMap<string, UiComponent>, sources: ReadonlyMap<string, UiComponent>,
  ownState: (component: UiComponent) => UiButtonState, sourceVisible: (component: UiComponent) => boolean, cache?: Map<string, UiButtonState>) {
  const resolve = (component: UiComponent, seen = new Set<string>(), depth = 0): UiButtonState => {
    const cached = cache?.get(component.id);
    if (cached) return cached;
    if (seen.has(component.id) || depth >= uiHierarchyDepthLimit) return 'idle';
    const parent = component.parentId ? components.get(component.parentId) : undefined;
    const inherited = parent && resolve(parent, seen.add(component.id), depth + Number(!component.objectId));
    const source = sources.get(component.id);
    const state = inherited === 'disabled' ? inherited : component.inheritState && inherited
      ? source && sourceVisible(source) ? ownState(source) : inherited : ownState(component);
    cache?.set(component.id, state);
    return state;
  };
  return resolve;
}

export function uiButtonForegroundMember(button: UiComponent, member?: UiComponent) {
  return button.kind === 'button' && !!button.objectId && member?.parentId === button.id
    && member.objectId === button.objectId && member.childLayer !== 'background';
}

export function projectUiObjectComponents(components: readonly UiComponent[], options: { independentInput?: (button: UiComponent) => boolean } = {}): UiComponent[] {
  if (options.independentInput) components = components.map(component => component.objectId && component.kind === 'button' && options.independentInput!(component) ? withUiIndependentInput(component) : component);
  const { roots, inputs } = uiObjectMembers(components);
  return components.map(component => {
    if (component.objectRoot) return { ...component, text: '', binding: undefined, skin: undefined,
      style: { opacity: component.style?.opacity, playerOpacity: component.style?.playerOpacity, background: '#00000000', borderWidth: 0 } };
    if (!component.objectId) return component;
    const owner = roots.get(component.objectId);
    if (!owner || owner.page !== component.page) return component;
    const input = inputs.get(owner.id);
    if (component.audioSource || component.dialogueIndicator) return { ...component, parentId: owner.id, x: 0, y: 0, width: 0, height: 0, layout: undefined,
      style: { background: '#00000000', borderWidth: 0 }, inheritState: false };
    const drawing = !uiObjectComponentHasInput(component);
    const region = uiComponentRegion(component);
    return { ...component, parentId: drawing && input?.kind === 'button' && !uiInputPaintsIndependently(input) && input.region?.mode !== 'custom' && component.region?.mode !== 'custom' ? input.id : owner.id,
      x: region.x, y: region.y, width: region.width, height: region.height, layout: undefined,
      inheritState: drawing, childLayer: component.childLayer ?? 'foreground' };
  });
}
