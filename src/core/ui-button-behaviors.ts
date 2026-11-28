import { blueprintInputValue } from './blueprint';
import { blueprintUiPropertyDefinition } from './blueprint-ui-property-batch';
import { effectiveUiComponents, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from './model';
import { projectGraphs } from './project-resources';
import { requireProjectFormat } from './project-format';
import { uiAncestors } from './ui-hierarchy';
import { uiGraphOnPage } from './ui-logic';
import { uiButtonBehaviorInstalled, uiButtonBehaviorNames, uiButtonPropertyBehavior, type UiButtonBehavior } from './ui-button-behavior-state';

export { uiButtonBehaviorInstalled, uiButtonBehaviorNames, type UiButtonBehavior };

function fixedTarget(graph: BlueprintGraph, node: BlueprintNode) {
  const link = graph.links.find(link => link.toNodeId === node.id && link.toPinId === 'componentId');
  if (!link) return blueprintInputValue(node, 'componentId');
  const source = graph.nodes.find(source => source.id === link.fromNodeId);
  if (source?.type === 'literal' && source.pins.some(pin => pin.id === link.fromPinId && pin.dataType === 'component')) return source.properties.value;
}

/** The editable object may be an override of an inherited button. Protect any
 * descendant scheme that would still inherit this change, not unrelated copies. */
function graphMayUseComponent(project: Project, graph: BlueprintGraph, component: UiComponent, pageId: string) {
  if (graph.uiPageId && graph.uiPageId !== pageId) return false;
  if (!graph.uiInstanceId || !pageId.startsWith('ui:') || uiGraphOnPage(project, graph, pageId)) return true;
  const layer = project.ui.activeInstanceId ?? 'base';
  const seen = new Set<string>();
  let id = graph.uiInstanceId;
  while (id !== layer && id !== 'base' && !seen.has(id)) {
    seen.add(id);
    const instance = project.ui.instances?.find(item => item.id === id);
    if (!instance || instance.components.some(item => item.id === component.id) || instance.hiddenComponentIds?.includes(component.id)) return false;
    id = instance.baseUiId ?? 'base';
  }
  return id === layer;
}

export function uiButtonBehaviorProblem(project: Project, component: UiComponent, behavior: UiButtonBehavior, install: boolean): string | undefined {
  if (component.kind !== 'button') return '此组件需要添加到按钮上。';
  const custom = component.page === 'custom' && project.ui.customPages.find(page => page.components.some(item => item.id === component.id));
  const pageId = custom ? custom.id : 'ui:' + component.page;
  const components = custom ? custom.components : effectiveUiComponents(project.ui);
  const locked = [component, ...uiAncestors(components, component.id)].find(item => item.editor?.locked);
  if (locked) return `请先解锁“${locked.name || locked.text || '控件'}”。`;
  if (install || behavior === 'shortcut') return;
  const property = Object.entries(component.propertyControls ?? {}).find(([key]) => uiButtonPropertyBehavior(key) === behavior);
  if (property) {
    const parameter = project.variables.find(item => item.id === property[1].parameterId);
    return `请先解除${uiButtonBehaviorNames[behavior]}与参数“${parameter?.name ?? property[1].parameterId}”的关联。`;
  }
  for (const graph of projectGraphs(project)) {
    if (!graphMayUseComponent(project, graph, component, pageId)) continue;
    for (const node of graph.nodes) {
      if (!['getUiProperty', 'getUiDefault', 'resetUiProperty', 'animateUiProperty', 'setUiProperty'].includes(node.type) || fixedTarget(graph, node) !== component.id) continue;
      const used = node.type === 'setUiProperty' ? blueprintUiPropertyDefinition(node).rows?.some(row => uiButtonPropertyBehavior(row.property) === behavior)
        : uiButtonPropertyBehavior(String(node.properties.property)) === behavior;
      if (used) return `请先调整蓝图“${graph.name}”中的“${node.name}”：该节点仍使用此按钮的${uiButtonBehaviorNames[behavior]}。`;
    }
  }
}

/** The inspector resolves the writable page or scheme before calling this on its undo draft. */
export function setUiButtonBehavior(project: Project, component: UiComponent, behavior: UiButtonBehavior, install: boolean): void {
  const problem = uiButtonBehaviorProblem(project, component, behavior, install);
  if (problem) throw new Error(problem);
  if (uiButtonBehaviorInstalled(component, behavior) === install) return;
  if (!install) {
    // Sound is a switch inside the click component. Muting it preserves both trigger choices.
    if (behavior === 'tooltip') delete component.tooltip;
    if (behavior === 'shortcut') delete component.shortcut;
  }
  const behaviors = { ...component.buttonBehaviors, [behavior]: install };
  if (behavior === 'tooltip') {
    if (install) behaviors.tooltipFromText = !!component.skin?.hideText;
    else delete behaviors.tooltipFromText;
  }
  component.buttonBehaviors = behaviors;
  requireProjectFormat(project, 2);
}
