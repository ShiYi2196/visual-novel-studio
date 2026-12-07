import { useContext } from 'react';
import { FolderSearch } from 'lucide-react';
import type { BlueprintGraph, Project } from '../core/model';
import { graphResourceKey } from '../core/project-resources';
import { ContentNavigation } from './ContentNavigation';
import { UiDropdownMenu, type UiMenuItem } from './UiDropdownMenu';

export function useComponentDefinitionActions(project: Project) {
  const locate = useContext(ContentNavigation);
  return (graph?: BlueprintGraph, graphId?: string): UiMenuItem[] => {
    const reason = !graph ? graphId ? '组件定义已缺失，请重新连接。' : '此组件由引擎实现，没有独立脚本或蓝图资源。' : !locate ? '当前窗口不支持资源定位。' : undefined;
    return [{ key: 'locate-definition', label: graph?.script ? '定位组件脚本' : graph ? '定位组件蓝图' : '定位组件定义', navigation: true, icon: <FolderSearch size={13} aria-hidden="true" />,
      disabled: !!reason, disabledReason: reason, title: reason ?? `在资源管理器中选中「${graph!.name}」`,
      onSelect: () => { if (graph) locate?.(project.id, graphResourceKey(graph)); } }];
  };
}

export function ComponentDefinitionMenu({ project, graph, graphId, title, sourceActions }: { project: Project; graph?: BlueprintGraph; graphId?: string; title: string; sourceActions?: () => UiMenuItem[] }) {
  const actions = useComponentDefinitionActions(project);
  return <UiDropdownMenu label={`${title}组件操作`} items={actions(graph, graphId)} sourceActions={sourceActions} />;
}
