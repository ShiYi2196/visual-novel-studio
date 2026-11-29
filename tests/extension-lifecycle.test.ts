import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { extensionPageSlots, projectExtensionsSchema } from '../src/core/extension-state';
import { compareExtensionVersions, extensionResourceModified, parseExtensionManifest, planExtension, type ExtensionSource } from '../src/core/extensions';
import { isExtensionMediaPath, packageContents } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { assetFiles, createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import type { ComponentEvent } from '../src/core/component-v2-schema';
import { componentV2ProjectFormat } from '../src/core/project-format';
import { projectGraphs } from '../src/core/project-resources';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { applyTextScript } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { adopt, bundledSource, control, expectCandidate, graphOf, install, numberInput, numberOutput, packageSource, pageProject, restore, sayControls, sayPage, sha256 } from './helpers/extension-packages';

const pageBody = (project: Project) => {
  const body = project.ui.components.find(component => component.name === '扩展正文');
  assert.ok(body, '扩展静态正文控件不存在');
  return body;
};
/** Adds a blueprint that returns its input unchanged. */
const echoGraph = (project: Project, id = 'check', name = '检定') => graphOf(project, id, name,
  [{ id: `${id}_start`, type: 'event' }, { id: `${id}_in`, type: 'getInput', properties: { inputId: 'score' } }, { id: `${id}_out`, type: 'setOutput', properties: { outputId: 'result' } }],
  [[`${id}_start`, 'exec', `${id}_out`, 'exec_in'], [`${id}_in`, 'value', `${id}_out`, 'value']],
  { exposedInputs: [numberInput('score', '属性值')], exposedOutputs: [numberOutput('result', '差值')] });
const offersGraph = (id = 'check', name = '检定') => ({ kind: 'blueprint' as const, id, name });
const toolPackage = (id: string, version: string, options: Parameters<typeof packageSource>[4] = {}, name = '检定') => {
  const project = createProject('工具');
  echoGraph(project, 'check', name);
  return packageSource(id, version, project, [offersGraph('check', name)], options);
};
const componentPackage = (version: string, minimum = 0, messages = ['finished', 'changed'], events: ComponentEvent[] = [{ id: 'shown', event: 'show', entryNodeId: 'timer_start' }]) => {
  const project = createProject('组件扩展');
  project.schemaVersion = componentV2ProjectFormat;
  const entries = events.flatMap(event => event.entryNodeId ? [event.entryNodeId] : []);
  const graph = graphOf(project, 'timer_component', '计时器', entries.map(id => ({ id, type: 'event' as const })), [], { exposedInputs: [numberInput('duration', '时长')] });
  graph.componentDefinition = {
    version: 2,
    fields: { duration: { type: 'number', min: minimum, defaultValue: 5 } },
    events,
    state: [{ id: 'remaining', name: '剩余秒数', type: 'number', initial: 5 }],
    messages: messages.map(name => ({ name, payloadType: 'number' as const })),
    capabilities: { emits: messages },
  };
  for (const node of graph.nodes) synchronizeBlueprintNodeValuePins(project, graph, node);
  return packageSource('sample.component-v2', version, project, [{ kind: 'component', id: graph.id, name: graph.name }]);
};
const problemsOf = (source: ExtensionSource) => packageContents(source).problems.join('\n');
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);

test('manifest parsing rejects unknown fields, unsafe files and the first format; the project schema validates extension state', () => {
  const valid = { format: 'vns-extension', formatVersion: 2, id: 'example.package', name: '示例', version: '1.0.0', author: '作者', license: '许可', description: '', dependencies: [], bindings: [],
    provides: [offersGraph()], project: sha256('project'), files: [{ path: 'assets/frame.png', sha256: sha256('frame') }] };
  assert.equal(parseExtensionManifest(valid).id, 'example.package');
  assert.throws(() => parseExtensionManifest({ ...valid, futureField: true }), /无效|不兼容/);
  assert.throws(() => parseExtensionManifest({ ...valid, formatVersion: 1, resources: [] }), /早期开发版/);
  for (const path of ['../outside.png', '/etc/frame.png', 'C:/frame.png', 'assets\\frame.png', 'assets/con.png', 'assets/frame.png ']) {
    assert.throws(() => parseExtensionManifest({ ...valid, files: [{ path, sha256: sha256('a') }] }), /相对路径/, path);
  }
  for (const path of ['scripts/run.rpy', 'tools/run.exe', 'assets/frame.PNG']) assert.throws(() => parseExtensionManifest({ ...valid, files: [{ path, sha256: sha256('a') }] }), /只能携带/, path);
  assert.throws(() => parseExtensionManifest({ ...valid, provides: [offersGraph(), offersGraph()] }), /编号重复/);
  assert.throws(() => parseExtensionManifest({ ...valid, dependencies: [{ id: valid.id, version: '1.0.0' }] }), /依赖自己/);
  assert.equal(compareExtensionVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareExtensionVersions('1.0.0', '1.0.1'), -1);

  const project = createProject();
  project.extensions = { formatVersion: 2, installed: [], adoptions: [] };
  assert.equal(projectSchema.safeParse(project).success, false);
  project.schemaVersion = 4;
  assert.equal(projectSchema.safeParse(project).success, true);
  const invalid = structuredClone(project);
  invalid.extensions!.formatVersion = 3 as 2;
  assert.equal(projectExtensionsSchema.safeParse(invalid.extensions).success, false);
  assert.equal(projectSchema.safeParse(invalid).success, false);
});

