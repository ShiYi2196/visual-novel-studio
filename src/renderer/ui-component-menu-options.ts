import type { BlueprintGraph, Project } from '../core/model';
import { uiInspectorSearchMatches } from '../core/ui-inspector-session';

export const uiComponentMenuGroups = { builtin: '内置组件', local: '我的组件', extension: '扩展里的组件' } as const;
export type UiComponentMenuGroup = keyof typeof uiComponentMenuGroups;

export interface UiComponentMenuOption {
  id: string;
  name: string;
  description: string;
  group: UiComponentMenuGroup;
  detail?: string;
  keywords?: string;
  problem?: string;
}

export function uiComponentDefinitionOptions(extensions: Project['extensions'], definitions: readonly BlueprintGraph[]) {
  const sources = new Map<string, { id: string; name: string }[]>();
  for (const record of extensions?.installed ?? []) for (const resource of record.resources) {
    if (resource.kind !== 'blueprint') continue;
    const list = sources.get(resource.projectId);
    if (!list) sources.set(resource.projectId, [record]);
    else if (!list.some(source => source.id === record.id)) list.push(record);
  }
  return definitions.map(graph => {
    const owners = sources.get(graph.id), implementation = graph.script ? '脚本实现' : '蓝图实现';
    return {
      id: graph.id, name: graph.name, description: graph.description?.trim() || '未填写组件说明。',
      group: owners?.length ? 'extension' : 'local',
      detail: [implementation, ...(owners ?? []).map(source => source.name)].join(' · '),
      keywords: ['自定义组件', graph.id, ...(owners ?? []).map(source => source.id)].join(' '),
      implementation: graph.script ? 'script' : 'blueprint',
    } as const satisfies UiComponentMenuOption & { implementation: 'script' | 'blueprint' };
  });
}

export function filterUiComponentMenuOptions<Option extends UiComponentMenuOption>(options: readonly Option[], query: string) {
  const groups = (Object.keys(uiComponentMenuGroups) as UiComponentMenuGroup[]).map(id => ({ id, name: uiComponentMenuGroups[id], options: [] as Option[] }));
  for (const option of options) {
    const group = groups.find(item => item.id === option.group)!;
    if (!query.trim() || uiInspectorSearchMatches(query, [group.name, option.name, option.description, option.detail ?? '', option.keywords ?? '', option.problem ?? ''])) group.options.push(option);
  }
  return query.trim() ? groups.filter(group => group.options.length) : groups;
}
