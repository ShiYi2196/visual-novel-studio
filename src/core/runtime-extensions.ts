import { makeId, type BlueprintGraph, type BlueprintPin, type Project } from './model';
import { blueprintUsages } from './blueprint-usages';
import { availableBlueprintName } from './blueprint-names';
import { projectGraphs } from './project-resources';
import { projectReferences } from './project-references';
import { requireProjectFormat } from './project-format';
import { canonicalRuntimeManifest, runtimeExtensionManifestSchema, runtimeExtensionPrefix, type RuntimeExtensionEntry, type RuntimeExtensionManifest } from './runtime-extension-schema';

export * from './runtime-extension-schema';

const pins = (entry: RuntimeExtensionEntry, direction: 'input' | 'output'): BlueprintPin[] => entry[direction === 'input' ? 'inputs' : 'outputs'].map(pin => ({ id: pin.id, name: pin.name, direction, dataType: pin.type, required: false, defaultValue: pin.defaultValue }));
const samePins = (actual: BlueprintPin[], expected: BlueprintPin[]) => actual.length === expected.length && actual.every((pin, index) => pin.id === expected[index].id && pin.name === expected[index].name && pin.direction === expected[index].direction && pin.dataType === expected[index].dataType && pin.required !== true && pin.defaultValue === expected[index].defaultValue);
const compatiblePins = (actual: BlueprintPin[], expected: BlueprintPin[]) => actual.length === expected.length && actual.every((pin, index) => pin.id === expected[index].id && pin.direction === expected[index].direction && pin.dataType === expected[index].dataType);
function usageLabel(project: Project, graph: BlueprintGraph): string | undefined {
  const named = blueprintUsages(project, graph.id)[0]?.label;
  if (named) return named;
  const stored = projectReferences(project).find(reference => reference.kind === 'graph' && reference.role === 'use' && reference.id === graph.id);
  if (stored) return '保存的页面、预制体或扩展记录（' + stored.path.join('.') + '）';
}
export function nativeBlueprintEntry(project: Pick<Project, 'runtimeExtensions'>, graph: BlueprintGraph): RuntimeExtensionEntry | undefined {
  return project.runtimeExtensions?.find(manifest => manifest.id === graph.native?.packageId)?.entries.find(entry => entry.id === graph.native?.entryId);
}
export function nativeBlueprintProblem(project: Pick<Project, 'runtimeExtensions'>, graph: BlueprintGraph): string | undefined {
  if (!graph.native) return;
  const entry = nativeBlueprintEntry(project, graph);
  if (!entry) return '高级代码入口未安装或已被移除，请重新添加对应扩展。';
  if (graph.kind !== 'function' || graph.script || graph.timeline || graph.uiPageId || graph.nodes.length || graph.links.length || graph.localVariables?.length) return '高级代码入口使用固定函数接口，不能同时包含节点、页面事件、局部状态、时间轴或受限脚本实现。';
  if (!samePins(graph.exposedInputs, pins(entry, 'input')) || !samePins(graph.exposedOutputs, pins(entry, 'output'))) return '高级代码入口的参数与已安装清单不一致，请更新入口。';
}
export function installRuntimeExtension(project: Project, rawManifest: RuntimeExtensionManifest): void {
  const manifest = runtimeExtensionManifestSchema.parse(rawManifest);
  const existing = project.runtimeExtensions?.find(item => item.id === manifest.id);
  if (existing?.version === manifest.version && canonicalRuntimeManifest(existing) !== canonicalRuntimeManifest(manifest)) throw new Error('同一高级代码版本已有不同内容，请作者提高版本号后再添加。');
  const owned = projectGraphs(project).filter(graph => graph.native?.packageId === manifest.id);
  for (const graph of owned) {
    const entry = manifest.entries.find(item => item.id === graph.native?.entryId), usage = usageLabel(project, graph);
    if (usage && (!entry || !compatiblePins(graph.exposedInputs, pins(entry, 'input')) || !compatiblePins(graph.exposedOutputs, pins(entry, 'output')))) throw new Error(`入口“${graph.name}”仍被 ${usage} 使用，新版删除或更改了参数；请先处理调用后再更新。`);
  }
  const otherGraphs = project.blueprints.filter(graph => graph.native?.packageId !== manifest.id), candidate: BlueprintGraph[] = [];
  for (const entry of manifest.entries) {
    const previous = owned.find(graph => graph.native?.entryId === entry.id);
    const base = `${manifest.name} · ${entry.name}`.replace(/[\r\n:：，,;；=【】@/／#]/g, ' ').trim().slice(0, 112);
    const name = previous?.name ?? availableBlueprintName({ ...project, blueprints: [...otherGraphs, ...candidate] }, base);
    candidate.push({ id: previous?.id ?? makeId('native'), name, ...(previous?.callName ? { callName: previous.callName } : {}), kind: 'function', native: { packageId: manifest.id, entryId: entry.id }, nodes: [], links: [], exposedInputs: pins(entry, 'input'), exposedOutputs: pins(entry, 'output'), description: 'Windows 高级代码入口，仅真实试玩与 Windows 导出可运行。' });
  }
  if (project.blueprints.filter(graph => graph.native?.packageId !== manifest.id).length + candidate.length > 256) throw new Error('添加后蓝图数量超过上限。');
  if (!existing && (project.runtimeExtensions?.length ?? 0) >= 128) throw new Error('高级代码扩展数量已达上限。');
  if (project.runtimeExtensions?.some(item => item.id !== manifest.id && runtimeExtensionPrefix(item.id) === runtimeExtensionPrefix(manifest.id))) throw new Error('高级代码包标识转换后使用相同的 Label 前缀，请作者更换独立的包标识。');
  const otherLabels = new Set(project.runtimeExtensions?.filter(item => item.id !== manifest.id).flatMap(item => item.entries.map(entry => entry.label)));
  if (manifest.entries.some(entry => otherLabels.has(entry.label))) throw new Error('高级代码入口与已安装包的 Label 重复，请作者使用独立的包标识与前缀。');
  project.runtimeExtensions = [...(project.runtimeExtensions ?? []).filter(item => item.id !== manifest.id), structuredClone(manifest)];
  project.blueprints = [...project.blueprints.filter(graph => graph.native?.packageId !== manifest.id), ...candidate];
  requireProjectFormat(project, 12);
}
export function removeRuntimeExtension(project: Project, packageId: string): void {
  const graphs = projectGraphs(project).filter(graph => graph.native?.packageId === packageId);
  for (const graph of graphs) {
    const usage = usageLabel(project, graph);
    if (usage) throw new Error(`入口“${graph.name}”仍被 ${usage} 使用，请先移除调用。`);
  }
  project.blueprints = project.blueprints.filter(graph => graph.native?.packageId !== packageId);
  project.timelinePresets = project.timelinePresets?.filter(graph => graph.native?.packageId !== packageId);
  project.runtimeExtensions = project.runtimeExtensions?.filter(item => item.id !== packageId);
}
