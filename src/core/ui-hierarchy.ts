import { cloneData } from "./project-mutation";
import type { UiButtonState, UiComponent } from './model';
import { extraPreferenceSlot, nativeSlotForCopy, showsSliderPercentage } from './preferences';
import { projectUiObjectComponents, uiHierarchyDepthLimit, uiObjectComponentHasInput, uiObjectParentId, uiObjectStateSources, uiVisualStateResolver } from './ui-object-projection';
import { resolveUiLayout, uiLayoutViewport, uiLayoutValues, uiLayoutProblem, uiLayoutPropertyFields, uiInverse, uiMultiply, uiTransformPoint, uiDecomposeLinear, type UiLayoutGeometry } from './ui-layout';
import { remapUiControllerTargets } from './ui-controller-schema';
import { resolveUiComponentStates, uiComponentStateParentId } from './ui-component-state';

export { uiHierarchyDepthLimit };

/** The editor list has its own order; moving a row never changes paint order. */
export function uiListOrder(components: readonly UiComponent[]): UiComponent[] {
  return components.map((component, index) => ({ component, index }))
    .sort((a, b) => (a.component.editor?.listOrder ?? -a.index) - (b.component.editor?.listOrder ?? -b.index) || b.index - a.index)
    .map(item => item.component);
}

export interface UiListChange { id: string; change: Partial<UiComponent> }

/** Insert beside a row, keeping its sibling group and the dragged subtree's world rectangle. */
export function reorderUiList(components: readonly UiComponent[], id: string, targetId: string, placement: 'before' | 'after', viewport = uiLayoutViewport): UiListChange[] {
  const source = components.find(c => c.id === id), target = components.find(c => c.id === targetId);
  if (!source || !target || source.page !== target.page || uiSubtreeIds(components, id).has(targetId)) throw new Error('请选择同页中不属于该子树的列表位置。');
  if (source.objectId || target.objectId) throw new Error('同一对象上的组件不能单独调整层级；请移动所属对象。');
  const page = components.filter(c => c.page === source.page);
  const original = uiListOrder(page).filter(c => !c.objectId && c.parentId === target.parentId);
  const next = original.filter(c => c.id !== id);
  const index = next.findIndex(c => c.id === targetId) + (placement === 'after' ? 1 : 0);
  next.splice(index, 0, source);
  if (source.parentId === target.parentId && original.every((c, i) => c.id === next[i]?.id)) return [];
  const parentChange = source.parentId === target.parentId ? {} : reparentUiComponent(components, id, target.parentId, viewport);
  const rank = (c: UiComponent) => c.editor?.listOrder ?? -page.findIndex(item => item.id === c.id);
  const before = index > 0 ? rank(next[index - 1]) : undefined;
  const after = index + 1 < next.length ? rank(next[index + 1]) : undefined;
  const order = before === undefined ? (after ?? 0) - 1 : after === undefined ? before + 1 : before / 2 + after / 2;
  // A normal move needs only one override, preserving inheritance for other rows.
  if (Number.isFinite(order) && (before === undefined || order > before) && (after === undefined || order < after)) {
    return [{ id, change: { ...parentChange, editor: { ...source.editor, listOrder: order } } }];
  }
  return next.flatMap((c, listOrder) => c.id === id || c.editor?.listOrder !== listOrder
    ? [{ id: c.id, change: { ...(c.id === id ? parentChange : {}), editor: { ...c.editor, listOrder } } }] : []);
}

