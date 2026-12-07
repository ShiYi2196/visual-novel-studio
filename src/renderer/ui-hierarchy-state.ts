import type { Project, UiComponent } from '../core/model';
import { indexUiAuthorRoutes } from '../core/ui-author-routes';
import { uiOffersDisplayState, type UiAuthorStateProperty } from '../core/ui-author-state';
import { resolveUiComponentStates } from '../core/ui-component-state';
import type { UiControllerPage } from '../core/ui-controller-routes';
import { componentName } from '../core/ui-names';
import { uiPageInterface } from '../core/ui-page-interface';
import { uiPropertyControlSourceName } from '../core/ui-property-control';

interface HierarchyField { own: boolean; source?: string; title: string }

export function uiHierarchyStateIndex(project: Project, pageId: string, components: UiComponent[], previews: readonly UiComponent[] = components, projection?: UiControllerPage) {
  const offersDisplay = uiOffersDisplayState(project, components);
  const previewById = new Map(previews.map(component => [component.id, component]));
  const effective = resolveUiComponentStates(previews);
  const routeSources = new Map<string, string>();
  for (const [id, links] of indexUiAuthorRoutes(project, components, pageId, projection)) {
    for (const { owner, behavior, route, target } of links) {
      if ((route.kind !== 'display' && route.kind !== 'pageInput') || route.property !== 'visible') continue;
      const source = route.kind === 'pageInput' ? uiPageInterface(project, route.pageId)?.inputs.find(input => input.id === route.parameterId)?.name : project.variables.find(variable => variable.id === route.parameterId)?.name;
      const paused = (behavior ? owner.scriptBehaviors?.find(instance => instance.id === behavior.behaviorId)?.enabled : owner.controller?.enabled) === false || effective.get(owner.id)?.active === false || effective.get(target.id)?.active === false;
      const label = `「${componentName(owner)}」的${behavior ? '自定义组件' : '页面控制器'} · ${source ?? route.parameterId}`;
      if (!paused) { routeSources.set(id, label); break; }
      if (!routeSources.has(id)) routeSources.set(id, `${label}（已暂停）`);
    }
  }
  const fields = { active: new Map<string, HierarchyField>(), visible: new Map<string, HierarchyField>() };
  return { effective, offersDisplay, field(component: UiComponent, property: UiAuthorStateProperty): HierarchyField {
    const cached = fields[property].get(component.id);
    if (cached) return cached;
    const control = component.propertyControls?.[property];
    const source = control ? `参数「${uiPropertyControlSourceName(project, control)}」` : property === 'visible' ? routeSources.get(component.id) : undefined;
    const own = (source ? previewById.get(component.id) ?? component : component)[property] !== false && (property !== 'active' || !project.gameRuntime?.objects.some(object => object.uiObjectId === component.id && object.enabled === false));
    const parent = component.parentId ? effective.get(component.parentId) : undefined;
    const impact = parent?.active === false ? '上级对象已停用' : property === 'visible' && parent?.visible === false ? '上级对象在游戏中隐藏' : undefined;
    const help = source ? `由${source}控制。${component.objectRoot ? '请在「更多设置 → 对象状态与关联」查看来源。' : '请在组件设置中查看来源。'}` : property === 'active' ? '切换整个对象是否工作，包括组件和子对象。' : '切换游戏中是否显示；隐藏不停止逻辑，画布眼睛仅影响编辑器。';
    const field = { own, source, title: [property === 'active' ? `对象${own ? '已启用' : '已停用'}` : `游戏中${own ? '显示' : '隐藏'}`, help, impact].filter(Boolean).join(' · ') };
    fields[property].set(component.id, field);
    return field;
  } };
}
