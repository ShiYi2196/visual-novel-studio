import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionFixtureDirectory } from '../../scripts/lib/retired-extension-fixtures';
import { assetFiles, createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from '../../src/core/model';
import { parseExtensionManifest, planExtension, type ExtensionManifest, type ExtensionSource } from '../../src/core/extensions';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures, type BlueprintNodeType } from '../../src/core/blueprint';
import { createBlueprintVariable } from '../../src/core/blueprint-state';
import { addGameDataParameter } from '../../src/core/game-data';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { addProjectGraphs } from '../../src/core/project-resources';
import { addUiAnimationTrack, createUiAnimationClip } from '../../src/core/ui-animation-clips';
import { createUiEventGraph, createUiParameterBinding, ensureUiClickEvent } from '../../src/core/ui-logic';
import { parseProject } from '../../src/desktop/project-store';

export const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export const loadProjectFile = (file: string | URL): Project => parseProject(JSON.parse(readFileSync(file, 'utf8'))).project;
const root = fileURLToPath(new URL('../..', import.meta.url));
export function bundledSource(id: string): ExtensionSource {
  const folder = extensionFixtureDirectory(root, id);
  return {
    manifest: parseExtensionManifest(JSON.parse(readFileSync(path.join(folder, 'extension.vns.json'), 'utf8'))),
    project: loadProjectFile(path.join(folder, 'project.vns.json')),
  };
}

type Provides = ExtensionManifest['provides'];
export interface PackageOptions { dependencies?: ExtensionManifest['dependencies']; bindings?: ExtensionManifest['bindings']; name?: string; author?: string; license?: string }
/** A package as it sits in a folder: a project, and a manifest naming what the project offers. */
export function packageSource(id: string, version: string, project: Project, provides: Provides, options: PackageOptions = {}): ExtensionSource {
  // A manifest cannot vouch for a script, so a package holding one is refused when its content is read.
  const files = [...new Set(project.assets.filter(asset => asset.kind !== 'script').flatMap(assetFiles))].map(file => ({ path: file, sha256: sha256(`${id}/${file}`) }));
  const manifest = parseExtensionManifest({ format: 'vns-extension', formatVersion: 2, id, name: options.name ?? id, version, author: options.author ?? '测试', license: options.license ?? '允许使用', description: '',
    dependencies: options.dependencies ?? [], bindings: options.bindings ?? [], provides, project: sha256(JSON.stringify(project)), files });
  return { manifest, project: projectSchema.parse(project) };
}

export const control = (id: string, page: UiComponent['page'], kind: UiComponent['kind'], extra: Partial<UiComponent> = {}): UiComponent =>
  ({ id, page, kind, text: '', x: 0.1, y: 0.1, width: 0.5, height: 0.2, ...extra });

export function objectControls(...controls: UiComponent[]): UiComponent[] {
  return controls.flatMap((item): UiComponent[] => {
    if (item.objectRoot || item.objectId) return [item];
    if (item.kind === 'panel') return [{ ...item, objectRoot: true }];
    const { parentId, layout, repeat, ...member } = item;
    const owner = control(`owner_${item.id}`, item.page, 'panel', {
      objectRoot: true, x: item.x, y: item.y, width: item.width, height: item.height,
      ...(parentId && { parentId }), ...(layout && { layout }), ...(repeat && { repeat }),
    });
    return [owner, { ...member, objectId: owner.id, x: 0, y: 0, width: 1, height: 1 }];
  });
}

/** A project whose dialogue page is a custom layout holding `controls`. */
export function pageProject(controls: UiComponent[], setup: (project: Project) => void = () => undefined): Project {
  const project = createProject('扩展工程');
  project.ui.components = controls;
  project.ui.pages = Object.fromEntries([...new Set(controls.map(item => item.page))].map(page => [page, { layout: 'custom' as const }]));
  setup(project);
  return project;
}

export function objectPageProject(controls: UiComponent[], setup?: (project: Project) => void): Project {
  const project = pageProject(objectControls(...controls), setup);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}

export function nativeImagePage(backgroundId: string): Project {
  const project = createProject('原生对话页');
  project.ui.pages = { say: { layout: 'native', backgroundId } };
  project.ui.pageInterfaces = { 'ui:say': { version: 1, inputs: [
    { id: 'caption', name: '提示', direction: 'input', dataType: 'string', required: false, defaultValue: '' },
  ], outputs: [] } };
  return project;
}

export const sayControls = (text = '正文'): UiComponent[] => [
  control('note', 'say', 'text', { name: '扩展正文', text }),
  control('body', 'say', 'text', { name: '当前对白', binding: 'dialogue', y: 0.7 }),
];
export const sayPage = (id = 'say_page', name = '测试对话页', scheme?: string): Provides[number] => ({ kind: 'page', id, name, slot: 'say', ...(scheme ? { scheme } : {}) });