test('v2 components install as a component, preview capabilities, and protect mounted and stage instances from breaking updates', () => {
  const source = componentPackage('1.0.0');
  assert.deepEqual(source.manifest.provides, [{ kind: 'component', id: 'timer_component', name: '计时器' }]);
  assert.deepEqual(packageContents(source).problems, []);
  const first = install(createProject(), source);
  assert.match(first.impacts.join('\n'), /组件“计时器”声明的能力：发出消息“finished”、发出消息“changed”/);
  const project = expectCandidate(first), definition = project.extensions!.installed[0].resources.find(resource => resource.kind === 'blueprint' && resource.baseline.componentDefinition);
  assert.ok(definition?.kind === 'blueprint');
  const stageProject = structuredClone(project);
  const mounted = control('timer_host', 'main', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'timer_instance', graphId: definition.projectId, definition: true, version: 2, event: 'show', inputs: { duration: { source: 'constant', value: 5 } } }] });
  project.ui.components.push(mounted);
  const breaking = componentPackage('2.0.0', 1);
  const refused = install(project, breaking);
  assert.equal(refused.canApply, false);
  assert.match(refused.problems.join('\n'), /自定义组件“计时器”的接口已经改变，仍被.*使用/);

  stageProject.minigames = [{ id: 'mini', name: '小游戏', mode: 'blueprint', blueprintId: 'main', uiPageId: 'mini_page', stageObjects: [{
    target: { kind: 'visual', instanceId: 'visual_one' }, components: [{ id: 'stage_timer', graphId: definition.projectId, definition: true, version: 2, event: 'show', inputs: {} }],
  }] }];
  const stageRefused = install(stageProject, breaking);
  assert.equal(stageRefused.canApply, false);
  assert.match(stageRefused.problems.join('\n'), /自定义组件“计时器”的接口已经改变，仍被.*舞台组件.*使用/);
});

test('packaging validates v2 component event pins only in the selected resource closure', () => {
  const selectedSource = componentPackage('1.0.0');
  const selectedGraph = projectGraphs(selectedSource.project).find(graph => graph.id === 'timer_component');
  assert.ok(selectedGraph);
  const selectedEntry = selectedGraph.nodes.find(node => node.type === 'event');
  assert.ok(selectedEntry);
  selectedEntry.pins = selectedEntry.pins.filter(pin => pin.id !== 'source');
  assert.match(problemsOf(selectedSource), /组件事件入口的输出连接点与事件定义不一致/);

  const unselectedSource = componentPackage('1.0.0');
  const unselectedGraph = graphOf(unselectedSource.project, 'unused_component', '未选中的组件', [{ id: 'unused_start', type: 'event' }]);
  const unusedDefinition = structuredClone(projectGraphs(unselectedSource.project).find(graph => graph.id === 'timer_component')!.componentDefinition!);
  if (unusedDefinition.version !== 2) throw new Error('测试组件定义应为第二版。');
  unusedDefinition.events![0].entryNodeId = 'unused_start';
  unselectedGraph.componentDefinition = unusedDefinition;
  assert.deepEqual(packageContents(unselectedSource).problems, []);
});

test('reordering component events is a breaking change for mounted instances', () => {
  const events = [
    { id: 'shown', event: 'show' as const, entryNodeId: 'timer_start' },
    { id: 'hidden', event: 'hide' as const, entryNodeId: 'timer_hide' },
  ];
  const first = install(createProject(), componentPackage('1.0.0', 0, ['finished', 'changed'], events));
  const project = expectCandidate(first), definition = project.extensions!.installed[0].resources.find(resource => resource.kind === 'blueprint' && resource.baseline.componentDefinition);
  assert.ok(definition?.kind === 'blueprint');
  project.ui.components.push(control('timer_host', 'main', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'timer_instance', graphId: definition.projectId, definition: true, version: 2, event: 'show', inputs: { duration: { source: 'constant', value: 5 } } }] }));
  const reordered = componentPackage('2.0.0', 0, ['finished', 'changed'], [...events].reverse());
  const result = install(project, reordered);
  assert.equal(result.canApply, false);
  assert.match(result.problems.join('\n'), /接口已经改变/);
});

test('reinstalling identical content is a no-op and generated resource identifiers stay stable', () => {
  const original = createProject();
  const source = packageSource('sample.tools', '1.0.0', pageProject(sayControls(), project => { echoGraph(project); }), [sayPage(), offersGraph()]);
  const installed = expectCandidate(install(original, source));
  assert.equal(original.extensions, undefined);
  assert.equal(installed.schemaVersion, 4);
  const second = install(installed, source);
  assert.equal(second.canApply, true, second.problems.join('；'));
  assert.equal(second.changed, false);
  assert.equal(second.candidate, installed);
  assert.equal(installed.extensions?.installed.length, 1);
  const resourceIds = installed.extensions!.installed[0].idMap;
  assert.deepEqual(expectCandidate(install(createProject(), source)).extensions!.installed[0].idMap, resourceIds);
  // Adding does not change the page in use.
  assert.deepEqual(installed.ui, original.ui);
  assert.deepEqual(errors(installed), errors(original));
});

