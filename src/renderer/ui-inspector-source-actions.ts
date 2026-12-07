import type { Project, UiComponent } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { uiScriptEventNames } from '../core/ui-script-behaviors';
import type { Commit } from './editor';
import type { UiMenuItem } from './UiInlineObjectCards';

const eventNames = { beforeClick: '点击前', onClick: '点击时', onShow: '显示时' } as const;

export function uiInspectorSourceActions(project: Project, peers: readonly UiComponent[], component: UiComponent, pageId: string, options: {
  disabled: boolean;
  commit: Commit;
  onOpenController: () => void;
  onOpenEvent?: (id: string) => void;
  onOpenScript?: (id: string) => void;
  onError: (message: string) => void;
}): UiMenuItem[] {
  const scripts = component.scriptBehaviors?.filter(instance => instance.definition && !instance.builtin) ?? [];
  if (!component.controller && !scripts.length && !Object.values(component.events ?? {}).some(Boolean)) return [];
  const items: UiMenuItem[] = [];
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  if (component.controller) {
    items.push({ key: 'edit-wiring', label: '编辑页面接线…', onSelect: options.onOpenController });
  }
  for (const event of ['beforeClick', 'onClick', 'onShow'] as const) {
    const id = component.events?.[event];
    if (!id) continue;
    const graph = graphs.get(id);
    items.push({ key: `event-${event}`, label: `打开${eventNames[event]}事件 · ${graph?.name ?? '事件图缺失'}`, disabled: !graph || !options.onOpenEvent,
      disabledReason: !graph ? `找不到事件图 ${id}` : undefined, onSelect: () => options.onOpenEvent?.(id) });
  }
  for (const script of scripts) {
    const graph = graphs.get(script.graphId);
    const label = graph?.name ?? '脚本缺失';
    items.push({ key: `script-${script.id}`, label: `打开${uiScriptEventNames[script.event]}脚本 · ${label}`, title: script.enabled === false ? '挂载已停用' : undefined,
      disabled: !graph || !options.onOpenScript, disabledReason: !graph ? `找不到脚本 ${script.graphId}` : undefined, onSelect: () => options.onOpenScript?.(script.graphId) });
  }
  return items;
}
