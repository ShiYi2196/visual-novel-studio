import type { ExtensionSource } from './extension-package';
import type { Project } from './model';
import { planResourceShare, mergeResourceShare } from './resource-share';
import { officialBasePackageId, officialBasePackageVersion } from './official-base-contract';
import { graphResourceKey } from './project-resources';

export function officialBaseResources(source: ExtensionSource) {
  if (source.manifest.id !== officialBasePackageId || source.manifest.version !== officialBasePackageVersion) throw new Error('内置资源包身份或版本不匹配，请修复编辑器随包资源。');
  return source.manifest.provides.flatMap(item => {
    if (item.kind === 'component' || item.kind === 'blueprint') {
      const graph = source.project.blueprints.find(graph => graph.id === item.id);
      if (!graph || item.kind === 'component' && !graph.componentDefinition) throw new Error(`内置资源「${item.name}」缺少可编辑定义。`);
      return [{ key: graphResourceKey(graph), id: graph.id, name: item.name, kind: graph.componentDefinition ? '组件' : '蓝图', description: graph.description ?? '', implementation: graph.script ? '脚本实现' : '蓝图实现' }];
    }
    if (item.kind !== 'prefab') return [];
    const prefab = source.project.ui.prefabs?.find(prefab => prefab.id === item.id);
    if (!prefab?.components.length) throw new Error(`官方预制体「${item.name}」缺少对象结构。`);
    return [{ key: `prefab:${prefab.id}`, id: prefab.id, name: item.name, kind: '预制体', description: `${prefab.components.filter(component => component.objectRoot).length} 个对象 · ${prefab.components.filter(component => !component.objectRoot).length} 个组件`, implementation: '对象与组件结构' }];
  });
}

export function copyOfficialBaseResource(project: Project, source: ExtensionSource, key: string, destinationFolderId?: string) {
  if (!officialBaseResources(source).some(item => item.key === key)) throw new Error('所选内容不是此版本内置包公开的资源。');
  if (destinationFolderId && !project.contentBrowser?.folders.some(folder => folder.id === destinationFolderId)) throw new Error('目标文件夹已不存在，请重新选择。');
  const plan = planResourceShare(source.project, [key]);
  if (plan.problems.length || !plan.data) throw new Error(plan.problems.join('；') || '无法收集内置资源依赖。');
  if (plan.data.body.assets?.length || plan.missingAssets.length || plan.systemPages.length) throw new Error('此资源需要素材或系统页面替换，请从扩展管理器采用。');
  const { id, name, version, author, license } = source.manifest;
  plan.data.origins = [...plan.data.origins ?? [], { origin: { id, name, version, author, license }, keys: plan.data.entries.map(item => item.key) }];
  return mergeResourceShare(project, plan.data, { destinationFolderId });
}
