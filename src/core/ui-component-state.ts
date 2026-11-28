import type { UiComponent } from './model';

export const uiHierarchyDepthLimit = 32;

export interface UiComponentState {
  readonly active: boolean;
  readonly visible: boolean;
  readonly paintable: boolean;
}

export interface UiComponentStateOptions {
  active?: (component: UiComponent) => boolean | undefined;
  visible?: (component: UiComponent) => boolean | undefined;
  design?: boolean;
}

const states: readonly UiComponentState[] = [
  { active: false, visible: false, paintable: false }, { active: false, visible: true, paintable: false },
  { active: true, visible: false, paintable: false }, { active: true, visible: true, paintable: true },
].map(state => Object.freeze(state));

export const uiComponentStateParentId = (component: Pick<UiComponent, 'objectId' | 'parentId'>) => component.objectId ?? component.parentId;

export function createUiComponentStateIndex(components: readonly UiComponent[]) {
  const byId = new Map<string, UiComponent>(), duplicates = new Set<string>();
  for (const component of components) {
    if (byId.has(component.id)) duplicates.add(component.id);
    else byId.set(component.id, component);
  }
  const children = new Map<string, UiComponent[]>(), ordered: { component: UiComponent; parentId?: string; depth: number }[] = [];
  for (const component of byId.values()) {
    if (duplicates.has(component.id)) continue;
    const parentId = uiComponentStateParentId(component);
    if (!parentId) { ordered.push({ component, depth: 1 }); continue; }
    const parent = byId.get(parentId);
    if (!parent || duplicates.has(parentId) || parent.page !== component.page || parent.objectId || component.objectId && (!parent.objectRoot || parent.kind !== 'panel')) continue;
    const group = children.get(parentId);
    if (group) group.push(component); else children.set(parentId, [component]);
  }
  for (let index = 0; index < ordered.length; index++) {
    const { component, depth } = ordered[index];
    for (const child of children.get(component.id) ?? []) {
      const nextDepth = depth + Number(!child.objectId);
      if (nextDepth <= uiHierarchyDepthLimit) ordered.push({ component: child, parentId: component.id, depth: nextDepth });
    }
  }
  const resolve = (options: UiComponentStateOptions = {}): ReadonlyMap<string, UiComponentState> => {
    const result = new Map<string, UiComponentState>();
    for (const { component, parentId } of ordered) {
      const parent = parentId ? result.get(parentId)! : states[3];
      const active = parent.active && (options.active?.(component) ?? component.active ?? true);
      const visible = parent.visible && !(options.design && component.editor?.hidden) && (options.visible?.(component) ?? component.visible ?? true);
      result.set(component.id, states[Number(active) * 2 + Number(visible)]);
    }
    if (result.size !== byId.size) for (const id of byId.keys()) if (!result.has(id)) result.set(id, states[0]);
    return result;
  };
  return { resolve };
}

export function resolveUiComponentStates(components: readonly UiComponent[], options?: UiComponentStateOptions) {
  return createUiComponentStateIndex(components).resolve(options);
}