test('a package reads a work parameter only through an explicit, compatible binding', () => {
  const project = createProject();
  project.variables = [
    { id: 'renamed_score', name: '玩家改过的属性名', type: 'number', initial: 4, persistent: false },
    { id: 'device_score', name: '属性值', type: 'number', initial: 0, persistent: true },
    { id: 'text_score', name: '文本属性', type: 'string', initial: '', persistent: false },
  ];
  const reading = (write = false) => {
    const content = createProject('读取参数');
    content.variables = [{ id: 'score_source', name: '检定属性', type: 'number', initial: 0, persistent: false }];
    graphOf(content, 'check', '检定', [{ id: 'start', type: 'event' }, { id: 'read', type: 'getVariable', properties: { scope: 'project', variableId: 'score_source' } },
      { id: 'out', type: 'setOutput', properties: { outputId: 'result' } }, ...(write ? [{ id: 'write', type: 'setVariable' as const, properties: { scope: 'project', variableId: 'score_source' } }] : [])],
      [['start', 'exec', 'out', 'exec_in'], ['read', 'value', 'out', 'value']], { exposedOutputs: [numberOutput('result', '差值')] });
    return content;
  };
  const binding = { id: 'score_source', name: '检定属性', type: 'number' as const, access: 'read' as const };
  const source = packageSource('sample.bound', '1.0.0', reading(), [offersGraph()], { bindings: [binding] });
  assert.equal(install(project, source, { bindings: { score_source: 'text_score' } }).canApply, false);
  const device = expectCandidate(install(project, source, { bindings: { score_source: 'device_score' } }));
  assert.equal(projectGraphs(device).find(item => item.name === '检定')!.nodes.find(node => node.type === 'getVariable')?.properties.scope, 'player');
  assert.match(install(project, source).problems.join(), /请为“检定属性”选择/);
  // A request the editor could not have meant is answered in plain words, not with the validator's own report.
  assert.deepEqual(install(project, source, { bindings: { score_source: '' } }).problems, ['这项扩展操作的内容不完整或无效，请返回后重新选择。']);
  assert.equal(project.extensions, undefined);
  const result = expectCandidate(install(project, source, { bindings: { score_source: 'renamed_score' } }));
  const graph = projectGraphs(result).find(item => item.name === '检定')!;
  assert.equal(graph.nodes.find(node => node.type === 'getVariable')?.properties.variableId, 'renamed_score');
  assert.equal(result.variables.length, 3, 'the package brings no parameters of its own');

  assert.match(problemsOf(packageSource('sample.undeclared', '1.0.0', reading(), [offersGraph()])), /声明它由使用扩展的作品提供/);
  assert.match(problemsOf(packageSource('sample.writing', '1.0.0', reading(true), [offersGraph()], { bindings: [binding] })), /改写/);
  assert.match(problemsOf(packageSource('sample.mistyped', '1.0.0', reading(), [offersGraph()], { bindings: [{ ...binding, type: 'string' }] })), /需要是文字参数/);
});

test('page edits survive an update on the old baseline until the user explicitly takes incoming content', () => {
  const first = packageSource('sample.pages', '1.0.0', pageProject(sayControls('v1')), [sayPage()]);
  let project = expectCandidate(install(createProject(), first));
  project = adopt(project, first.manifest.id, 'say_page');
  assert.equal(extensionResourceModified(project, first.manifest.id, 'say_page'), false);
  pageBody(project).text = '本地改稿';
  assert.equal(extensionResourceModified(project, first.manifest.id, 'say_page'), true);

  const second = packageSource(first.manifest.id, '2.0.0', pageProject(sayControls('v2')), [sayPage()]);
  const update = expectCandidate(install(project, second));
  const retained = update.extensions!.installed[0].resources.find(resource => resource.id === 'say_page')!;
  assert.equal(retained.baselineVersion, '1.0.0');
  assert.deepEqual(retained.attribution, { name: first.manifest.name, author: '测试', license: '允许使用' });
  assert.equal(pageBody(update).text, '本地改稿');
  assert.equal(update.extensions!.installed[0].manifest.version, '2.0.0');

  const replaced = expectCandidate(install(update, second, { useIncoming: ['say_page'] }));
  assert.equal(replaced.extensions!.installed[0].resources.find(resource => resource.id === 'say_page')?.baselineVersion, '2.0.0');
  assert.equal(pageBody(replaced).text, 'v2');
  // An untouched page simply follows the package.
  const untouched = expectCandidate(install(adopt(expectCandidate(install(createProject(), first)), first.manifest.id, 'say_page'), second));
  assert.equal(pageBody(untouched).text, 'v2');
  assert.match(install(replaced, first).problems.join(), /降级/);
});

test('restoring an adopted page returns the previous controls and page settings exactly and keeps local edits for later', () => {
  const source = packageSource('sample.restore', '1.0.0', pageProject(sayControls('扩展'), content => {
    content.assets.push({ id: 'paper', name: '纸纹', kind: 'image', path: 'assets/paper.png' });
    content.ui.pages!.say = { layout: 'custom', backgroundId: 'paper', showQuickMenu: false, appearance: { fontSize: 40 } };
  }), [sayPage()]);
  let project = createProject();
  project.ui.components.push(control('old_dialogue', 'say', 'text', { binding: 'dialogue', text: '原页面' }), control('title', 'main', 'text', { text: '标题' }));
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: true, appearance: { fontSize: 31 } }, main: { layout: 'custom' } };
  const before = structuredClone(project.ui);
  project = adopt(expectCandidate(install(project, source)), source.manifest.id, 'say_page');
  const paper = project.assets.find(asset => asset.name === '纸纹')!;
  assert.deepEqual(project.ui.pages!.say, { layout: 'custom', backgroundId: paper.id, showQuickMenu: false, appearance: { fontSize: 40 } });
  assert.deepEqual(project.ui.pages!.main, before.pages!.main);
  assert.equal(project.ui.components.some(component => component.id === 'old_dialogue'), false);
  pageBody(project).text = '扩展本地修改';
  project.ui.pages!.say!.appearance = { fontSize: 44 };

  project = restore(project, source.manifest.id, 'say_page');
  assert.deepEqual(project.ui, before);
  const record = project.extensions!.installed[0].resources.find(resource => resource.id === 'say_page');
  assert.equal(record?.kind === 'page' && record.local?.components.find(component => component.name === '扩展正文')?.text, '扩展本地修改');
  assert.equal(record?.kind === 'page' && record.local?.settings.appearance?.fontSize, 44);
  assert.equal(project.extensions!.adoptions.length, 0);
  project = adopt(project, source.manifest.id, 'say_page');
  assert.equal(pageBody(project).text, '扩展本地修改');
  assert.equal(project.ui.pages!.say!.appearance?.fontSize, 44);
});

