import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { blueprintNodeDefaults, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintTaskPins } from '../src/core/blueprint-tasks';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createProject, type Project } from '../src/core/model';
import { componentV2ProjectFormat, requireProjectFormat } from '../src/core/project-format';
import { createBlueprintRuntime } from '../src/runtime/blueprint-runtime';

function fixture() {
  const project = createProject('组件调用边界'), graph = createBlueprintGraph('function', '挂载组件');
  graph.id = 'mounted_component';
  graph.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: graph.nodes[0].id }] };
  project.blueprints = [graph];
  requireProjectFormat(project, componentV2ProjectFormat);
  return { project, graph };
}

const instanceDiagnostics = (project: Project) => validateBlueprints(project).filter(issue => issue.code === 'component.instanceRequired');

test('second-version definitions reject ordinary calls from story, pages, buttons, characters, effects and functions with their source locations', () => {
  const { project, graph } = fixture();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  assert.equal(passage.kind, 'passage');
  if (passage.kind !== 'passage') throw new Error('缺少剧本夹具。');
  const action = { kind: 'blueprint' as const, blueprintId: graph.id };
  passage.lines[0].actions = [action];
  project.scenes[0].entryActions = [action];
  project.characters = [{ id: 'performer', name: '演出角色', color: '#ffffff', expressions: [], blueprintId: graph.id }];
  project.effects = [{ id: 'callback_effect', name: '回调效果', commands: [], actions: [action] }];
  project.ui.customPages = [{ id: 'callback_page', name: '回调页面', modal: true, onShowBlueprintId: graph.id,
    components: [{ id: 'callback_button', name: '回调按钮', page: 'custom', kind: 'button', text: '执行', x: 0, y: 0, width: .2, height: .1, action: 'blueprint', blueprintId: graph.id }],
  }];
  project.gameFlow = { schemaVersion: 1, beforeTitle: { repeat: 'launch', revision: '1', steps: [{ id: 'startup', kind: 'blueprint', graphId: graph.id, allowSkip: false }] }, beforeNewGame: [] };
  const caller = createBlueprintGraph('function', '普通调用函数'), call = blueprintNodeDefaults('callFunction');
  call.properties.graphId = graph.id; call.pins = callablePins(graph); caller.nodes.push(call);
  assert.equal(connectBlueprintPins(caller, caller.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  project.blueprints.push(caller);
  synchronizeBlueprintSignatures(project);
  const before = structuredClone(project), issues = instanceDiagnostics(project);
  assert.equal(issues.length, 8);
  assert.ok(issues.every(issue => issue.severity === 'error' && /只能由挂载实例触发/.test(issue.message)));
  assert.deepEqual(issues.find(issue => issue.message.startsWith('剧本 /'))?.nodeId, passage.id);
  assert.equal(issues.find(issue => issue.message.startsWith('剧本 /'))?.lineId, passage.lines[0].id);
  assert.ok(issues.some(issue => issue.message.startsWith('场景 /')));
  assert.ok(issues.some(issue => issue.message.startsWith('角色 / 演出角色')));
  assert.ok(issues.some(issue => issue.message.startsWith('演出效果 / 回调效果')));
  assert.equal(issues.find(issue => issue.message.startsWith('普通调用函数 /'))?.nodeId, call.id);
  assert.deepEqual(issues.find(issue => issue.message.includes('页面显示时'))?.ui, { page: 'custom', customPageId: 'callback_page' });
  assert.deepEqual(issues.find(issue => issue.message.includes('回调按钮'))?.ui, { page: 'custom', customPageId: 'callback_page', componentId: 'callback_button' });
  assert.deepEqual(issues.find(issue => issue.gameFlow)?.gameFlow, { phase: 'beforeTitle', stepId: 'startup' });
  assert.deepEqual(project, before);
});

for (const type of ['startTask', 'debounce', 'waitTask'] as const) test('component reference diagnostics distinguish task invocation from output-only references: ' + type, () => {
  const { project, graph } = fixture(), caller = createBlueprintGraph('function', '任务调用者'), node = blueprintNodeDefaults(type);
  node.properties.graphId = graph.id; node.pins = blueprintTaskPins(node, graph); caller.nodes.push(node);
  assert.equal(connectBlueprintPins(caller, caller.nodes[0].id, 'exec', node.id, 'exec_in'), undefined);
  project.blueprints.push(caller);
  synchronizeBlueprintSignatures(project);
  const issues = instanceDiagnostics(project);
  assert.equal(issues.length, type === 'waitTask' ? 0 : 1);
  if (type !== 'waitTask') assert.equal(issues[0].nodeId, node.id);
});

test('component mounts on pages and stage objects remain valid while ordinary and first-version functions stay callable', () => {
  const { project, graph } = fixture(), ordinary = createBlueprintGraph('function', '普通函数'), legacy = createBlueprintGraph('function', '第一版组件');
  legacy.componentDefinition = { version: 1 };
  const caller = createBlueprintGraph('function', '兼容调用者');
  for (const target of [ordinary, legacy]) {
    const call = blueprintNodeDefaults('callFunction');
    call.properties.graphId = target.id; call.pins = callablePins(target); caller.nodes.push(call);
  }
  project.blueprints.push(ordinary, legacy, caller);
  project.characters = [{ id: 'performer', name: '演出角色', color: '#ffffff', expressions: [] }];
  project.ui.customPages = [{ id: 'mount_page', name: '挂载页面', modal: true, components: [{
    id: 'mount_host', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1,
    scriptBehaviors: [{ id: 'page_mount', graphId: graph.id, version: 2, definition: true, event: 'show', inputs: {} }],
  }] }];
  project.minigames = [{ id: 'stage_trial', name: '舞台试点', mode: 'blueprint', blueprintId: ordinary.id, uiPageId: 'mount_page', stageObjects: [{
    target: { kind: 'actor', characterId: 'performer' }, components: [{ id: 'stage_mount', graphId: graph.id, version: 2, definition: true, event: 'show', inputs: {} }],
  }] }];
  synchronizeBlueprintSignatures(project);
  const before = structuredClone(project);
  assert.deepEqual(instanceDiagnostics(project), []);
  assert.deepEqual(project, before);
});

function characterFixture(version: 1 | 2) {
  const { project, graph } = fixture();
  if (version === 1) graph.componentDefinition = { version: 1 };
  project.characters = [
    { id: 'base_actor', name: '基础角色', color: '#ffffff', expressions: [], blueprintId: 'allowed_callback' },
    { id: 'inherited_actor', name: '继承角色', color: '#ffffff', expressions: [], baseCharacterId: 'base_actor' },
    { id: 'overridden_actor', name: '替换回调角色', color: '#ffffff', expressions: [], baseCharacterId: 'base_actor', blueprintId: 'denied_callback' },
    { id: 'disabled_actor', name: '停用回调角色', color: '#ffffff', expressions: [], baseCharacterId: 'base_actor', blueprintDisabled: true },
  ];
  return project;
}

function runCharacterRuntime(project: Project, body: string) {
  const before = structuredClone(project);
  const runtime = createBlueprintRuntime(project).split('init python:\n')[1].split('\ntransform ')[0].replace(/^    /gm, '');
  assert.deepEqual(project, before);
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: runtime + '\n' + body, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('native character callbacks guard the effective inherited or overridden target before returning a label', () => {
  runCharacterRuntime(characterFixture(2), `
calls = []
def vn_component_guard_function(graph_id):
    calls.append(graph_id)
    if graph_id != "allowed_callback": raise Exception("undeclared callback")
    return graph_id
assert vn_bp_character_label("inherited_actor") == "vn_blueprint_allowed_callback"
assert calls == ["allowed_callback"]
try: vn_bp_character_label("overridden_actor")
except Exception as error: assert str(error) == "undeclared callback", str(error)
else: raise AssertionError("undeclared callback escaped")
assert calls == ["allowed_callback", "denied_callback"]
assert vn_bp_character_label("disabled_actor") is None
assert vn_bp_character_label("missing_actor") is None
assert calls == ["allowed_callback", "denied_callback"]
`);
});

test('projects with only first-version definitions resolve character callbacks without a second-version guard host', () => {
  runCharacterRuntime(characterFixture(1), `
assert "vn_component_guard_function" not in globals()
assert vn_bp_character_label("inherited_actor") == "vn_blueprint_allowed_callback"
assert vn_bp_character_label("overridden_actor") == "vn_blueprint_denied_callback"
assert vn_bp_character_label("disabled_actor") is None
assert vn_bp_character_label("missing_actor") is None
`);
});
