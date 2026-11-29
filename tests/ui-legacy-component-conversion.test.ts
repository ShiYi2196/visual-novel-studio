import { applyPatches, enablePatches, produceWithPatches } from 'immer';
import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript, evaluateBehaviorScript, evaluateBehaviorScriptTransaction } from '../src/core/behavior-script';
import type { BlueprintGraph, UiComponent } from '../src/core/model';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createProject } from '../src/core/model';
import { componentV2ProjectFormat } from '../src/core/project-format';
import { convertUiLegacyControllerToComponent, convertUiLegacyScriptToComponent, uiLegacyControllerConversionProblem, uiLegacyScriptConversionProblem } from '../src/core/ui-legacy-component-conversion';
import { createUiControllerPlaybackResolver, resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiPropertyControlInitial } from '../src/core/ui-property-control';

enablePatches();

const pageId = 'reader_page';

function fixture(source: string, targetIds = ['caption']) {
  const project = createProject('旧组件转换');
  const program = compileBehaviorScript(source, { version: 1 });
  const graph: BlueprintGraph = { ...createBlueprintGraph('function', '旧文字行为'), id: 'legacy_script', nodes: [], links: [], script: { language: 'vns-ts', version: 1, source }, ...behaviorScriptPins(program) };
  const host: UiComponent = { id: 'button', page: 'custom', kind: 'button', text: '继续', x: 0, y: 0, width: .2, height: .1,
    scriptBehaviors: [{ id: 'legacy_mount', graphId: graph.id, event: 'click', inputs: Object.fromEntries(program.inputs.map((input, index) => [input.id, input.type === 'component' ? { source: 'component' as const, componentId: targetIds[index] } : { source: 'constant' as const, value: '' }])) }] };
  const targets: UiComponent[] = targetIds.map(id => ({ id, page: 'custom', kind: 'text', text: id, x: 0, y: 0, width: .2, height: .1 }));
  const peers = [host, ...targets];
  project.blueprints = [graph];
  project.ui.customPages = [{ id: pageId, name: '阅读页', modal: true, components: peers }];
  return { project, graph, host, peers, behaviorId: 'legacy_mount' };
}

function controllerFixture(enabled = true) {
  const project = createProject('旧控制器转换');
  project.variables = [{ id: 'show_button', name: '显示按钮', type: 'boolean', initial: true, persistent: false }];
  const button: UiComponent = { id: 'button', page: 'custom', kind: 'button', action: 'quit', text: '退出', x: .1, y: .1, width: .2, height: .1 };
  const owner: UiComponent = { id: 'controller', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1,
    controller: { version: 1, ...(enabled ? {} : { enabled: false }), routes: [
      { kind: 'action', targetId: button.id, action: 'return' },
      { kind: 'display', targetId: button.id, property: 'visible', parameterId: 'show_button' },
    ] } };
  const peers = [owner, button];
  project.ui.customPages = [{ id: pageId, name: '阅读页', modal: true, components: peers }];
  return { project, owner, button, peers };
}

function controllerProjection(project: ReturnType<typeof createProject>, peers: UiComponent[], ownerId: string, targetId: string, ownerEnabled: boolean, targetEnabled = true) {
  const page = resolveUiControllerPage(project, peers, pageId, { deferActive: true });
  const projected = page.components.find(component => component.id === targetId);
  if (!projected) throw new Error('测试目标不存在。');
  const resolve = createUiControllerPlaybackResolver(project);
  const result = resolve(projected, id => id === ownerId ? ownerEnabled : id === targetId ? targetEnabled : true);
  const visibleControl = result.propertyControls?.visible;
  const linkedVisibility = visibleControl ? uiPropertyControlInitial(project, visibleControl) : undefined;
  return { action: result.action, visible: typeof linkedVisibility === 'boolean' ? linkedVisibility : result.visible ?? true };
}

