import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import type { UiScriptBehavior } from '../src/core/behavior-script-schema';
import { createProject, type UiComponent } from '../src/core/model';
import { setUiBehaviorDefinition, uiBehaviorDefinitionProblem, uiBehaviorDefinitions, uiBehaviorTargetMatches } from '../src/core/ui-behavior-definition';
import { resolveUiControllerProject } from '../src/core/ui-controller-project';
import { inspectUiBehaviorBindings, resolveUiBehaviorEventSource, uiBehaviorEventBindings, uiComponentArguments, uiScriptBehaviorProblems } from '../src/core/ui-script-behaviors';
import { validateProject } from '../src/core/validate';

const widget = (id: string, kind: UiComponent['kind'], fields: Partial<UiComponent> = {}): UiComponent => ({ id, page: 'say', kind, text: '', x: 0, y: 0, width: 1, height: 1, ...fields });

function fixture() {
  const project = createProject('实例接线');
  const graph = createBlueprintGraph('function', '写标题');
  graph.id = 'set_caption';
  graph.exposedInputs.push({ id: 'target', name: '目标', direction: 'input', dataType: 'component', required: true }, { id: 'extra', name: '备选', direction: 'input', dataType: 'component', required: false, defaultValue: '' });
  project.blueprints = [graph];
  setUiBehaviorDefinition(project, graph.id, true);
  graph.componentDefinition!.targets = { target: 'text' };
  graph.componentDefinition!.events = [{ id: 'click', event: 'click', entryNodeId: graph.nodes[0].id }];
  const first = widget('first', 'panel', { objectRoot: true }), second = widget('second', 'panel', { objectRoot: true });
  const source = widget('source', 'panel', { objectRoot: true }), click = widget('click', 'button', { objectId: source.id });
  const left = widget('left', 'text', { objectId: first.id, name: '内容' }), right = widget('right', 'text', { objectId: second.id, name: '内容' });
  const attach = (target: UiComponent): UiScriptBehavior => ({ version: 2 as const, id: 'on_click', definition: true, graphId: graph.id, event: 'click', sourceId: source.id, inputs: { target: { source: 'component', componentId: target.id } } });
  first.scriptBehaviors = [attach(left)]; second.scriptBehaviors = [attach(right)];
  const page = [first, second, source, click, left, right]; project.ui.components = page;
  return { project, graph, first, second, source, click, left, right, page };
}

test('ordinary functions opt in explicitly; removing a live definition never silently destroys wires', () => {
  const { project, graph, first, second } = fixture();
  const plain = createBlueprintGraph('function', graph.name);
  project.blueprints.push(plain);
  assert.deepEqual(uiBehaviorDefinitions(project), [graph]);
  assert.throws(() => setUiBehaviorDefinition(project, graph.id, false), /挂载/);
  delete first.scriptBehaviors; delete second.scriptBehaviors;
  assert.throws(() => setUiBehaviorDefinition(project, graph.id, false), /目标类型/);
  delete graph.componentDefinition!.targets; delete graph.componentDefinition!.events; setUiBehaviorDefinition(project, graph.id, false);
  assert.deepEqual(uiBehaviorDefinitions(project), []);
  graph.kind = 'effect'; assert.throws(() => setUiBehaviorDefinition(project, graph.id, true), /普通函数/);
  assert.equal(graph.componentDefinition, undefined);
  plain.timelineComponent = true; assert.throws(() => setUiBehaviorDefinition(project, plain.id, true), /普通函数/);
});

test('a single event reaches distinct instances and binds their stable component ids, not names or emitters', () => {
  const { project, page, click, graph, first, second, left, right } = fixture();
  const listeners = uiBehaviorEventBindings(project, page, 'click', click.id);
  assert.deepEqual(listeners.map(binding => binding.host.id), [first.id, second.id]);
  for (const [index, { behavior, host, source }] of listeners.entries()) {
    assert.equal(source.id, click.id);
    assert.equal(uiComponentArguments(graph, behavior, host.id, {}, { parameter: () => undefined }).target, [left.id, right.id][index]);
  }
  assert.deepEqual(uiBehaviorEventBindings(project, page, 'click', left.id), []);
  const script = createBlueprintGraph('function', '同名脚本'); script.nodes = [];
  script.script = { language: 'vns-ts', version: 2, source: 'function caption(target: component): void { setText(target, "新文字"); }' };
  Object.assign(script, behaviorScriptPins(compileBehaviorScript(script.script.source, { version: 2 })));
  project.blueprints.push(script); setUiBehaviorDefinition(project, script.id, true);
  second.scriptBehaviors![0].graphId = script.id;
  assert.deepEqual(inspectUiBehaviorBindings(project, page).bindings.map(binding => binding.graph.id), [graph.id, script.id]);
});

