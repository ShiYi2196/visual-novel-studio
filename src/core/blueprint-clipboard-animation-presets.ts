import type { BlueprintFragment } from './blueprint-clipboard';
import type { BlueprintNode, Project } from './model';
import { sameProjectValue } from './project-history';
import { projectIdentities } from './project-references';
import { builtinUiAnimationPresets } from './ui-animation-presets';
import { isBuiltinUiAnimationPresetId, type UiAnimationPreset } from './ui-animation-preset-schema';

const customPresetId = (node: BlueprintNode) => {
  const id = node.properties.presetId;
  return node.type === 'playUiAnimationPreset' && typeof id === 'string' && id && !isBuiltinUiAnimationPresetId(id) ? id : undefined;
};

function usedPresetIds(nodes: readonly BlueprintNode[]) {
  return new Set(nodes.flatMap(node => { const id = customPresetId(node); return id ? [id] : []; }));
}

function sameCurve(first: UiAnimationPreset, second: UiAnimationPreset): boolean {
  return first.duration === second.duration && sameProjectValue(first.tracks, second.tracks);
}

export function blueprintFragmentCopyStem(id: string): string {
  if (id.length <= 48) return id;
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  return `${id.slice(0, 40)}_${hash.toString(36)}`;
}

export function blueprintAnimationPresetsMatchNodes(presets: readonly UiAnimationPreset[], nodes: readonly BlueprintNode[], dependencies: readonly string[] = []): boolean {
  const used = new Set([...usedPresetIds(nodes), ...dependencies]);
  return presets.length === used.size && presets.every(preset => used.delete(preset.id));
}

export function captureBlueprintAnimationPresets(project: Project, nodes: readonly BlueprintNode[], dependencies: readonly string[] = []): UiAnimationPreset[] {
  const byId = new Map(project.ui.animationPresets?.map(preset => [preset.id, preset]));
  return [...new Set([...usedPresetIds(nodes), ...dependencies])].map(id => {
    const preset = byId.get(id);
    if (!preset) throw new Error(`选中的节点引用了不存在的界面动画预设“${id}”。请先重新选择预设，再复制。`);
    return preset;
  });
}

export function reviewBlueprintAnimationPresets(project: Project, fragment: BlueprintFragment) {
  const additions: UiAnimationPreset[] = [], warnings: string[] = [], conflicts: string[] = [], placements: UiAnimationPreset[] = [];
  const aliases = new Map<string, string>();
  if (fragment.version !== 6 && fragment.version !== 7 || !fragment.animationPresets.length) return { fragment, additions, warnings, conflicts, placements, aliases };
  const catalog = project.ui.animationPresets ?? [], byId = new Map(catalog.map(preset => [preset.id, preset]));
  const identities = new Set([...projectIdentities(project).values()].flatMap(ids => [...ids]));
  for (const record of project.extensions?.installed ?? []) for (const id of Object.values(record.idMap)) identities.add(id);
  const sourceIds = new Set(fragment.animationPresets.map(preset => preset.id));
  const names = new Set([...builtinUiAnimationPresets, ...catalog].map(preset => preset.name));
  const placedIds = new Set<string>(), sameProject = project.id === fragment.source.projectId;
  for (const source of fragment.animationPresets) {
    const current = byId.get(source.id);
    if (current && (sameProject || sameCurve(current, source))) {
      placements.push(current); placedIds.add(current.id);
      if (sameProject && !sameCurve(current, source)) warnings.push(`界面动画预设「${source.name}」复制后已有修改，继续粘贴会使用本作品当前的「${current.name}」。`);
      continue;
    }
    let id = source.id, name = source.name;
    let reuse: UiAnimationPreset | undefined;
    if (identities.has(id)) {
      const stem = blueprintFragmentCopyStem(source.id);
      let index = 1;
      do {
        id = `${stem}_copy_${index++}`;
        const earlier = byId.get(id);
        if (!sourceIds.has(id) && !placedIds.has(id) && earlier && sameCurve(earlier, source)) { reuse = earlier; break; }
      } while (identities.has(id) || sourceIds.has(id));
    }
    aliases.set(source.id, id); placedIds.add(id);
    if (reuse) { placements.push(reuse); continue; }
    let number = 2;
    while (names.has(name)) {
      const suffix = ` ${number++}`;
      name = `${source.name.slice(0, 120 - suffix.length).trimEnd()}${suffix}`;
    }
    identities.add(id); names.add(name);
    const placed = { ...source, id, name };
    additions.push(placed); placements.push(placed);
    warnings.push(id === source.id && name === source.name ? `将同时导入界面动画预设「${name}」。`
      : `将界面动画预设「${source.name}」导入为独立副本「${name}」，不覆盖本作品已有内容。`);
  }
  if (catalog.length + additions.length > 256) conflicts.push('导入片段的界面动画预设会超过 256 项上限。请移除不再使用的预设，或分批复制节点。');
  const nodes = aliases.size ? fragment.nodes.map(node => {
    const source = customPresetId(node), id = source && aliases.get(source);
    return id && id !== source ? { ...node, properties: { ...node.properties, presetId: id } } : node;
  }) : fragment.nodes;
  return { fragment: { ...fragment, nodes, animationPresets: placements }, additions, warnings, conflicts, placements, aliases };
}