test('single fixed component target converts while retaining defaults, event, source, and write capability', () => {
  const setup = fixture('function update(target: component): void { setText(target, "完成"); }');
  assert.equal(uiLegacyScriptConversionProblem(setup.project, setup.peers, setup.host, setup.behaviorId), undefined);
  convertUiLegacyScriptToComponent(setup.project, setup.peers, setup.host, setup.behaviorId);
  assert.equal(setup.graph.script?.version, 2);
  assert.equal(setup.graph.componentDefinition?.version, 2);
  assert.deepEqual(setup.graph.componentDefinition?.events, [{ id: 'legacy_event', event: 'click', scriptFunction: 'update' }]);
  assert.deepEqual(setup.graph.componentDefinition?.capabilities?.objects, [{ fieldId: 'target', access: 'write' }]);
  assert.deepEqual(setup.graph.componentDefinition?.fields?.target, { type: 'component', targetKind: 'text', defaultValue: '' });
  assert.equal(setup.host.scriptBehaviors?.[0].definition, true);
  assert.equal(setup.host.scriptBehaviors?.[0].version, 2);
  assert.equal(setup.host.scriptBehaviors?.[0].event, 'click');
  assert.equal(setup.project.schemaVersion, componentV2ProjectFormat);
});

test('multiple component fields and writes are rejected without mutating the project', () => {
  const setup = fixture('function update(first: component, second: component): void { setText(first, "甲"); setText(second, "乙"); }', ['caption', 'other_caption']);
  const before = structuredClone(setup.project);
  assert.match(uiLegacyScriptConversionProblem(setup.project, setup.peers, setup.host, setup.behaviorId)!, /一个组件输入/);
  assert.throws(() => convertUiLegacyScriptToComponent(setup.project, setup.peers, setup.host, setup.behaviorId), /一个组件输入/);
  assert.deepEqual(setup.project, before);
});

test('references from other mounts or page events block conversion and preserve the original project', () => {
  const setup = fixture('function update(target: component): void { setText(target, "完成"); }');
  setup.peers[1].events = { onShow: setup.graph.id };
  const before = structuredClone(setup.project);
  assert.match(uiLegacyScriptConversionProblem(setup.project, setup.peers, setup.host, setup.behaviorId)!, /普通调用|页面事件|衍生引用/);
  assert.throws(() => convertUiLegacyScriptToComponent(setup.project, setup.peers, setup.host, setup.behaviorId));
  assert.deepEqual(setup.project, before);
});

test('ordinary callers and prefab-derived mounts block in-place graph promotion', () => {
  const callerSetup = fixture('function update(target: component): void { setText(target, "完成"); }');
  const call = blueprintNodeDefaults('callFunction'); call.properties.graphId = callerSetup.graph.id;
  callerSetup.project.blueprints.push({ ...createBlueprintGraph('function', '普通调用'), id: 'ordinary_caller', nodes: [call] });
  const callerBefore = structuredClone(callerSetup.project);
  assert.match(uiLegacyScriptConversionProblem(callerSetup.project, callerSetup.peers, callerSetup.host, callerSetup.behaviorId)!, /普通调用/);
  assert.throws(() => convertUiLegacyScriptToComponent(callerSetup.project, callerSetup.peers, callerSetup.host, callerSetup.behaviorId));
  assert.deepEqual(callerSetup.project, callerBefore);

  const derivedSetup = fixture('function update(target: component): void { setText(target, "完成"); }');
  derivedSetup.project.ui.prefabs = [{ version: 1, id: 'prefab', name: '派生挂载', revision: 1, rootId: 'prefab_root',
    components: [{ ...derivedSetup.host, id: 'prefab_host' }], graphs: [], animations: [], bindings: [], exposed: [] }];
  const derivedBefore = structuredClone(derivedSetup.project);
  assert.match(uiLegacyScriptConversionProblem(derivedSetup.project, derivedSetup.peers, derivedSetup.host, derivedSetup.behaviorId)!, /引用|派生/);
  assert.throws(() => convertUiLegacyScriptToComponent(derivedSetup.project, derivedSetup.peers, derivedSetup.host, derivedSetup.behaviorId));
  assert.deepEqual(derivedSetup.project, derivedBefore);
});

test('fixed text conversion has matching TypeScript evaluation and journals one target write', () => {
  const source = 'function update(target: component): void { setText(target, "完成"); }';
  const legacy = compileBehaviorScript(source, { version: 1 });
  const promoted = compileBehaviorScript(source, { version: 2 });
  const oldResult = evaluateBehaviorScript(legacy, { target: 'caption' });
  const nextResult = evaluateBehaviorScriptTransaction(promoted, { target: 'caption' }, {
    capabilities: { components: { caption: { read: ['text'], write: ['text'] } } },
  });
  assert.deepEqual(nextResult.journal.writes, oldResult.writes);
  assert.deepEqual(nextResult.journal, { writes: oldResult.writes, variableWrites: [], stateWrites: [], messages: [] });
});