test('no ambiguous or cross-page fallback; repeated owners, duplicate instances and wrong capabilities are rejected', () => {
  const { project, page, first, second, source, click, left } = fixture();
  const instance = first.scriptBehaviors![0];
  page.push(widget('second_click', 'button', { objectId: source.id }));
  assert.equal(resolveUiBehaviorEventSource(page, first, instance), undefined);
  instance.sourceId = click.id;
  assert.equal(resolveUiBehaviorEventSource(page, first, instance)?.id, click.id);
  instance.inputs.target = { source: 'component', componentId: click.id };
  assert.match(uiScriptBehaviorProblems(project, first, page).join('；'), /类型不匹配/);
  left.page = 'main'; instance.inputs.target = { source: 'component', componentId: left.id };
  assert.match(uiScriptBehaviorProblems(project, first, page).join('；'), /当前页面/);
  left.page = 'say'; first.scriptBehaviors!.push(structuredClone(instance));
  assert.match(uiScriptBehaviorProblems(project, first, page).join('；'), /标识重复/);
  first.scriptBehaviors!.pop(); second.repeat = { source: 'history' }; first.parentId = second.id;
  assert.match(uiScriptBehaviorProblems(project, first, page).join('；'), /不能挂在按数据重复/);
});

test('missing definition remains editable and reconnects by id; typed stage display is not an ordinary panel', () => {
  const { project, graph, first, page } = fixture();
  const stored = structuredClone(first.scriptBehaviors);
  project.blueprints = [];
  assert.deepEqual(inspectUiBehaviorBindings(project, page).bindings, []);
  assert.match(uiScriptBehaviorProblems(project, first, page).join('；'), /set_caption.*重新连接/);
  project.blueprints.push(graph); assert.deepEqual(uiScriptBehaviorProblems(project, first, page), []);
  assert.deepEqual(first.scriptBehaviors, stored);
  graph.componentDefinition!.targets!.typo = 'text'; assert.match(uiBehaviorDefinitionProblem(graph)!, /typo/);
  assert.deepEqual(inspectUiBehaviorBindings(project, page).bindings, []);
  const stage = widget('stage', 'panel', { objectId: first.id, stageDisplay: { version: 1, fit: 'contain' } });
  assert.equal(uiBehaviorTargetMatches(stage, 'stageDisplay'), true); assert.equal(uiBehaviorTargetMatches(first, 'panel'), false); assert.equal(uiBehaviorTargetMatches(stage, 'panel'), false);
});

test('typed page-view bindings validate the authored target and render its projected kind', () => {
  const project = createProject('系统区域联动');
  const graph = createBlueprintGraph('function', '选项区域');
  graph.nodes = [];
  graph.exposedInputs = [blueprintPin('view', '显示面板', 'input', 'component')];
  graph.componentDefinition = { version: 2, routes: { view: { kind: 'view', view: 'choiceList' } }, targets: { view: 'panel' } };
  project.blueprints.push(graph);
  const panel = widget('choice_view', 'panel', { page: 'choice' });
  const owner = widget('choice_logic', 'panel', { page: 'choice', objectRoot: true, scriptBehaviors: [
    { version: 2 as const, id: 'choice_bind', graphId: graph.id, event: 'show', definition: true, inputs: { view: { source: 'component', componentId: panel.id } } },
  ] });
  project.ui.components = [owner, panel];
  const playback = resolveUiControllerProject(project);
  assert.deepEqual(playback.diagnostics, []);
  assert.equal(panel.kind, 'panel');
  assert.equal(playback.project.ui.components.find(part => part.id === panel.id)?.kind, 'choiceList');
  assert.deepEqual(inspectUiBehaviorBindings(project, project.ui.components).problems, []);
  assert.deepEqual(inspectUiBehaviorBindings(playback.project, playback.project.ui.components).problems, []);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);

  panel.kind = 'choiceList';
  assert.match(inspectUiBehaviorBindings(project, project.ui.components).problems[0].message, /显示面板.*类型不匹配/);
  assert.ok(validateProject(project).some(issue => issue.code === 'ui.controller.route'));
});
