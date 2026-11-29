import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject } from '../src/core/model';
import { compileProject } from '../src/runtime/compiler';
import { componentV2ProjectFormat, requireProjectFormat } from '../src/core/project-format';
import { blueprintAsyncRuntime } from '../src/runtime/blueprint-async-runtime';
import { blueprintTaskPins, validBlueprintTaskValue } from '../src/core/blueprint-tasks';
import { createBlueprintAsyncProgram } from '../src/runtime/blueprint-async-program';
import { defaultShowCharacter } from '../src/core/character-presets';
import { createScreens } from '../src/runtime/screens';
import { createUiRuntime } from '../src/runtime/ui-runtime';

test('each second-version component event has a stable callable label beside the legacy default entry', () => {
  const project = createProject('组件多入口');
  const graph = createBlueprintGraph('function', '多入口组件');
  const shown = graph.nodes[0], timer = blueprintNodeDefaults('event'), hidden = blueprintNodeDefaults('event');
  graph.nodes.push(timer, hidden);
  graph.componentDefinition = { version: 2, events: [
    { id: 'shown', event: 'show', entryNodeId: shown.id },
    { id: 'timer', event: 'timer', entryNodeId: timer.id, intervalSeconds: 1 },
    { id: 'hidden', event: 'hide', entryNodeId: hidden.id },
  ] };
  project.blueprints.push(graph); requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const story = compiled.files['game/story.rpy'];
  assert.ok(story.includes('if not task.get("stageObject"): task = vn_ui_component_event_task(task, blueprint_id, event_id, button_id)'));
  for (const suffix of ['', '__' + shown.id, '__' + timer.id, '__' + hidden.id]) {
    assert.equal(story.split(`label vn_blueprint_${graph.id}${suffix}:`).length - 1, 1, suffix || 'default');
    const body = story.split(`label vn_blueprint_${graph.id}${suffix}:`)[1].split('\nlabel ')[0];
    assert.ok(body.includes(`vn_component_require_entry("${graph.id}")`));
    assert.ok(body.indexOf('vn_component_require_entry(') < body.indexOf('vn_bp_protect_flow_skip('));
  }
});

test('component rich field defaults compile without adding list values to ordinary blueprint pin defaults', () => {
  const project = createProject('组件列表默认值');
  const graph = createBlueprintGraph('function', '列表组件');
  graph.exposedInputs = [{ id: 'items', name: '项目', direction: 'input', dataType: 'list', required: false }];
  graph.componentDefinition = { version: 2, fields: { items: { type: 'list', itemType: 'number', defaultValue: [1, 2, 3] } },
    events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }] };
  project.blueprints.push(graph); requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.ok(compiled.files['game/story.rpy'].includes(`vn_bp_in_${graph.id}_items=[1, 2, 3]`));
  assert.equal(graph.exposedInputs[0].defaultValue, undefined);
});

test('component dialogue checkpoints are prepared per spoken visit without changing legacy statement boundaries', () => {
  const project = createProject('逐句组件回退');
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines.push({ id: 'another_line', text: '第二次独立访问。', actions: [] });
  const graph = createBlueprintGraph('function', '对白组件');
  graph.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: graph.nodes[0].id }] };
  project.blueprints.push(graph);
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const story = compiled.files['game/story.rpy'];
  assert.equal(story.split('$ vn_component_dialogue_prepare()').length - 1, passage.lines.length);
  for (const line of passage.lines) assert.match(story, new RegExp('\\$ vn_component_dialogue_prepare\\(\\)\\r?\\n    \\$ renpy\\.checkpoint\\(hard=False\\)\\r?\\n[^\\n]+ id vn_say_' + passage.id + '_' + line.id));
  delete graph.componentDefinition;
  const legacy = compileProject(project).files['game/story.rpy'];
  assert.equal(legacy.includes('$ vn_component_dialogue_prepare()'), false);
  for (const line of passage.lines) assert.ok(legacy.includes(' id vn_say_' + passage.id + '_' + line.id));
});