test('dependencies require exact installed versions and prevent removing a required package', () => {
  const base = toolPackage('sample.base', '1.0.0');
  let withBase = expectCandidate(install(createProject(), base));
  const consumer = toolPackage('sample.consumer', '1.0.0', { dependencies: [{ id: 'sample.base', version: '1.0.0' }] }, '依赖检验');
  assert.match(install(createProject(), consumer).problems.join(), /依赖未满足/);
  withBase = expectCandidate(install(withBase, consumer));
  const blocked = planExtension(withBase, { kind: 'remove', packageId: 'sample.base' });
  assert.equal(blocked.canApply, false);
  assert.match(blocked.problems.join(' '), /依赖/);
  assert.equal(install(withBase, toolPackage('sample.other', '1.0.0', { dependencies: [{ id: 'sample.base', version: '2.0.0' }] }, '另一检定')).canApply, false);
});

test('a blueprint in use blocks removal, and removing leaves nothing behind', () => {
  const source = toolPackage('sample.remove', '1.0.0');
  const original = createProject();
  let project = expectCandidate(install(original, source));
  const graph = projectGraphs(project).find(item => item.name === '检定')!;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  if (passage.kind === 'passage') passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: graph.id, inputs: { score: 3 } });
  assert.match(planExtension(project, { kind: 'remove', packageId: 'sample.remove' }).problems.join(), /仍被/);
  if (passage.kind === 'passage') passage.lines[0].actions = [];
  project = expectCandidate(planExtension(project, { kind: 'remove', packageId: 'sample.remove' }));
  assert.deepEqual({ ...project, schemaVersion: original.schemaVersion }, original);
  // A name already taken in the work stops the package before anything is added.
  const taken = createProject();
  echoGraph(taken, 'own', '检定');
  assert.match(install(taken, source).problems.join(), /已被其他蓝图使用/);
});

const batchPackageId = 'sample.batch-removal';
const batchNames = { batch_caller: '扩展调用方甲', batch_callee: '扩展被调用方乙', batch_survivor: '扩展保留蓝图' } as const;
type BatchGraphId = keyof typeof batchNames;
const batchCaller = 'batch_caller', batchCallee = 'batch_callee', batchSurvivor = 'batch_survivor';
const batchRemove = { kind: 'remove' as const, packageId: batchPackageId };
function batchSource(version: string, order: BatchGraphId[], references: Partial<Record<BatchGraphId, BatchGraphId>> = {}, type: 'callFunction' | 'waitTask' = 'callFunction') {
  const project = createProject('蓝图引用批处理');
  for (const id of order) {
    const entryId = `${id}_start`, callId = `${id}_reference`, target = references[id];
    graphOf(project, id, batchNames[id], [{ id: entryId, type: 'event' }, ...(target ? [{ id: callId, type, properties: { graphId: target } }] : [])],
      target ? [[entryId, 'exec', callId, 'exec_in']] : []);
  }
  synchronizeBlueprintSignatures(project);
  return packageSource(batchPackageId, version, project, order.map(id => offersGraph(id, batchNames[id])));
}

test('upgrading and removing unused interdependent graphs does not depend on their manifest order', () => {
  for (const order of [[batchCaller, batchCallee], [batchCallee, batchCaller]] satisfies BatchGraphId[][]) {
    const work = createProject(), source = batchSource('1.0.0', order, { [batchCaller]: batchCallee });
    const installed = expectCandidate(install(work, source)), before = structuredClone(installed);
    const upgraded = expectCandidate(install(installed, batchSource('2.0.0', [batchSurvivor])));
    assert.deepEqual(projectGraphs(upgraded).map(graph => graph.name), [batchNames[batchSurvivor]]);
    assert.deepEqual(upgraded.extensions!.installed[0].resources.map(resource => resource.id), [batchSurvivor]);
    const removed = expectCandidate(planExtension(installed, batchRemove));
    assert.deepEqual({ ...removed, schemaVersion: work.schemaVersion }, work);
    assert.deepEqual(installed, before);
  }
});

test('mutual output contracts do not pin either blueprint when the entire cycle leaves', () => {
  const source = batchSource('1.0.0', [batchCaller, batchCallee], { [batchCaller]: batchCallee, [batchCallee]: batchCaller }, 'waitTask');
  const work = createProject(), installed = expectCandidate(install(work, source));
  assert.deepEqual(errors(installed), errors(work));
  assert.deepEqual(projectGraphs(expectCandidate(planExtension(installed, batchRemove))), []);
  const upgraded = expectCandidate(install(installed, batchSource('2.0.0', [batchSurvivor])));
  assert.deepEqual(projectGraphs(upgraded).map(graph => graph.name), [batchNames[batchSurvivor]]);
});

test('a previously installed internal call cycle can be removed or upgraded away', () => {
  const source = batchSource('1.0.0', [batchCaller, batchCallee], { [batchCaller]: batchCallee });
  const installed = expectCandidate(install(createProject(), source));
  const record = installed.extensions!.installed[0], helper = projectGraphs(installed).find(graph => graph.id === record.idMap[batchCallee])!;
  const call = blueprintNodeDefaults('callFunction');
  call.properties.graphId = record.idMap[batchCaller];
  helper.nodes.push(call);
  helper.links.push({ id: 'legacy_recursion', fromNodeId: helper.nodes[0].id, fromPinId: 'exec', toNodeId: call.id, toPinId: 'exec_in' });
  synchronizeBlueprintSignatures(installed);
  const savedBaseline = record.resources.find(resource => resource.id === batchCallee);
  assert.ok(savedBaseline?.kind === 'blueprint');
  savedBaseline.baseline = structuredClone(projectGraphs(installed).find(graph => graph.id === helper.id)!);
  assert.equal(projectSchema.safeParse(installed).success, true);
  assert.match(errors(installed).join(), /存在循环调用/);

  const removed = expectCandidate(planExtension(installed, batchRemove));
  const upgraded = expectCandidate(install(installed, batchSource('2.0.0', [batchSurvivor])));
  assert.deepEqual(projectGraphs(removed), []);
  assert.deepEqual(projectGraphs(upgraded).map(graph => graph.name), [batchNames[batchSurvivor]]);
  assert.deepEqual(errors(removed), []);
  assert.deepEqual(errors(upgraded), []);
});