test('computed failure paths remain legacy-only and neither interpreter returns a partial write', () => {
  const source = 'function update(target: component): void { setText(target, "先写"); setText(target, String(1 / 0)); }';
  const setup = fixture(source);
  const before = structuredClone(setup.project);
  assert.match(uiLegacyScriptConversionProblem(setup.project, setup.peers, setup.host, setup.behaviorId)!, /固定文本/);
  assert.throws(() => convertUiLegacyScriptToComponent(setup.project, setup.peers, setup.host, setup.behaviorId));
  assert.deepEqual(setup.project, before);

  const legacy = compileBehaviorScript(source, { version: 1 });
  const promoted = compileBehaviorScript(source, { version: 2 });
  const committed = { caption: '原文' };
  assert.throws(() => {
    const result = evaluateBehaviorScript(legacy, { target: 'caption' });
    committed.caption = result.writes.at(-1)?.value as string ?? committed.caption;
  }, /除数不能为 0/);
  assert.deepEqual(committed, { caption: '原文' });
  assert.throws(() => {
    const result = evaluateBehaviorScriptTransaction(promoted, { target: 'caption' }, {
      capabilities: { components: { caption: { read: ['text'], write: ['text'] } } },
    });
    committed.caption = result.journal.writes.at(-1)?.value as string ?? committed.caption;
  }, /除数不能为 0/);
  assert.deepEqual(committed, { caption: '原文' });
});

test('cross-page, non-text and linked targets are rejected without rewriting the mount', () => {
  for (const invalid of ['cross-page', 'non-text', 'property-control'] as const) {
    const setup = fixture('function update(target: component): void { setText(target, "完成"); }');
    const target = setup.peers[1];
    if (invalid === 'cross-page') target.page = 'main';
    if (invalid === 'non-text') target.kind = 'button';
    if (invalid === 'property-control') target.propertyControls = { text: { mode: 'follow', parameterId: 'shared_text' } };
    const before = structuredClone(setup.project);
    assert.ok(uiLegacyScriptConversionProblem(setup.project, setup.peers, setup.host, setup.behaviorId), invalid);
    assert.throws(() => convertUiLegacyScriptToComponent(setup.project, setup.peers, setup.host, setup.behaviorId), invalid);
    assert.deepEqual(setup.project, before, invalid);
  }
});

test('disabled unique-target mounts convert without enabling the original instance', () => {
  const setup = fixture('function update(target: component): void { setText(target, "完成"); }');
  setup.host.scriptBehaviors![0].enabled = false;
  const before = structuredClone(setup.project);
  assert.equal(uiLegacyScriptConversionProblem(setup.project, setup.peers, setup.host, setup.behaviorId), undefined);
  convertUiLegacyScriptToComponent(setup.project, setup.peers, setup.host, setup.behaviorId);
  assert.equal(setup.host.scriptBehaviors?.[0].enabled, false);
  assert.equal(setup.host.scriptBehaviors?.[0].id, before.ui.customPages[0].components[0].scriptBehaviors?.[0].id);
});

test('calculated strings, returns, and oversize literals are refused as not provably equivalent', () => {
  const examples = [
    'function update(target: component): void { setText(target, String(round(1.5))); }',
    'function update(target: component): string { setText(target, "完成"); return getText(target); }',
  ];
  for (const source of examples) {
    const setup = fixture(source), before = structuredClone(setup.project);
    assert.ok(uiLegacyScriptConversionProblem(setup.project, setup.peers, setup.host, setup.behaviorId));
    assert.throws(() => convertUiLegacyScriptToComponent(setup.project, setup.peers, setup.host, setup.behaviorId));
    assert.deepEqual(setup.project, before);
  }
});

test('oversize injected script source is rejected without changing the valid legacy project', () => {
  const setup = fixture('function update(target: component): void { setText(target, "完成"); }');
  setup.graph.script!.source = `function update(target: component): void { setText(target, "${'字'.repeat(32769)}"); }`;
  const before = structuredClone(setup.project);
  assert.match(uiLegacyScriptConversionProblem(setup.project, setup.peers, setup.host, setup.behaviorId)!, /旧脚本当前无效|源码不能超过/);
  assert.throws(() => convertUiLegacyScriptToComponent(setup.project, setup.peers, setup.host, setup.behaviorId), /旧脚本当前无效/);
  assert.deepEqual(setup.project, before);
});