test('cooperative component tasks preserve instance ownership and reject unbounded value shapes', () => {
  assert.ok(validBlueprintTaskValue('list', [1, '两项', false, { x: .5 }]));
  assert.equal(validBlueprintTaskValue('list', [[1]]), false);
  assert.equal(validBlueprintTaskValue('list', [Infinity]), false);
  assert.equal(validBlueprintTaskValue('list', [{ arbitrary: '对象' }]), false);
  assert.equal(validBlueprintTaskValue('any', [1]), false);
  assert.ok(validBlueprintTaskValue('stageObject', 'actor:character'));
  assert.match(blueprintAsyncRuntime, /"componentInstance", "componentGraph", "componentLease", "componentEvent"/);
  assert.match(blueprintAsyncRuntime, /"componentInputs", "stageObject"/);
});

test('component call capabilities guard synchronous calls and inherited background calls before execution', () => {
  const project = createProject('组件调用能力');
  const parent = createBlueprintGraph('function', '组件入口');
  const helper = createBlueprintGraph('function', '后台工作');
  const leaf = createBlueprintGraph('function', '叶子函数');
  const synchronous = blueprintNodeDefaults('callFunction');
  synchronous.properties.graphId = helper.id;
  synchronous.pins = callablePins(helper);
  const task = blueprintNodeDefaults('startTask');
  task.properties.graphId = helper.id;
  task.pins = blueprintTaskPins(task, helper);
  parent.nodes.push(synchronous, task);
  assert.equal(connectBlueprintPins(parent, parent.nodes[0].id, 'exec', synchronous.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(parent, synchronous.id, 'exec_out', task.id, 'exec_in'), undefined);
  const nested = blueprintNodeDefaults('callFunction');
  nested.properties.graphId = leaf.id;
  nested.pins = callablePins(leaf);
  helper.nodes.push(nested);
  assert.equal(connectBlueprintPins(helper, helper.nodes[0].id, 'exec', nested.id, 'exec_in'), undefined);
  parent.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: parent.nodes[0].id }], capabilities: { functions: [helper.id, leaf.id] } };
  project.blueprints.push(parent, helper, leaf);
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const story = compiled.files['game/story.rpy'];
  assert.ok(story.includes(`$ vn_component_guard_function("${helper.id}")`));
  const background = createBlueprintAsyncProgram(project, () => undefined);
  assert.ok(background.includes(`return ("call", ["exec_out"], vn_component_guard_function("${leaf.id}"), {})`));
  delete parent.componentDefinition;
  const ordinary = createBlueprintAsyncProgram(project, () => undefined);
  assert.equal(ordinary.includes('vn_component_guard_function('), false);
});

test('expanded effect calls retain component function checks before invoking their target', () => {
  const project = createProject('组件效果调用');
  const parent = createBlueprintGraph('function', '组件入口');
  const helper = createBlueprintGraph('function', '效果中的函数');
  const effect = blueprintNodeDefaults('effect');
  effect.properties.effectId = 'nested_effect';
  project.effects.push({ id: 'nested_effect', name: '复用效果', commands: [], actions: [{ kind: 'blueprint', blueprintId: helper.id }] });
  parent.nodes.push(effect);
  assert.equal(connectBlueprintPins(parent, parent.nodes[0].id, 'exec', effect.id, 'exec_in'), undefined);
  parent.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: parent.nodes[0].id }], capabilities: { functions: [helper.id] } };
  project.blueprints.push(parent, helper);
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const body = compiled.files['game/story.rpy'].split(`label vn_blueprint_${parent.id}:`)[1].split('\nlabel ')[0];
  const guard = body.indexOf(`vn_component_guard_function("${helper.id}")`);
  const call = body.indexOf(`call vn_blueprint_${helper.id}`);
  assert.ok(guard >= 0 && call > guard);
});