test('replacing a caller can remove its old dependency, but a retained local edit still blocks the batch', () => {
  const source = batchSource('1.0.0', [batchCallee, batchCaller], { [batchCaller]: batchCallee });
  const update = batchSource('2.0.0', [batchCaller]);
  const installed = expectCandidate(install(createProject(), source)), ids = installed.extensions!.installed[0].idMap;
  const onlyCaller = (project: Project) => assert.deepEqual(projectGraphs(project).map(graph => graph.id), [ids[batchCaller]]);
  onlyCaller(expectCandidate(install(installed, update)));
  installed.blueprints.find(graph => graph.id === ids[batchCaller])!.nodes[0].x += 32;
  const before = structuredClone(installed), refused = install(installed, update);
  assert.equal(refused.canApply, false);
  assert.equal(refused.candidate, undefined);
  assert.match(refused.problems.join(), /蓝图仍被“扩展调用方甲/);
  assert.deepEqual(installed, before);
  onlyCaller(expectCandidate(install(installed, update, { useIncoming: [batchCaller] })));
});

test('the caller and callee of an internally changed signature can be upgraded together', () => {
  const references = { [batchCaller]: batchCallee } as const, order = [batchCaller, batchCallee] satisfies BatchGraphId[];
  const installed = expectCandidate(install(createProject(), batchSource('1.0.0', order, references)));
  const update = batchSource('2.0.0', [...order].reverse(), references);
  projectGraphs(update.project).find(graph => graph.id === batchCallee)!.exposedInputs.push(numberInput('factor', '倍率', 1));
  synchronizeBlueprintSignatures(update.project);
  const refreshed = packageSource(batchPackageId, '2.0.0', update.project, update.manifest.provides);
  const candidate = expectCandidate(install(installed, refreshed));
  const caller = projectGraphs(candidate).find(graph => graph.name === batchNames[batchCaller])!;
  assert.ok(caller.nodes.find(node => node.type === 'callFunction')?.pins.some(pin => pin.id === 'arg_factor' && pin.defaultValue === 1));
  const callee = projectGraphs(installed).find(graph => graph.name === batchNames[batchCallee])!;
  graphOf(installed, 'outside_call', '作品自己的蓝图', [{ id: 'outside_entry', type: 'event' }, { id: 'outside_call_node', type: 'callFunction', properties: { graphId: callee.id } }],
    [['outside_entry', 'exec', 'outside_call_node', 'exec_in']]);
  const refused = install(installed, refreshed);
  assert.equal(refused.canApply, false);
  assert.match(refused.problems.join(), /蓝图仍被“作品自己的蓝图/);
});

test('retained outside callers in blueprints or text drafts block both batch operations', () => {
  const source = batchSource('1.0.0', [batchCaller, batchCallee], { [batchCaller]: batchCallee });
  const update = batchSource('2.0.0', [batchSurvivor]);
  const installed = expectCandidate(install(createProject(), source)), id = installed.extensions!.installed[0].idMap[batchCallee], name = batchNames[batchCallee];
  for (const kind of ['blueprint', 'command', 'draft-name', 'draft-id'] as const) {
    const work = structuredClone(installed);
    if (kind === 'blueprint' || kind === 'command') graphOf(work, 'outside_caller', '作品保留的调用方', [{ id: 'outside_start', type: 'event' },
      kind === 'blueprint' ? { id: 'outside_reference', type: 'callFunction', properties: { graphId: id } } : { id: 'outside_reference', type: 'sceneAction', properties: { command: '@' + name } },
    ], [['outside_start', 'exec', 'outside_reference', 'exec_in']]);
    else {
      work.scriptText = { format: 'vns-text-1', content: `# 段落：草稿\n@${kind === 'draft-name' ? name : `${name}【${id}】`}\n旁白：继续` };
      const draft = applyTextScript(work, work.scriptText.content);
      assert.deepEqual(draft.issues, [], kind);
      assert.ok(draft.project.nodes.some(node => node.kind === 'passage' && node.lines.some(line => line.actions.some(action => action.kind === 'blueprint' && action.blueprintId === id))), kind);
    }
    const before = structuredClone(work);
    for (const refused of [planExtension(work, batchRemove), install(work, update)]) {
      assert.equal(refused.canApply, false, kind);
      assert.equal(refused.candidate, undefined, kind);
      assert.match(refused.problems.join(), /蓝图仍被/, kind);
    }
    assert.deepEqual(work, before, kind);
  }
});

test('detaching an adopted page preserves its content as project data and records attribution', () => {
  const source = packageSource('sample.detach', '1.0.0', pageProject(sayControls('独立内容')), [sayPage()]);
  let project = adopt(expectCandidate(install(createProject(), source)), source.manifest.id, 'say_page');
  const retainedText = pageBody(project).text;
  project = expectCandidate(planExtension(project, { kind: 'detach', packageId: source.manifest.id }));
  assert.equal(project.extensions!.installed.length, 0);
  assert.equal(project.extensions!.adoptions.length, 0);
  assert.ok(project.extensions!.credits?.some(credit => credit.id === source.manifest.id));
  assert.equal(pageBody(project).text, retainedText);
  assert.ok(project.ui.instances?.some(instance => instance.name.includes('采用前')));
});