export interface GraphNode { id: string; type: BlueprintNodeType; properties?: Record<string, string | number | boolean> }
/** A callable blueprint whose nodes run in the order given. Links are `[from, pin, to, pin]`. */
export function graphOf(project: Project, id: string, name: string, nodes: GraphNode[], links: [string, string, string, string][] = [], contract: Partial<Pick<BlueprintGraph, 'exposedInputs' | 'exposedOutputs' | 'localVariables' | 'kind'>> = {}): BlueprintGraph {
  const graph: BlueprintGraph = { id, name, kind: contract.kind ?? 'function', nodes: [], links: [], exposedInputs: contract.exposedInputs ?? [], exposedOutputs: contract.exposedOutputs ?? [],
    ...(contract.localVariables ? { localVariables: contract.localVariables } : {}) };
  for (const [index, item] of nodes.entries()) {
    const node = blueprintNodeDefaults(item.type, index);
    node.id = item.id;
    Object.assign(node.properties, item.properties);
    graph.nodes.push(node);
  }
  links.forEach(([fromNodeId, fromPinId, toNodeId, toPinId], index) => graph.links.push({ id: `${id}_wire_${index + 1}`, fromNodeId, fromPinId, toNodeId, toPinId }));
  addProjectGraphs(project, graph);
  for (const node of graph.nodes) synchronizeBlueprintNodeValuePins(project, graph, node);
  return graph;
}
export const numberInput = (id: string, name: string, value = 0) => blueprintPin(id, name, 'input', 'number', value);
export const numberOutput = (id: string, name: string) => blueprintPin(id, name, 'output', 'number', 0);

type NodeSettings = Record<string, string | number | boolean>;
/** Adds nodes to `graph` that run one after another once `from` has run. */
export function runAfter(graph: BlueprintGraph, from: BlueprintNode, ...steps: [BlueprintNodeType, NodeSettings][]): BlueprintNode[] {
  let previous = from;
  return steps.map(([type, properties]) => {
    const node = blueprintNodeDefaults(type);
    Object.assign(node.properties, properties);
    graph.nodes.push(node);
    assert.equal(connectBlueprintPins(graph, previous.id, previous.type.startsWith('event') ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
    previous = node;
    return node;
  });
}
/** An event graph of the dialogue page, as old projects kept them: for every scheme, with identities written by hand. */
export function pageGraphOf(project: Project, id: string, name: string, nodes: GraphNode[], links: [string, string, string, string][] = [], pageId = 'ui:say'): BlueprintGraph {
  const graph = graphOf(project, id, name, nodes, links, { kind: 'ui' });
  graph.uiPageId = pageId;
  return graph;
}

/**
 * A work whose dialogue page does something of its own, made with the editor's
 * own operations: a button counts its clicks in a page variable and fades the
 * note in, and the note's text follows who is speaking. `scheme` makes it in an
 * interface scheme instead of the base interface.
 */
export function livelyPage(scheme?: string) {
  const project = objectPageProject([...sayControls(), control('go', 'say', 'button', { name: '计数', text: '点我' })]);
  if (scheme) { project.ui.instances = [{ id: scheme, name: '作者的方案', components: [] }]; project.ui.activeInstanceId = scheme; }
  const speaker = addGameDataParameter(project, 'speaker');
  const count = createBlueprintVariable(project, { scope: 'page', pageId: 'ui:say' }, '点击次数', 'number', 0);
  const clip = createUiAnimationClip(project, 'ui:say');
  addUiAnimationTrack(clip, project.ui.components.find(item => item.id === 'note')!, 'opacity');
  const graph = createUiEventGraph(project, 'ui:say', '对话页');
  const [add, play] = runAfter(graph, ensureUiClickEvent(project, graph, 'go', 'ui:say'),
    ['setVariable', { scope: 'page', pageId: 'ui:say', variableId: count.id, value: 1 }], ['playUiAnimation', { animationId: clip.id }]);
  synchronizeBlueprintSignatures(project);
  const link = createUiParameterBinding(project, 'note', 'text', speaker, 'ui:say');
  return { project, graph, link, count, clip, speaker, add, play };
}

export function expectCandidate(result: ReturnType<typeof planExtension>): Project {
  assert.equal(result.canApply, true, result.problems.join('；'));
  assert.ok(result.candidate);
  return result.candidate;
}
export function install(project: Project, source: ExtensionSource, extra: { bindings?: Record<string, string>; useIncoming?: string[] } = {}) {
  return planExtension(project, { kind: 'install', packageId: source.manifest.id, ...extra }, source);
}
export const adopt = (project: Project, packageId: string, resourceId: string) => expectCandidate(planExtension(project, { kind: 'adopt', packageId, resourceId }));
export const restore = (project: Project, packageId: string, resourceId: string) => expectCandidate(planExtension(project, { kind: 'restore', packageId, resourceId }));
