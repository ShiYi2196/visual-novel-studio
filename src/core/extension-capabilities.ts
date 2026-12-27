import { behaviorScriptProblem } from './behavior-script';
import { callablePins } from './blueprint';
import { componentFieldForPin, componentInputDefault } from './component-v2-contract';
import { editorPageProblem, type EditorPage } from './editor-pages';
import type { InstalledExtension, ManagedExtensionResource } from './extension-state';
import { gamePresetEditorPageProblem, gamePresetProblem, type GamePreset } from './game-presets';
import type { BlueprintGraph, BlueprintPin, Project, UiPageParameter } from './model';
import { isTimelineResource } from './project-resources';
import { isUiBehaviorDefinition, uiBehaviorDefinitionProblem } from './ui-behavior-definition';
import { uiPageInterface } from './ui-page-interface';

export function extensionComponentFields(graph: BlueprintGraph) {
  return graph.exposedInputs.map(pin => {
    const field = componentFieldForPin(graph, pin);
    return { pin, field, defaultValue: componentInputDefault(graph, pin, field) };
  });
}

type Capability =
  | { kind: 'node'; graph: BlueprintGraph; nodeType: 'callFunction' | 'callMacro'; pins: BlueprintPin[] }
  | { kind: 'component'; graph: BlueprintGraph; fields: ReturnType<typeof extensionComponentFields> }
  | { kind: 'gamePreset'; preset: GamePreset; inputs: UiPageParameter[]; outputs: UiPageParameter[] }
  | { kind: 'editorPage'; page: EditorPage; templates: GamePreset[] };

export type ExtensionCapability = Capability & {
  source: InstalledExtension;
  resourceId: string;
  projectId: string;
  name: string;
  visible: boolean;
};

export function extensionResourceOwner(extensions: Project['extensions'], kind: ManagedExtensionResource['kind'], projectId: string) {
  return extensions?.installed.find(source => source.resources.some(resource => resource.kind === kind && resource.projectId === projectId));
}

export function extensionCapabilityKeywords(entry: ExtensionCapability) {
  const terms = [entry.name, entry.source.name, entry.source.id, entry.resourceId, entry.projectId];
  switch (entry.kind) {
    case 'node': return [...terms, entry.graph.callName ?? '', entry.graph.description ?? '', ...entry.pins.flatMap(pin => [pin.id, pin.name, pin.description ?? ''])];
    case 'component': return [...terms, entry.graph.description ?? '', ...entry.fields.flatMap(({ pin, field }) => [pin.id, pin.name, field?.group ?? '', field?.description ?? pin.description ?? ''])];
    case 'gamePreset': return [...terms, entry.preset.description ?? '', ...[...entry.inputs, ...entry.outputs].map(port => port.name)];
    case 'editorPage': return [...terms, entry.page.description ?? '', ...entry.templates.map(preset => preset.name)];
  }
}

function nodeRegistrationProblem(graph: BlueprintGraph) {
  if (graph.native || graph.kind === 'ui' || graph.uiPageId || graph.uiInstanceId || graph.actionModule
    || graph.visualComposition || graph.compositionContainer || isTimelineResource(graph)) return '此资源不是可独立调用的蓝图。';
  return behaviorScriptProblem(graph);
}