test('detaching still preserves the extension layout after its adopted scheme was deleted', () => {
  const source = packageSource('sample.deleted-scheme', '1.0.0', pageProject(sayControls('保留的扩展布局')), [sayPage()]);
  let project = createProject();
  project.ui.instances = [{ id: 'removed_scheme', name: '即将删除', components: [] }];
  project.ui.activeInstanceId = 'removed_scheme';
  project = adopt(expectCandidate(install(project, source)), source.manifest.id, 'say_page');

  project.ui.instances = [];
  delete project.ui.activeInstanceId;
  project = expectCandidate(planExtension(project, { kind: 'detach', packageId: source.manifest.id }));

  assert.equal(project.extensions?.installed.length, 0);
  assert.equal(project.extensions?.adoptions.length, 0);
  assert.ok(project.ui.instances?.some(instance => instance.components.some(component => component.name === '扩展正文' && component.text === '保留的扩展布局')));
  assert.ok(project.extensions?.credits?.some(credit => credit.id === source.manifest.id));
});

test('a package can offer several pages for one slot, each from one of its interface schemes', () => {
  const content = (first: string, second: string) => pageProject(sayControls(first), project => {
    project.ui.instances = [{ id: 'alternate', name: '另一套', hiddenComponentIds: ['note', 'body'],
      components: [control('alternate_note', 'say', 'text', { name: '扩展正文', text: second }), control('alternate_body', 'say', 'text', { binding: 'dialogue', y: 0.7 })] }];
  });
  const offered = [sayPage('page_a', '候选 A'), sayPage('page_b', '候选 B', 'alternate')];
  const first = packageSource('sample.same-slot', '1.0.0', content('第一版候选 A', '第一版候选 B'), offered);
  let project = adopt(expectCandidate(install(createProject(), first)), first.manifest.id, 'page_b');
  assert.equal(pageBody(project).text, '第一版候选 B');

  project = expectCandidate(install(project, packageSource(first.manifest.id, '2.0.0', content('新版候选 A', '新版候选 B'), offered)));
  assert.equal(pageBody(project).text, '新版候选 B');
  assert.deepEqual(project.extensions!.adoptions.map(item => item.resourceId), ['page_b']);
  assert.deepEqual(project.extensions!.installed[0].resources.map(item => item.id), ['page_a', 'page_b']);
  project = adopt(project, first.manifest.id, 'page_a');
  assert.equal(pageBody(project).text, '新版候选 A');
  assert.deepEqual(project.extensions!.adoptions.map(item => item.resourceId), ['page_a']);
});

test('the bundled attribute check runs in the preview and returns its outputs', () => {
  const project = expectCandidate(install(createProject(), bundledSource('studio.attribute-check')));
  const graph = projectGraphs(project).find(item => item.name === '属性检定')!, context = previewActionContext(project);
  const runner = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: graph.id, inputs: { score: 9, difficulty: 7 } }], context);
  for (let step = runner.iterator.next(); !step.done; step = runner.iterator.next()) assert.fail(`预演不应请求交互：${step.value.kind}`);
  assert.equal(context.incomplete, false);
  assert.equal(runner.failed(), false);
  assert.deepEqual(runner.outputs(graph.id), { margin: 2, passed: true });
});

test('every page an author lays out can be offered, adopted and restored', () => {
  // Three pages cannot work without the control that carries their content.
  const needed: Partial<Record<UiComponent['page'], UiComponent[]>> = {
    say: [control('content', 'say', 'text', { binding: 'dialogue' })], choice: [control('content', 'choice', 'choiceList')],
    messageBox: [control('content', 'messageBox', 'text', { binding: 'confirmation' }), control('yes', 'messageBox', 'button', { text: '确定', action: 'confirmYes' }), control('no', 'messageBox', 'button', { text: '取消', action: 'confirmNo' })],
  };
  assert.equal(extensionPageSlots.includes('chapterTitle'), false);
  assert.ok(extensionPageSlots.length >= 17);
  for (const slot of extensionPageSlots) {
    const controls = [...needed[slot] ?? [], control('label', slot, 'text', { text: '页面标题', y: 0.4 })];
    const source = packageSource(`sample.slot-${slot.toLowerCase()}`, '1.0.0', pageProject(controls), [{ kind: 'page', id: 'page', name: `${slot} 页`, slot }]);
    assert.deepEqual(packageContents(source).problems, [], slot);
    const original = createProject(), installed = expectCandidate(install(original, source));
    const adopted = adopt(installed, source.manifest.id, 'page');
    assert.deepEqual(visiblePage(adopted, 'base', slot).components.map(component => component.text), controls.map(component => component.text), slot);
    assert.equal(visiblePage(adopted, 'base', slot).settings.layout, 'custom', slot);
    assert.deepEqual(errors(adopted), errors(original), slot);
    assert.deepEqual(restore(adopted, source.manifest.id, 'page').ui, original.ui, slot);
  }
});

