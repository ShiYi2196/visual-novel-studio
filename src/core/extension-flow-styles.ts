import type { InstalledExtension, ManagedExtensionResource } from './extension-state';
import { flowStyleUsages, renameFlowStyleReferences } from './flow-style';
import type { Project } from './model';
import { sameProjectValue } from './project-history';
import { collectReferences, flowStyleShape } from './project-references';
import { applyTextScript } from './text-script';

type ManagedStyle = Extract<ManagedExtensionResource, { kind: 'flowStyle' }>;

export function checkFlowStyleUses(project: Project, id: string): void {
  const parsed = project.scriptText && applyTextScript(project, project.scriptText.content);
  if (parsed?.issues.some(issue => issue.severity === 'error')) throw new Error('剧本中有尚未解决的文字指令，不能确定节点外观预设是否仍被使用。请修正指令或保留内容并解除关联。');
  const usages = [...flowStyleUsages(project, id), ...(parsed ? flowStyleUsages(parsed.project, id) : [])];
  if (usages.length) throw new Error(`节点外观预设仍被“${usages[0].name}”使用。请先更换引用，或保留内容并解除关联。`);
}

export function installFlowStyle(project: Project, resource: ManagedStyle, previous: ManagedStyle | undefined, impacts: string[]): void {
  const styles = project.ui.flowStyles ?? [], live = styles.find(style => style.id === resource.projectId);
  if (!live && styles.length >= 128) throw new Error('节点外观预设已达 128 个，请先移除未使用的预设后再添加扩展。');
  const original = resource.baseline.name, stem = previous?.name === resource.name ? previous.baseline.name : original;
  let name = stem.trim().slice(0, 120), number = 2;
  while (styles.some(style => style.id !== resource.projectId && style.name === name)) {
    const suffix = ` ${number++}`;
    name = `${stem.trim().slice(0, 120 - suffix.length)}${suffix}`;
  }
  resource.baseline.name = name;
  if (live && project.scriptText && live.name !== name) project.scriptText.content = renameFlowStyleReferences(project.scriptText.content, live.id, live.name, name);
  project.ui.flowStyles = live ? styles.map(style => style.id === live.id ? structuredClone(resource.baseline) : style) : [...styles, structuredClone(resource.baseline)];
  if (name !== original) impacts.push(`节点外观预设“${original}”在作品中使用名称“${name}”，保留作品已有的同名预设。`);
}

export function protectFlowStyleFiles(project: Project, previous: InstalledExtension | undefined, incoming: Set<string>, resource: Extract<ManagedExtensionResource, { kind: 'asset' }>, sameVersion: boolean): void {
  if (!previous) return;
  const original = project.assets.find(asset => asset.id === resource.projectId);
  const appearance = (asset: typeof resource.baseline) => ({ kind: asset.kind, path: asset.path, width: asset.width, height: asset.height, spine: asset.spine });
  if (!original || sameProjectValue(appearance(original), appearance(resource.baseline))) return;
  for (const record of project.extensions?.installed ?? []) for (const style of record.resources) {
    if (style.kind !== 'flowStyle') continue;
    const live = project.ui.flowStyles?.find(item => item.id === style.projectId);
    const kept = record.id !== previous.id || !incoming.has(style.id) && (sameVersion || !sameProjectValue(live, style.baseline));
    if (!kept || !live || !collectReferences(live, flowStyleShape).some(found => found.kind === 'asset' && found.role === 'use' && found.id === resource.projectId)) continue;
    throw new Error(`素材“${original.name}”仍被需保留的节点外观预设“${live.name}”使用。请同时选择替换该预设的本地修改，或让作者用新素材编号发布，不会悄悄更换预设里的图片或字体。`);
  }
}