export function installedExtensionCapabilities(project: Project, hiddenSources: ReadonlySet<string> = new Set()) {
  const byProjectId = new Map<string, ExtensionCapability>();
  const byPackage = new Map<string, ExtensionCapability[]>();
  const problems = new Map<string, string>();
  const excluded = new Set<string>();
  const canAdd = (projectId: string) => !excluded.has(projectId);
  const canAddNode = (projectId: string) => canAdd(projectId) && (!byProjectId.has(projectId) || byProjectId.get(projectId)?.kind === 'node');
  const registry = { byProjectId, byPackage, problems, canAdd, canAddNode };
  if (!project.extensions?.installed.length) return registry;

  const graphs = new Map(project.blueprints.map(graph => [graph.id, graph]));
  const presets = new Map(project.gamePresets?.map(preset => [preset.id, preset]));
  const pages = new Map(project.editorPages?.map(page => [page.id, page]));
  for (const source of project.extensions.installed) {
    const visible = !hiddenSources.has(source.id);
    const entries: ExtensionCapability[] = [];
    byPackage.set(source.id, entries);
    const offers = new Map(source.manifest.provides.map(item => [item.id, item.kind]));
    const editorPages = source.resources.filter(resource => resource.kind === 'editorPage');
    const templateIds = new Set(editorPages.flatMap(resource => pages.get(resource.projectId)?.presetIds ?? []));
    const resources = source.resources.filter(resource => resource.kind !== 'editorPage');
    for (const resource of [...resources, ...editorPages]) {
      const { id: resourceId, projectId } = resource;
      if (resource.kind === 'gamePage') {
        if (!visible) excluded.add(projectId);
        for (const graph of resource.baseline.logic?.graphs ?? []) excluded.add(graph.id);
        continue;
      }
      if (resource.kind !== 'blueprint' && resource.kind !== 'gamePreset' && resource.kind !== 'editorPage') continue;
      if (resource.kind === 'blueprint' && isTimelineResource(resource.baseline)) continue;
      excluded.add(projectId);
      if (source.idMap[resourceId] !== projectId || resource.baseline.id !== projectId) {
        problems.set(projectId, '扩展资源的项目标识与安装记录不一致。');
        continue;
      }
      const offered = offers.get(resourceId);
      const register = (name: string, capability: Capability) => {
        const entry = { ...capability, source, resourceId, projectId, name, visible };
        if (visible) excluded.delete(projectId);
        byProjectId.set(projectId, entry);
        entries.push(entry);
      };
      if (resource.kind === 'blueprint') {
        const graph = graphs.get(projectId);
        if (offered !== 'blueprint' && offered !== 'component') continue;
        if (!graph) {
          problems.set(projectId, '作品中缺少对应的蓝图定义。');
        } else if (offered === 'component' || resource.baseline.componentDefinition || graph.componentDefinition) {
          if (graph.actionModule) continue;
          const problem = uiBehaviorDefinitionProblem(graph);
          if (problem || !isUiBehaviorDefinition(graph)) problems.set(projectId, problem ?? '此定义无法作为对象组件挂载。');
          else register(graph.name, { kind: 'component', graph, fields: extensionComponentFields(graph) });
        } else {
          const problem = nodeRegistrationProblem(graph);
          if (problem) problems.set(projectId, problem);
          else register(graph.name, { kind: 'node', graph, nodeType: graph.kind === 'macro' ? 'callMacro' : 'callFunction', pins: callablePins(graph) });
        }
      } else if (resource.kind === 'gamePreset') {
        if (offered !== 'gamePreset' && !templateIds.has(projectId)) continue;
        const preset = presets.get(projectId);
        const problem = preset && (gamePresetProblem(project, preset) ?? gamePresetEditorPageProblem(project, preset));
        if (!preset || problem) problems.set(projectId, problem ?? '作品中缺少对应的玩法预设。');
        else {
          const ports = uiPageInterface(project, preset.pageId);
          const inputs = (ports?.inputs ?? []).map(pin => preset.inputs && Object.hasOwn(preset.inputs, pin.id)
            ? { ...pin, defaultValue: preset.inputs[pin.id] } : pin);
          register(preset.name, { kind: 'gamePreset', preset, inputs, outputs: ports?.outputs ?? [] });
        }
      } else {
        const page = pages.get(projectId);
        const problem = page && editorPageProblem(project, page);
        if (!page || problem) problems.set(projectId, problem ?? '作品中缺少对应的编辑页。');
        else {
          const templates = page.presetIds.flatMap(id => {
            const entry = byProjectId.get(id);
            return entry?.kind === 'gamePreset' && entry.source === source ? [entry.preset] : [];
          });
          if (!templates.length) problems.set(projectId, '此编辑页没有可用的扩展起步模板。');
          else register(page.name, { kind: 'editorPage', page, templates });
        }
      }
    }
  }
  return registry;
}

export type ExtensionCapabilityRegistry = ReturnType<typeof installedExtensionCapabilities>;