test('saved concrete character actions guard the effective callback and retain first-version output', () => {
  const project = createProject('角色回调能力');
  const parent = createBlueprintGraph('function', '组件入口');
  const callback = createBlueprintGraph('function', '角色显示后');
  project.assets.push({ id: 'portrait', name: '立绘', kind: 'image', path: 'portrait.png', width: 100, height: 200 });
  project.characters.push(
    { id: 'base_actor', name: '原角色', color: '#ffffff', expressions: [{ id: 'normal', name: '正面', assetId: 'portrait' }], blueprintId: callback.id },
    { id: 'derived_actor', name: '派生角色', color: '#ffffff', expressions: [], baseCharacterId: 'base_actor' },
  );
  const show = blueprintNodeDefaults('savedAction');
  show.properties.action = JSON.stringify(defaultShowCharacter({ characterId: 'derived_actor', expressionId: 'normal' }));
  parent.nodes.push(show);
  assert.equal(connectBlueprintPins(parent, parent.nodes[0].id, 'exec', show.id, 'exec_in'), undefined);
  parent.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: parent.nodes[0].id }], capabilities: { functions: [callback.id] } };
  project.blueprints.push(parent, callback);
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const body = compiled.files['game/story.rpy'].split(`label vn_blueprint_${parent.id}:`)[1].split('\nlabel ')[0];
  const guard = body.indexOf(`vn_component_guard_function("${callback.id}")`);
  assert.ok(guard >= 0 && body.indexOf(`call vn_blueprint_${callback.id}`) > guard);
  delete parent.componentDefinition;
  assert.equal(project.blueprints.some(graph => graph.componentDefinition?.version === 2), false);
  const legacyCompiled = compileProject(project);
  assert.deepEqual(legacyCompiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const legacy = legacyCompiled.files['game/story.rpy'].split(`label vn_blueprint_${parent.id}:`)[1].split('\nlabel ')[0];
  assert.ok(legacy.includes(`call vn_blueprint_${callback.id}`));
  assert.equal(legacy.includes('vn_component_guard_function('), false);
});

test('stage pilot screens and close restoration exist only for projects with stage mounts', () => {
  const project = createProject('舞台宿主与恢复');
  assert.equal(createScreens(project).includes('vn_minigame_stage_objects'), false);
  assert.equal(createUiRuntime(project).includes('vn_stage_object_restore()'), false);
  project.minigames.push({ id: 'stage_game', name: '独立舞台', mode: 'blueprint', blueprintId: 'stage_graph', uiPageId: 'stage_page',
    stageObjects: [{ target: { kind: 'visual', instanceId: 'stage_visual' }, components: [] }] });
  project.ui.customPages.push({ id: 'stage_page', name: '舞台玩法', modal: true, components: [] });
  const screens = createScreens(project);
  assert.equal(screens.split('screen vn_minigame_stage_objects(minigame_id):').length - 1, 1);
  assert.ok(screens.includes('if minigame_id in vn_minigame_stage_object_mounts:\n        use vn_minigame_stage_objects(minigame_id)'));
  assert.ok(screens.includes('timer 0.001 action Function(vn_stage_object_prepare, minigame_id)'));
  assert.ok(screens.includes('timer 0.05 repeat True action Function(vn_stage_object_tick, minigame_id)'));
  assert.ok(screens.includes('hover_sound=vn_ui_page_sound_path(vn_minigames.get(minigame_id, {}).get("uiPageId"), "hoverSound", vn_ui_hover_sound)'));
  assert.ok(screens.includes('activate_sound=vn_ui_page_sound_path(vn_minigames.get(minigame_id, {}).get("uiPageId"), "clickSound", style.button.activate_sound)'));
  assert.equal(screens.includes('vn_ui_hover_sound()'), false);
  const host = screens.split('screen vn_minigame_custom(minigame_id, title="", prompt=""):')[1].split('\nscreen ')[0];
  assert.ok(host.indexOf('use vn_minigame_stage_objects(minigame_id)') < host.indexOf('use vn_custom_page_stage_page('));
  const runtime = createUiRuntime(project);
  const finish = runtime.split('    def vn_finish_minigame(result):')[1].split('\n    def ')[0];
  const close = runtime.split('    def vn_minigame_close():')[1].split('\n    def ')[0];
  assert.ok(finish.indexOf('vn_stage_object_restore()') > finish.indexOf('completion = vn_component_end_page(record, completion)'));
  assert.ok(finish.indexOf('vn_stage_object_restore()') < finish.indexOf('vn_minigame_finished = result'));
  assert.ok(close.indexOf('vn_stage_object_restore()') > close.indexOf('vn_ui_interface_end(record,'));
  assert.ok(close.indexOf('vn_stage_object_restore()') < close.indexOf('vn_minigame_context = {}'));
});