test('controller routes retain order and same-target overrides through conversion and deactivation fallback', () => {
  const setup = controllerFixture();
  const initial = controllerProjection(setup.project, setup.peers, setup.owner.id, setup.button.id, true);
  assert.deepEqual(initial, { action: 'return', visible: true });
  assert.deepEqual(controllerProjection(setup.project, setup.peers, setup.owner.id, setup.button.id, false), { action: 'quit', visible: true });
  assert.deepEqual(controllerProjection(setup.project, setup.peers, setup.owner.id, setup.button.id, true, false), { action: 'quit', visible: true });

  assert.equal(uiLegacyControllerConversionProblem(setup.project, setup.peers, pageId, setup.owner), undefined);
  convertUiLegacyControllerToComponent(setup.project, setup.peers, pageId, setup.owner);
  const mount = setup.owner.scriptBehaviors?.[0];
  const graph = setup.project.blueprints[0];
  assert.deepEqual(graph.exposedInputs.map(input => input.id), ['route_1', 'route_2']);
  assert.deepEqual(Object.keys(graph.componentDefinition?.routes ?? {}), ['route_1', 'route_2']);
  assert.deepEqual(Object.keys(mount?.inputs ?? {}), ['route_1', 'route_2']);
  assert.deepEqual(controllerProjection(setup.project, setup.peers, setup.owner.id, setup.button.id, true), initial);
  assert.deepEqual(controllerProjection(setup.project, setup.peers, setup.owner.id, setup.button.id, false), { action: 'quit', visible: true });
  assert.deepEqual(controllerProjection(setup.project, setup.peers, setup.owner.id, setup.button.id, true, false), { action: 'quit', visible: true });
});

test('disabled controllers stay disabled after conversion but match their enabled projection', () => {
  const baseline = controllerFixture(true);
  const expected = controllerProjection(baseline.project, baseline.peers, baseline.owner.id, baseline.button.id, true);
  const disabled = controllerFixture(false);
  const before = controllerProjection(disabled.project, disabled.peers, disabled.owner.id, disabled.button.id, true);
  assert.deepEqual(before, { action: 'quit', visible: true });
  assert.equal(uiLegacyControllerConversionProblem(disabled.project, disabled.peers, pageId, disabled.owner), undefined);
  convertUiLegacyControllerToComponent(disabled.project, disabled.peers, pageId, disabled.owner);
  assert.equal(disabled.owner.scriptBehaviors?.[0].enabled, false);
  assert.deepEqual(controllerProjection(disabled.project, disabled.peers, disabled.owner.id, disabled.button.id, true), before);
  disabled.owner.scriptBehaviors![0].enabled = true;
  assert.deepEqual(controllerProjection(disabled.project, disabled.peers, disabled.owner.id, disabled.button.id, true), expected);
});

test('controller conversion rejects pending routes without mutation and one Immer undo restores all resources', () => {
  const invalid = controllerFixture();
  invalid.owner.controller!.openSlots = [{ kind: 'action', action: 'quit' }];
  const unchanged = structuredClone(invalid.project);
  assert.match(uiLegacyControllerConversionProblem(invalid.project, invalid.peers, pageId, invalid.owner)!, /待接槽/);
  assert.throws(() => convertUiLegacyControllerToComponent(invalid.project, invalid.peers, pageId, invalid.owner), /待接槽/);
  assert.deepEqual(invalid.project, unchanged);

  const setup = controllerFixture();
  const before = structuredClone(setup.project);
  const [converted, , inverse] = produceWithPatches(setup.project, draft => {
    const page = draft.ui.customPages.find(item => item.id === pageId)!;
    const owner = page.components.find(item => item.id === setup.owner.id)!;
    convertUiLegacyControllerToComponent(draft, page.components, pageId, owner);
  });
  assert.equal(converted.blueprints.length, 1);
  assert.equal(converted.ui.customPages[0].components[0].controller, undefined);
  assert.equal(converted.ui.customPages[0].components[0].scriptBehaviors?.length, 1);
  assert.deepEqual(applyPatches(converted, inverse), before);
});
