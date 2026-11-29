import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { UiBehaviorDefinitionV2, UiScriptInput } from '../src/core/behavior-script-schema';
import { componentFieldPinType } from '../src/core/component-v2-contract';
import type { ComponentField } from '../src/core/component-v2-schema';
import { buildExtension, draftExtension } from '../src/core/extension-authoring';
import { packageContents, placePackage } from '../src/core/extension-package';
import { createProject, minigameDefinitionSchema, type UiComponent } from '../src/core/model';
import { graphShape, json, none, object, record, undescribedIdentities, use } from '../src/core/project-references';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';

const metadata = { id: 'reference.rich-fields', name: '富字段组件', version: '1.0.0', author: '测试', license: '允许使用' };

function packageFixture() {
  const project = createProject('组件引用边界');
  project.schemaVersion = 23;
  project.assets = [{ id: 'badge_art', name: '角标图片', kind: 'image', path: 'assets/badge.png' }];
  const graph = createBlueprintGraph('function', '可移植字段');
  graph.id = 'rich_component';
  const definition: UiBehaviorDefinitionV2 = {
    version: 2, fields: {},
    events: [{ id: 'badge_art', event: 'show', entryNodeId: graph.nodes[0].id }],
    state: [{ id: 'badge_art', name: 'badge_art', description: 'badge_art', type: 'list', itemType: 'string', initial: ['badge_art'] }],
    messages: [{ name: 'badge_art', description: 'badge_art', payloadType: 'string' }],
    capabilities: { emits: ['badge_art'] },
  };
  graph.componentDefinition = definition;
  const addField = (id: string, field: ComponentField) => {
    definition.fields![id] = field;
    graph.exposedInputs.push({ id, name: id, dataType: componentFieldPinType(field), direction: 'input', required: false,
      ...(field.type !== 'list' && !Array.isArray(field.defaultValue) ? { defaultValue: field.defaultValue } : {}) });
  };
  addField('choice', { type: 'enum', defaultValue: 'badge_art', options: [{ value: 'badge_art', label: 'badge_art' }] });
  addField('label', { type: 'string', defaultValue: 'badge_art', description: 'badge_art', group: 'badge_art', visibleWhen: { fieldId: 'choice', equals: 'badge_art' } });
  addField('encoded_text', { type: 'string', defaultValue: '{"badge_art":"badge_art"}' });
  addField('labels', { type: 'list', itemType: 'string', defaultValue: ['badge_art', '["badge_art"]'] });
  project.blueprints = [graph];
  synchronizeBlueprintSignatures(project);
  const selection = { pages: [], blueprints: [], components: [graph.id] };
  return { project, graph, definition, selection, addField };
}

test('component metadata and typed text matching resource IDs remain portable without pulling in those resources', () => {
  const { project, graph, selection } = packageFixture();
  const before = structuredClone(project);
  assert.deepEqual(undescribedIdentities(graph, graphShape, new Set(['badge_art'])), []);
  const draft = draftExtension(project, selection, metadata);
  assert.deepEqual(draft.problems, []);
  assert.deepEqual(draft.contents!.resources.map(resource => resource.kind), ['blueprint']);
  const built = buildExtension(project, selection, metadata, {});
  assert.deepEqual(built.problems, []);
  assert.deepEqual(built.project!.assets, []);
  assert.equal(built.project!.blueprints[0].exposedInputs.find(pin => pin.id === 'label')!.defaultValue, 'badge_art');
  assert.deepEqual(built.project!.blueprints[0].componentDefinition, graph.componentDefinition);
  assert.deepEqual(project, before);
});

test('real asset defaults, asset lists and typed conditions still travel and remap while identical text does not', () => {
  const { project, graph, definition, selection, addField } = packageFixture();
  addField('icon', { type: 'asset', defaultValue: 'badge_art' });
  addField('icons', { type: 'list', itemType: 'asset', defaultValue: ['badge_art'] });
  definition.fields!.label.visibleWhen = { fieldId: 'icon', equals: 'badge_art' };
  const built = buildExtension(project, selection, metadata, { 'assets/badge.png': '1'.repeat(64) });
  assert.deepEqual(built.problems, []);
  assert.ok(built.manifest && built.project);
  const source = { manifest: { ...built.manifest, project: '0'.repeat(64) }, project: built.project };
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.deepEqual(contents.resources.filter(resource => resource.kind === 'asset').map(resource => resource.id), ['badge_art']);
  const placed = placePackage(source, contents, { idFor: id => 'placed_' + id.replaceAll('/', '_'), variables: new Map() });
  const installed = placed.find(resource => resource.kind === 'blueprint' && resource.id === graph.id);
  assert.ok(installed?.kind === 'blueprint' && installed.baseline.componentDefinition?.version === 2);
  const fields = installed.baseline.componentDefinition.fields!;
  assert.equal(fields.icon.defaultValue, 'placed_badge_art');
  assert.deepEqual(fields.icons.defaultValue, ['placed_badge_art']);
  assert.deepEqual(fields.label.visibleWhen, { fieldId: 'icon', equals: 'placed_badge_art' });
  assert.equal(fields.label.defaultValue, 'badge_art');
  assert.deepEqual(fields.labels.defaultValue, ['badge_art', '["badge_art"]']);
  assert.equal(installed.baseline.exposedInputs.find(pin => pin.id === 'label')!.defaultValue, 'badge_art');
});

