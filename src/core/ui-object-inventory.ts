import type { BlueprintGraph, Project, UiComponent } from './model';
import type { UiScriptBehavior } from './behavior-script-schema';
import { gameRuntimeBuiltinNames, type GameRuntimeComponent } from './game-runtime-schema';
import { isGameRuntimeVolume } from './game-runtime-bindings';
import { isUiBehaviorDefinition } from './ui-behavior-definition';
import { uiBuiltinDescription } from './ui-builtin-components';
import { projectGraphs } from './project-resources';
import { uiControlKindName } from './ui-control-authoring';
import { uiControllerPageOutput } from './ui-controller-page-ports';
import { resolveUiControllerPage } from './ui-controller-routes';
import { hasUiBehaviorRoutes } from './ui-behavior-routes';
import { uiEventObjectDirectory, type UiEventObjectDirectory } from './ui-event-objects';
import { componentKindName, componentName, uiInstalledComponentType } from './ui-names';
import { uiPage } from './ui-pages';
export { uiInstalledComponentType } from './ui-names';

export type UiInventoryEntryKind = 'component' | 'controller' | 'customComponent' | 'runtimeComponent';

export interface UiInventoryEntry {
  id: string;
  hostId: string;
  kind: UiInventoryEntryKind;
  name: string;
  type: string;
  label: string;
  definitionId?: string;
}

export interface UiObjectInventory {
  objectId: string;
  name: string;
  entries: UiInventoryEntry[];
  summary: string;
  detail: string;
  searchText: string;
}

export function uiObjectControllerName(project: Project, pageId: string) {
  return `${uiPage(project, pageId)?.name ?? '页面'}控制器`;
}

export const uiBehaviorImplementation = (graph: BlueprintGraph) => graph.script ? '脚本实现' : '蓝图实现';

export function uiRuntimeComponentName(mount: GameRuntimeComponent, graph?: BlueprintGraph): string {
  return mount.builtin ? gameRuntimeBuiltinNames[mount.builtin.type] : mount.behavior?.name?.trim() || graph?.name || '缺失的常驻组件';
}

export function uiBehaviorInstanceDisplay(instance: UiScriptBehavior, resource?: BlueprintGraph) {
  const graph = resource && !resource.actionModule && isUiBehaviorDefinition(resource) ? resource : undefined;
  const resourceName = graph?.name ?? '缺失的组件定义';
  const name = instance.name?.trim() || resourceName;
  return { graph, resourceName, name, label: name === resourceName ? name : `${name}（${resourceName}）`, type: graph ? uiBehaviorImplementation(graph) : '缺失的组件定义' };
}

function isInput(component: UiComponent) { return component.kind === 'preference' || component.kind === 'preferenceChoice'; }

function inventoryType(project: Project, component: UiComponent, display: UiComponent): string {
  if (!isInput(component)) return uiInstalledComponentType(component);
  if (!isInput(display) || !display.parameterId && !display.preference && !uiControllerPageOutput(display)) {
    return component.kind === 'preferenceChoice' ? '待连接选项' : '待连接输入';
  }
  return uiControlKindName(project, display);
}

const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().trim();

export function uiInventorySearchTerms(query: string): string[] {
  return normalize(query).split(/\s+/).filter(Boolean);
}

export function uiInventoryMatches(inventory: UiObjectInventory, terms: readonly string[]): boolean {
  return terms.every(term => inventory.searchText.includes(term));
}