export function uiHierarchyProblems(components: readonly UiComponent[]) {
  const byId = new Map(components.map(c => [c.id, c]));
  const problems: { id: string; message: string }[] = [];
  const inputs = new Map<string, UiComponent[]>();
  for (const c of components) {
    if (c.objectId) {
      const owner = byId.get(c.objectId);
      const message = !owner ? '组件所属的对象不存在。' : owner.page !== c.page ? '组件必须与所属对象在同一页面。'
        : !owner.objectRoot || owner.objectId || owner.kind !== 'panel' ? '组件只能安装到独立的空对象上。'
        : owner.id === c.id ? '组件不能属于自身，层级不能循环。' : '';
      if (message) { problems.push({ id: c.id, message }); continue; }
      if (uiObjectComponentHasInput(c)) {
        const group = inputs.get(c.objectId);
        if (group) group.push(c); else inputs.set(c.objectId, [c]);
      }
    }
    const seen = new Set([c.id]);
    let next = c;
    while (uiComponentStateParentId(next)) {
      const parent = byId.get(uiComponentStateParentId(next)!);
      const message = !parent ? '父对象不存在。' : parent.page !== c.page ? '父对象必须在同一页面。'
        : seen.has(parent.id) ? '子对象不能包含自己的父级，层级不能循环。'
        : parent.objectId ? '同一对象上的组件不能作为子对象的父级；请选择所属对象。'
        : seen.size - Number(!!c.objectId) >= uiHierarchyDepthLimit ? `子对象层级不能超过 ${uiHierarchyDepthLimit} 层。` : '';
      if (message) { problems.push({ id: c.id, message }); break; }
      seen.add(parent!.id); next = parent!;
    }
  }
  for (const group of inputs.values()) if (group.length > 1) for (const component of group) problems.push({ id: component.id, message: '同一对象只能安装一个接收输入的组件；需要独立交互时请创建子对象。' });
  return problems;
}

export function uiSubtreeIds(components: readonly UiComponent[], roots: string | readonly string[]): Set<string> {
  const result = new Set(typeof roots === 'string' ? [roots] : roots), children = new Map<string, string[]>();
  for (const component of components) {
    const parentId = uiObjectParentId(component);
    if (!parentId) continue;
    const siblings = children.get(parentId);
    if (siblings) siblings.push(component.id);
    else children.set(parentId, [component.id]);
  }
  const pending = [...result];
  while (pending.length) for (const child of children.get(pending.pop()!) ?? []) if (!result.has(child)) { result.add(child); pending.push(child); }
  return result;
}

export function uiAncestors(components: readonly UiComponent[], id: string): UiComponent[] {
  const byId = new Map(components.map(c => [c.id, c])), result: UiComponent[] = [], seen = new Set([id]);
  let c = byId.get(id);
  while (c && uiObjectParentId(c) && result.length < uiHierarchyDepthLimit) {
    c = byId.get(uiObjectParentId(c)!);
    if (!c || seen.has(c.id)) break;
    seen.add(c.id); result.push(c);
  }
  return result;
}

/** Paint each subtree as a unit. A background child is behind its parent's content. */
export function uiPaintOrder(components: readonly UiComponent[]): UiComponent[] {
  components = projectUiObjectComponents(components);
  const ordered = components.map((c, i) => ({ c, i })).sort((a, b) => (a.c.layer ?? a.i) - (b.c.layer ?? b.i) || a.i - b.i).map(({ c }) => c);
  const children = new Map<string | undefined, UiComponent[]>(), ids = new Set(ordered.map(c => c.id));
  for (const c of ordered) {
    const parent = c.parentId && ids.has(c.parentId) ? c.parentId : undefined;
    const group = children.get(parent);
    if (group) group.push(c); else children.set(parent, [c]);
  }
  const result: UiComponent[] = [], seen = new Set<string>();
  const pending = (children.get(undefined) ?? []).map(component => ({ component, paint: false })).reverse();
  while (pending.length) {
    const { component, paint } = pending.pop()!;
    if (paint) { result.push(component); continue; }
    if (seen.has(component.id)) continue;
    seen.add(component.id);
    const kids = children.get(component.id) ?? [];
    const enqueue = (background: boolean, member: boolean) => {
      for (let index = kids.length - 1; index >= 0; index--) {
        const child = kids[index];
        if ((child.childLayer === 'background') === background && !!child.objectId === member) pending.push({ component: child, paint: false });
      }
    };
    enqueue(false, false); enqueue(false, true);
    pending.push({ component, paint: true });
    enqueue(true, true); enqueue(true, false);
  }
  return result;
}

export interface UiHierarchyRow { component: UiComponent; state: UiButtonState; visible: boolean; geometry?: UiLayoutGeometry }