test('images, fonts, sounds and called blueprints come along with the page that uses them, once', () => {
  const content = pageProject([
    control('frame_view', 'say', 'image', { assetId: 'frame' }), control('body', 'say', 'text', { binding: 'dialogue', style: { fontAssetId: 'kai' } }),
    control('skip', 'say', 'button', { text: '快进', action: 'blueprint', blueprintId: 'notice', hoverSoundId: 'tick', skin: { idle: 'frame', hover: 'glow' } }),
    control('logo', 'main', 'image', { assetId: 'frame' }),
  ], project => {
    project.assets = [
      { id: 'frame', name: '边框', kind: 'image', category: 'ui', path: 'assets/界面/frame.png', width: 64, height: 32, sourcePath: 'D:/private/frame.png' },
      { id: 'glow', name: '高亮', kind: 'image', path: 'assets/glow.webp' }, { id: 'kai', name: '楷体', kind: 'font', path: 'assets/kai.ttf' },
      { id: 'tick', name: '滴答', kind: 'audio', path: 'assets/tick.ogg' }, { id: 'unused', name: '没用到', kind: 'image', path: 'assets/unused.png' },
      { id: 'hero', name: '骨骼', kind: 'spine', path: 'assets/hero/skeleton.json', spine: { version: '4.2.0', atlasPath: 'assets/hero/skeleton.atlas', pages: [{ name: 'page_0.png', path: 'assets/hero/page_0.png', width: 8, height: 8 }],
        animations: [{ name: 'idle', duration: 1 }], skins: ['default'], bounds: { x: 0, y: 0, width: 8, height: 8 } } },
    ];
    project.ui.components.push(control('mascot', 'main', 'spine', { assetId: 'hero' }));
    graphOf(project, 'notice', '提示', [{ id: 'notice_start', type: 'event' }, { id: 'notice_play', type: 'playSound', properties: { assetId: 'tick' } }, { id: 'notice_call', type: 'callFunction', properties: { graphId: 'inner' } }],
      [['notice_start', 'exec', 'notice_play', 'exec_in'], ['notice_play', 'exec_out', 'notice_call', 'exec_in']]);
    graphOf(project, 'inner', '内部步骤', [{ id: 'inner_start', type: 'event' }]);
    graphOf(project, 'spare', '没用到的蓝图', [{ id: 'spare_start', type: 'event' }]);
  });
  const source = packageSource('sample.media', '1.0.0', content, [sayPage('talk', '带图对话'), { kind: 'page', id: 'title', name: '标题', slot: 'main' }]);
  const plan = install(createProject(), source), project = expectCandidate(plan);
  const byName = (name: string) => project.assets.find(asset => asset.name === name);
  assert.deepEqual(project.assets.map(asset => asset.name).sort(), ['楷体', '滴答', '边框', '骨骼', '高亮'].sort());
  assert.deepEqual(projectGraphs(project).map(graph => graph.name).sort(), ['内部步骤', '提示']);
  assert.match(plan.impacts.join('\n'), /随内容加入 5 项素材/);
  const frame = byName('边框')!;
  assert.deepEqual(frame, { id: frame.id, name: '边框', kind: 'image', category: 'ui', path: `vns-extension-media/${sha256('sample.media/assets/界面/frame.png')}.png`, width: 64, height: 32 });
  assert.ok(project.assets.flatMap(assetFiles).every(isExtensionMediaPath));
  assert.equal(byName('骨骼')!.spine!.pages[0].path, `vns-extension-media/${sha256('sample.media/assets/hero/page_0.png')}.png`);
  assert.equal(byName('骨骼')!.spine!.pages[0].name, 'page_0.png', 'the atlas still names its page');

  const adopted = adopt(adopt(project, source.manifest.id, 'talk'), source.manifest.id, 'title');
  const skip = adopted.ui.components.find(component => component.text === '快进')!, notice = projectGraphs(adopted).find(graph => graph.name === '提示')!;
  assert.equal(skip.blueprintId, notice.id);
  assert.deepEqual(skip.skin, { idle: frame.id, hover: byName('高亮')!.id });
  assert.equal(skip.hoverSoundId, byName('滴答')!.id);
  assert.equal(notice.nodes.find(node => node.type === 'playSound')!.properties.assetId, byName('滴答')!.id);
  assert.equal(notice.nodes.find(node => node.type === 'callFunction')!.properties.graphId, projectGraphs(adopted).find(graph => graph.name === '内部步骤')!.id);
  assert.deepEqual(adopted.ui.components.filter(component => component.kind === 'image').map(component => component.assetId), [frame.id, frame.id]);
  assert.deepEqual(errors(adopted), []);
  // Nothing the package's own project called things survives as an identity in the work.
  const identities = new Set(['frame', 'frame_view', 'glow', 'kai', 'tick', 'hero', 'notice', 'inner', 'body', 'skip', 'logo', 'mascot', 'notice_start', 'notice_play', 'notice_call', 'inner_start']);
  const { extensions: _records, ...live } = adopted;
  JSON.stringify(live, (_key, value) => { if (typeof value === 'string') assert.equal(identities.has(value), false, value); return value; });

  assert.match(planExtension(adopted, { kind: 'remove', packageId: source.manifest.id }).problems.join(), /正在提供/);
  const removed = expectCandidate(planExtension(restore(restore(adopted, source.manifest.id, 'talk'), source.manifest.id, 'title'), { kind: 'remove', packageId: source.manifest.id }));
  assert.deepEqual(removed.assets, []);
  assert.deepEqual(projectGraphs(removed), []);
  const kept = expectCandidate(planExtension(adopted, { kind: 'detach', packageId: source.manifest.id }));
  assert.equal(kept.assets.length, 5);
  assert.ok(kept.extensions!.credits![0].resourceIds.includes(frame.id));
});