export function buildUiObjectInventory(project: Project, pageId: string, source: readonly UiComponent[] | UiEventObjectDirectory): ReadonlyMap<string, UiObjectInventory> {
  const { rows, components } = 'rows' in source ? source : uiEventObjectDirectory(source);
  const routedInputs = components.some(component => component.controller?.routes.some(route => route.kind === 'input' || route.kind === 'preference' || route.kind === 'pageOutput')) || hasUiBehaviorRoutes(project, components);
  const projectedInputs = routedInputs ? new Map(resolveUiControllerPage(project, components, pageId).components.map(item => [item.id, item])) : undefined;
  const controllerName = uiObjectControllerName(project, pageId);
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const runtimeMounts = new Map<string, GameRuntimeComponent[]>();
  if (project.gameRuntime?.pageId === pageId) {
    for (const object of project.gameRuntime.objects) if (object.uiObjectId) runtimeMounts.set(object.uiObjectId, object.components);
  }
  const inventory = new Map<string, UiObjectInventory>();
  for (const { object: owner, members } of rows.values()) {
    const entries: UiInventoryEntry[] = [], keywords: string[] = [];
    const addBehaviors = (component: UiComponent) => {
      if (component.controller) {
        entries.push({ kind: 'controller', id: component.id, hostId: component.id, name: controllerName, type: '页面控制器', label: controllerName });
      }
      for (const behavior of component.scriptBehaviors ?? []) {
        if (behavior.builtin) {
          const description = uiBuiltinDescription(behavior.builtin.type), name = description?.name ?? `未知内置组件：${behavior.builtin.type}`;
          entries.push({ kind: 'component', id: behavior.id, hostId: component.id, name, type: '内置组件', label: name });
          keywords.push(behavior.builtin.type, description?.description ?? '');
          continue;
        }
        const { resourceName, name, type, label } = uiBehaviorInstanceDisplay(behavior, graphs.get(behavior.graphId));
        entries.push({ kind: 'customComponent', id: behavior.id, hostId: component.id, name, type, label, definitionId: behavior.graphId });
        keywords.push(behavior.graphId, resourceName, '自定义组件 实例');
      }
    };
    for (const member of members) {
      const type = inventoryType(project, member, projectedInputs?.get(member.id) ?? member);
      const name = member.name?.trim() || type;
      entries.push({ kind: 'component', id: member.id, hostId: owner.id, name, type, label: type === name ? name : `${name}（${type}）` });
      keywords.push(componentKindName(member), member.kind, componentName(member));
      if (isInput(member)) {
        keywords.push('输入 变量输入 参数输入');
        if (type === '滑条') keywords.push('滑块');
        if (type === '待连接输入' || type === '待连接选项') keywords.push('未连接 尚未关联 待接线');
      }
      addBehaviors(member);
    }
    addBehaviors(owner);
    let volumeShown = false;
    if (!owner.parentId) for (const mount of runtimeMounts.get(owner.id) ?? []) {
      if (isGameRuntimeVolume(mount)) {
        keywords.push(mount.id, mount.builtin?.characterId ?? '', ...(mount.builtin?.entries ?? []).map(entry => entry.characterId));
        if (volumeShown) continue;
        volumeShown = true;
        entries.push({ kind: 'runtimeComponent', id: mount.id, hostId: owner.id, name: '角色音量管理', type: '内置组件', label: '角色音量管理' });
        continue;
      }
      const definitionId = mount.behavior?.graphId, graph = definitionId ? graphs.get(definitionId) : undefined;
      const name = uiRuntimeComponentName(mount, graph), type = mount.builtin ? '内置组件' : graph ? uiBehaviorImplementation(graph) : '缺失的组件定义';
      entries.push({ kind: 'runtimeComponent', id: mount.id, hostId: owner.id, name, type, label: name, definitionId });
      keywords.push('常驻组件', mount.builtin?.type ?? '', graph?.name ?? '');
    }
    const groups = new Map<string, { caption: string; type: string; count: number }>();
    const variants = new Map<string, number>();
    for (const { label: caption, type } of entries) {
      const key = JSON.stringify([type, caption]);
      const existing = groups.get(key);
      if (existing) existing.count++;
      else {
        groups.set(key, { caption, type, count: 1 });
        variants.set(caption, (variants.get(caption) ?? 0) + 1);
      }
    }
    const labels = Array.from(groups.values(), ({ caption, type, count }) => {
      const name = variants.get(caption)! > 1 ? `${caption}（${type}）` : caption;
      return count === 1 ? name : `${name} ×${count}`;
    });
    const name = componentName(owner);
    const summary = labels.join(' · ') || '未添加组件';
    const detail = [name, summary, ...entries.map(entry => [entry.label, entry.type, entry.id, entry.definitionId].filter(Boolean).join(' · '))].join('\n');
    const searchText = normalize([owner.id, '对象', detail, ...keywords].join(' '));
    inventory.set(owner.id, { objectId: owner.id, name, entries, summary, detail, searchText });
  }
  return inventory;
}