test('unrecognized metadata and encoded node settings still block unsafe packages', () => {
  const { project, graph, definition, selection } = packageFixture();
  Object.assign(definition.fields!.label, { futureTarget: 'badge_art' });
  graph.nodes[0].properties.futureSetting = '{"target":"badge_art"}';
  const gaps = undescribedIdentities(graph, graphShape, new Set(['badge_art']));
  assert.deepEqual(gaps.map(gap => gap.path.join('.')).sort(), ['componentDefinition.fields.label.futureTarget', 'nodes.0.properties.futureSetting.target']);
  const problems = draftExtension(project, selection, metadata).problems.join('；');
  assert.match(problems, /认不出的引用.*fields.label.futureTarget/);
  assert.match(problems, /认不出的引用.*futureSetting.target/);
  assert.doesNotMatch(problems, /fields.label.defaultValue|fields.labels.defaultValue|fields.label.description/);
});

test('literal record keys do not suppress unknown values and encoded typed references remain described', () => {
  const shape = object({ locals: record(none('局部名称')), encoded: json(object({ label: none('字面文字'), target: use('asset') })) });
  const value = { locals: { badge_art: 'badge_art' }, encoded: JSON.stringify({ label: '["badge_art"]', target: 'badge_art', future: 'badge_art' }) };
  assert.deepEqual(undescribedIdentities(value, shape, new Set(['badge_art'])), [
    { path: ['locals', 'badge_art'], id: 'badge_art' },
    { path: ['encoded', 'future'], id: 'badge_art' },
  ]);
});

function stageFixture(input: UiScriptInput = { source: 'component', componentId: 'caption' }) {
  const project = createProject('舞台引用剪切');
  project.schemaVersion = 23;
  project.characters = [{ id: 'hero', name: '角色', color: '#ffffff', expressions: [] }];
  const graph = createBlueprintGraph('function', '舞台标记组件');
  graph.id = 'stage_component';
  const field: ComponentField = input.source === 'list' ? { type: 'list', itemType: input.itemType }
    : { type: input.source === 'object' ? 'object' : 'component' };
  graph.exposedInputs = [{ id: 'target', name: '目标', direction: 'input', dataType: componentFieldPinType(field), required: true }];
  graph.componentDefinition = { version: 2, fields: { target: field }, events: [{ id: 'shown', event: 'show', entryNodeId: graph.nodes[0].id }] };
  const runner = createBlueprintGraph('minigame', '试点逻辑');
  project.blueprints = [graph, runner];
  const owner: UiComponent = { id: 'window', name: '目标对象', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: .1, y: .1, width: .4, height: .3 };
  const text: UiComponent = { id: 'caption', page: 'custom', kind: 'text', objectId: owner.id, text: '舞台目标', x: 0, y: 0, width: 1, height: 1 };
  const spare = { ...owner, id: 'spare', name: '无引用对象' };
  project.ui.customPages = [{ id: 'stage_page', name: '试点页', modal: true, components: [owner, text, spare] }, { id: 'target_page', name: '目标页', modal: true, components: [] }];
  const minigame = minigameDefinitionSchema.parse({ id: 'pilot', name: '舞台试点', mode: 'blueprint', blueprintId: runner.id, uiPageId: 'stage_page',
    stageObjects: [{ target: { kind: 'actor', characterId: 'hero' }, components: [{ id: 'stage_mount', name: '目标绑定', version: 2, definition: true, graphId: graph.id, event: 'show', inputs: { target: input } }] }] });
  project.minigames = [minigame];
  return { project, owner, text, spare, minigame };
}

test('cross-page cuts reject stage object and component targets including list entries before any mutation', () => {
  const inputs: UiScriptInput[] = [{ source: 'component', componentId: 'caption' }, { source: 'object', objectId: 'window' },
    { source: 'list', itemType: 'component', values: ['caption'] }, { source: 'list', itemType: 'object', values: ['window'] }];
  for (const input of inputs) {
    const { project, owner } = stageFixture(input);
    const clipboard = captureUiSelection(project, 'stage_page', [owner.id], { cut: true });
    const before = structuredClone(project);
    assert.throws(() => pasteUiSelection(project, clipboard, 'target_page'), /小游戏“舞台试点”的舞台组件“目标绑定”还在使用/);
    assert.deepEqual(project, before);
  }
});

test('stage references allow same-page moves, cross-page copies and moving unrelated objects', () => {
  const { project, owner, text, spare, minigame } = stageFixture();
  const stageBefore = structuredClone(minigame);
  assert.deepEqual(pasteUiSelection(project, captureUiSelection(project, 'stage_page', [owner.id], { cut: true }), 'stage_page'), [owner.id]);
  const [copyId] = pasteUiSelection(project, captureUiSelection(project, 'stage_page', [owner.id]), 'target_page');
  assert.notEqual(copyId, owner.id);
  assert.equal(project.ui.customPages[0].components.some(component => component.id === text.id), true);
  assert.equal(project.ui.customPages[1].components.some(component => component.objectId === copyId && component.id !== text.id), true);
  assert.deepEqual(pasteUiSelection(project, captureUiSelection(project, 'stage_page', [spare.id], { cut: true }), 'target_page'), [spare.id]);
  assert.deepEqual(project.minigames[0], stageBefore);
});

test('prefab instance cross-page cuts use the same stage reference guard atomically', () => {
  const { project, owner, minigame } = stageFixture();
  const prefab = createUiPrefab(project, 'stage_page', [owner.id], '舞台文字预制体');
  const rootId = instantiateUiPrefab(project, prefab.id, 'stage_page', {});
  const caption = project.ui.customPages[0].components.find(component => component.objectId === rootId)!;
  minigame.stageObjects![0].components[0].inputs.target = { source: 'component', componentId: caption.id };
  const clipboard = captureUiSelection(project, 'stage_page', [rootId], { cut: true });
  assert.ok(clipboard.prefabInstances?.length);
  const before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, clipboard, 'target_page'), /舞台组件.*还在使用/);
  assert.deepEqual(project, before);
});