/** World rectangles are derived; authored coordinates and animation values stay local. */
export function resolveUiHierarchy(components: readonly UiComponent[], options: {
  state?: (component: UiComponent) => UiButtonState;
  visible?: (component: UiComponent) => boolean;
  design?: boolean;
  playerOpacity?: number;
  viewport?: { width: number; height: number };
} = {}): UiHierarchyRow[] {
  const states = resolveUiComponentStates(components, { design: options.design, visible: component => component.visible !== false && (options.visible?.(component) ?? true) });
  const paintable = (component: UiComponent) => states.get(component.id)?.paintable === true;
  components = projectUiObjectComponents(components, { independentInput: component => !paintable(component) });
  const byId = new Map(components.map(c => [c.id, c])), cache = new Map<string, UiHierarchyRow>();
  const viewport = options.viewport ?? uiLayoutViewport;
  const geometries = resolveUiLayout(components, viewport, paintable);
  const stateFor = uiVisualStateResolver(byId, uiObjectStateSources(components), component => options.state?.(component) ?? (component.disabled ? 'disabled' : 'idle'), paintable, new Map());
  const resolve = (c: UiComponent, seen = new Set<string>()): UiHierarchyRow => {
    const cached = cache.get(c.id); if (cached) return cached;
    const parent = c.parentId ? byId.get(c.parentId) : undefined;
    const cycle = seen.has(c.id) || [...seen].filter(id => !byId.get(id)?.objectId).length >= uiHierarchyDepthLimit;
    const p = parent && !cycle ? resolve(parent, new Set(seen).add(c.id)) : undefined;
    const rect = p?.component;
    const state = stateFor(c);
    const visible = !cycle && paintable(c);
    const style = { ...c.style, opacity: (c.style?.opacity ?? 1) * (c.style?.playerOpacity ? options.playerOpacity ?? 1 : 1) * (rect?.style?.opacity ?? 1), playerOpacity: false };
    const geometry = geometries.get(c.id);
    const component: UiComponent = { ...c, style, x: geometry ? geometry.matrix[4] / viewport.width : c.x, y: geometry ? geometry.matrix[5] / viewport.height : c.y, width: geometry ? geometry.width / viewport.width : c.width, height: geometry ? geometry.height / viewport.height : c.height,
      editor: { ...c.editor, locked: c.editor?.locked || rect?.editor?.locked },
    };
    const row = { component, state, visible, geometry }; cache.set(c.id, row); return row;
  };
  return uiPaintOrder(components).map(c => resolve(c));
}

/** A part keeps its materialized appearance when leaving its owner. Its own descendants are unaffected. */
export function detachedUiPartFields(component: UiComponent): Pick<UiComponent, 'templatePart' | 'templateFontSize' | 'nativeSlot' | 'slider'> {
  if (!component.templatePart) return {};
  return { templatePart: undefined, templateFontSize: undefined,
    ...(component.templatePart === 'slider' && component.kind === 'preference'
      ? { nativeSlot: component.nativeSlot || extraPreferenceSlot, slider: { ...component.slider, showPercentage: showsSliderPercentage(component) } } : {}) };
}

