import type { BlueprintGraph, Project } from '../core/model';
import { extensionCapabilityKeywords, extensionResourceOwner, type ExtensionCapabilityRegistry } from '../core/extension-capabilities';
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

export function uiComponentDefinitionOptions(extensions: Project['extensions'], definitions: readonly BlueprintGraph[], registry?: ExtensionCapabilityRegistry) {
  return definitions.filter(graph => !registry || registry.canAdd(graph.id)).map(graph => {
    const entry = registry?.byProjectId.get(graph.id);
    const owner = registry ? entry?.source : extensionResourceOwner(extensions, 'blueprint', graph.id);
    const implementation = graph.script ? '脚本实现' : '蓝图实现';
    return {
      id: graph.id, name: graph.name, description: graph.description?.trim() || '未填写组件说明。',
      group: owner ? 'extension' : 'local',
      detail: [implementation, owner?.name, entry?.kind === 'component' && `${entry.fields.length} 个字段`].filter(Boolean).join(' · '),
      keywords: ['自定义组件', graph.id, owner?.id, ...(entry ? extensionCapabilityKeywords(entry) : graph.exposedInputs.map(pin => pin.name))].join(' '),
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