test('a package that cannot be carried whole is refused with the reason', () => {
  const page = (setup: (project: Project) => void, controls = sayControls()) => packageSource('sample.refused', '1.0.0', pageProject(controls, setup), [sayPage()]);
  const graph = (nodes: Parameters<typeof graphOf>[3], setup: (project: Project) => void = () => undefined) => {
    const project = createProject('蓝图');
    setup(project);
    graphOf(project, 'check', '检定', [{ id: 'start', type: 'event' }, ...nodes]);
    return packageSource('sample.refused', '1.0.0', project, [offersGraph()]);
  };
  const hero = (project: Project) => { project.characters.push({ id: 'hero', name: '主角', color: '#ffffff', expressions: [] }); };
  const cases: [string, ExtensionSource, RegExp][] = [
    // What a page's own event graphs may and may not take along is in extension-page-logic.test.ts.
    ['a blueprint of the work listening to a control of the page', page(project => { graphOf(project, 'listener', '点击时', [{ id: 'click', type: 'eventClick', properties: { componentId: 'note' } }], [], { kind: 'ui' }); }), /事件写在蓝图“点击时”里.*这一页的事件图/],
    ['a called blueprint that acts on a control', page(project => { graphOf(project, 'act', '改文字', [{ id: 'act_start', type: 'event' }, { id: 'set', type: 'setUiProperty', properties: { componentId: 'note' } }]); },
      [...sayControls(), control('go', 'say', 'button', { action: 'blueprint', blueprintId: 'act' })]), /会操作界面控件/],
    ['a required input the system cannot supply', page(project => { project.ui.pageInterfaces = { 'ui:say': { version: 1, inputs: [{ id: 'who', name: '谁', direction: 'input', dataType: 'string', required: true }], outputs: [] } }; }), /输入“谁”是必填参数.*默认值/],
    ['a native layout', page(project => { project.ui.pages = {}; }), /原生布局/],
    ['a parameter the manifest does not declare', page(project => { project.variables.push({ id: 'flag', name: '旗标', type: 'boolean', initial: false, persistent: false }); },
      [...sayControls(), control('mark', 'say', 'text', { visibleWhen: { kind: 'compare', variableId: 'flag', operator: 'eq', value: true } })]), /使用了参数“旗标”/],
    ['a scheme the package does not have', packageSource('sample.refused', '1.0.0', pageProject(sayControls()), [sayPage('say_page', '测试对话页', 'missing')]), /界面方案不存在/],
    ['a character', graph([{ id: 'show', type: 'showCharacter', properties: { characterId: 'hero' } }], hero), /不能携带角色/],
    ['a character inside a saved stage command', graph([{ id: 'saved', type: 'savedAction', properties: { action: JSON.stringify({ kind: 'hide', characterId: 'hero', transition: 'none' }) } }], hero), /不能携带角色/],
    ['a script', graph([{ id: 'play', type: 'playSound', properties: { assetId: 'code' } }], project => { project.assets.push({ id: 'code', name: '脚本', kind: 'script', path: 'scripts/code.rpy' }); }), /不能携带脚本/],
    ['a text command', graph([{ id: 'command', type: 'sceneAction', properties: { command: '@背景：夜路' } }]), /文字指令节点/],
    ['a reference this version cannot follow', graph([{ id: 'odd', type: 'delay', properties: { futureTarget: 'backdrop' } }], project => { project.assets.push({ id: 'backdrop', name: '背景', kind: 'image', path: 'assets/backdrop.png' }); }), /认不出的引用（properties\.futureTarget：backdrop）/],
    ['a blueprint missing from the project', packageSource('sample.refused', '1.0.0', createProject(), [offersGraph()]), /找不到清单提供的蓝图/],
  ];
  for (const [name, source, expected] of cases) {
    assert.match(problemsOf(source), expected, name);
    const plan = install(createProject(), source);
    assert.equal(plan.canApply, false, name);
    assert.match(plan.problems.join('\n'), expected, name);
  }
  // A file the manifest does not vouch for, or one kept outside the package folder.
  const media = pageProject([control('frame_view', 'say', 'image', { assetId: 'frame' }), ...sayControls()], project => { project.assets.push({ id: 'frame', name: '边框', kind: 'image', path: 'assets/frame.png' }); });
  const listed = packageSource('sample.files', '1.0.0', media, [sayPage()]);
  assert.match(problemsOf({ ...listed, manifest: { ...listed.manifest, files: [] } }), /清单缺少素材“边框”的文件校验值/);
  media.assets[0].externalPath = 'D:/elsewhere/frame.png';
  assert.match(problemsOf(packageSource('sample.files', '1.0.0', media, [sayPage()])), /引用了扩展文件夹之外的文件/);
});

test('a blueprint that only acts on a page from elsewhere does not stop the page being offered', () => {
  const source = packageSource('sample.actor', '1.0.0', pageProject(sayControls(), project => {
    graphOf(project, 'act', '改文字', [{ id: 'act_start', type: 'event' }, { id: 'set', type: 'setUiProperty', properties: { componentId: 'note' } }]);
  }), [sayPage()]);
  assert.deepEqual(packageContents(source).problems, []);
  assert.deepEqual(projectGraphs(expectCandidate(install(createProject(), source))), [], 'the work keeps its own logic; the page comes without it');
  assert.match(problemsOf({ ...source, manifest: { ...source.manifest, provides: [...source.manifest.provides, offersGraph('act', '改文字')] } }), /会操作界面控件/);
});

test('adopting notes a different resolution and refuses a scheme that inherits settings the page cannot clear', () => {
  const content = pageProject(sayControls());
  content.width = 1920; content.height = 1080;
  const source = packageSource('sample.size', '1.0.0', content, [sayPage()]);
  assert.match(install(createProject(), source).impacts.join('\n'), /按 1920×1080 制作，本作品是 1280×720/);
  const same = createProject(); same.width = 1920; same.height = 1080;
  assert.doesNotMatch(install(same, source).impacts.join('\n'), /制作，本作品是/);

  let project = createProject();
  project.ui.pages = { say: { layout: 'native', showQuickMenu: false } };
  project.ui.instances = [{ id: 'night', name: '夜间方案', components: [] }];
  project.ui.activeInstanceId = 'night';
  project = expectCandidate(install(project, source));
  const blocked = planExtension(project, { kind: 'adopt', packageId: source.manifest.id, resourceId: 'say_page' });
  assert.match(blocked.problems.join(), /继承了对话页的背景或外观设置/);
  delete project.ui.activeInstanceId;
  assert.match(planExtension(project, { kind: 'adopt', packageId: source.manifest.id, resourceId: 'say_page' }).problems.join(), /也会改变继承此对话页的“夜间方案”/);
});