/** Preserve the complete affine frame; reject unrepresentable shear instead of moving a subtree. */
export function reparentUiComponent(components: readonly UiComponent[], id: string, parentId?: string, viewport = uiLayoutViewport): Pick<UiComponent, 'parentId' | 'x' | 'y' | 'width' | 'height' | 'childLayer' | 'inheritState' | 'layout' | 'templatePart' | 'templateFontSize' | 'nativeSlot' | 'slider'> {
  const c = components.find(c => c.id === id), parent = components.find(c => c.id === parentId);
  if (!c || parentId && (!parent || parent.page !== c.page || uiSubtreeIds(components, id).has(parentId))) throw new Error('请选择同页中不属于该子树的父对象。');
  if (c.objectId || parent?.objectId) throw new Error('同一对象上的组件不能单独调整父级；请选择所属对象，或创建子对象。');
  const geometrySources = ['x', 'y', 'width', 'height', 'visible', ...Object.keys(uiLayoutPropertyFields)];
  // A sibling's size/visibility can change an automatic-layout slot or a
  // scroll clamp. Include the two affected trees, not only their ancestors.
  const roots = [uiAncestors(components, id).at(-1)?.id ?? id, ...(parent ? [uiAncestors(components, parent.id).at(-1)?.id ?? parent.id] : [])];
  const affected = new Set(roots.flatMap(root => [...uiSubtreeIds(components, root)]));
  if (c.parentId !== parentId && components.some(item => affected.has(item.id) && geometrySources.some(property => Object.hasOwn(item.propertyControls ?? {}, property)))) {
    throw new Error('控件或相关容器的位置、布局已关联参数；请先将相关属性改回默认设置，再调整父对象。');
  }
  if ([c, ...uiAncestors(components, id), ...(parent ? [parent, ...uiAncestors(components, parent.id)] : [])].some(c => uiLayoutProblem(c))) throw new Error('先明确恢复不受支持的布局版本，再调整父级。');
  const world = resolveUiLayout(components, viewport).get(id);
  const tentative = components.map(item => item.id === id ? { ...item, parentId } : item);
  if (uiHierarchyProblems(tentative).length) throw new Error('父对象层级无效或过深。');
  const target = resolveUiLayout(tentative, viewport).get(id), inverse = target && uiInverse(target.basisMatrix);
  if (!world || !target || !inverse || !target.basis.width || !target.basis.height) throw new Error('父对象的内容区和缩放必须非零。');
  const local = uiMultiply(inverse, world.matrix), transform = uiDecomposeLinear(local), layout = uiLayoutValues(c);
  if (!transform) throw new Error('此父级会产生无法用旋转/缩放表达的斜切，或超出缩放范围；请先统一父级缩放后再移动。');
  const position = uiTransformPoint(local, { x: layout.pivotX * world.width, y: layout.pivotY * world.height });
  const changed = Math.abs(transform.rotation-layout.rotation)>1e-8 || Math.abs(transform.scaleX-layout.scaleX)>1e-8 || Math.abs(transform.scaleY-layout.scaleY)>1e-8;
  const result = { parentId, x: (position.x-target.slot.x)/target.basis.width-layout.anchorX, y: (position.y-target.slot.y)/target.basis.height-layout.anchorY,
    width: world.width/target.basis.width, height: world.height/target.basis.height,
    ...(c.parentId !== parentId ? detachedUiPartFields(c) : {}),
    ...(changed ? { layout: { ...c.layout, version: 1, ...transform } } : {}),
    ...(parentId ? { childLayer: c.childLayer ?? 'foreground' as const, inheritState: c.inheritState ?? c.kind !== 'button' } : {}),
  };
  const placed = resolveUiLayout(components.map(item => item.id === id ? { ...item, ...result } : item), viewport).get(id);
  if (!placed || world.matrix.some((value, i) => Math.abs(value-placed.matrix[i]) > 1e-7*Math.max(1,Math.abs(value))) || Math.abs(world.width-placed.width)>1e-7 || Math.abs(world.height-placed.height)>1e-7) throw new Error('目标容器的滚动边界随子项变化，无法同时保留位置；请先将容器滚动回原点，再调整父级。');
  return result;
}

export function duplicateUiSubtree(components: readonly UiComponent[], id: string, newId: () => string): UiComponent[] {
  if (components.find(component => component.id === id)?.objectId) throw new Error('请复制组件所属的整个对象。');
  const subtree = uiSubtreeIds(components, id), ids = new Map([...subtree].map(id => [id, newId()]));
  return components.filter(c => subtree.has(c.id)).map(c => {
    const copy = cloneData(c);
    if (c.id === id) Object.assign(copy, detachedUiPartFields(copy));
    return { ...copy, id: ids.get(c.id)!, nativeSlot: nativeSlotForCopy(copy),
      name: ((c.name || c.text || c.kind) + ' 副本').slice(0, 120), parentId: c.parentId ? ids.get(c.parentId) ?? c.parentId : undefined,
      ...(c.objectId ? { objectId: ids.get(c.objectId) ?? c.objectId } : {}),
      ...(c.controller ? { controller: remapUiControllerTargets(c, ids) } : {}),
      x: c.x + (c.id === id ? .02 : 0), y: c.y + (c.id === id ? .02 : 0) };
  });
}
