import assert from 'node:assert/strict';
import test from 'node:test';
import type { UiScriptBehavior } from '../src/core/behavior-script-schema';
import { createBlueprintGraph } from '../src/core/blueprint';
import { countStaleComponentInputValues, inspectComponentFieldRemoval, removeComponentField, removeStaleComponentInputValues } from '../src/core/component-v2-authoring';
import { componentFieldPinType } from '../src/core/component-v2-contract';
import { extensionManifestSchema } from '../src/core/extension-state';
import { gameRuntimeBehaviorDispatch } from '../src/core/game-runtime-dispatch';
import type { GameRuntimeObject } from '../src/core/game-runtime-schema';
import { createProject, type ComponentField, type Project } from '../src/core/model';
import { gameRuntimeProjectFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { stageObjectProblems } from '../src/core/stage-object-validation';
import { setUiBehaviorDefinition } from '../src/core/ui-behavior-definition';
import { inspectUiBehaviorBindings } from '../src/core/ui-script-behaviors';
import { createVisualObject } from '../src/core/visual-object';

function runtimeFixture() {
  const project = createProject('共享组件宿主');
  project.schemaVersion = gameRuntimeProjectFormat;
  const graph = createBlueprintGraph('function', '共享组件');
  graph.componentDefinition = { version: 2 };
  project.blueprints = [graph];
  const behavior: UiScriptBehavior = { id: 'shared_mount', graphId: graph.id, version: 2, definition: true, event: 'show', inputs: {} };
  const session: GameRuntimeObject = { id: 'session', name: '会话', components: [{ id: behavior.id, behavior }] };
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '游戏运行', objects: [session] };
  return { project, graph, session, behavior };
}

function sharedHosts(field: ComponentField = { type: 'asset', assetKind: 'image' }) {
  const { project, graph, session, behavior } = runtimeFixture();
  graph.componentDefinition = { version: 2, fields: { content: field }, events: [{ id: 'shown', event: 'show', entryNodeId: graph.nodes[0].id }] };
  graph.exposedInputs = [{ id: 'content', name: '内容', direction: 'input', dataType: componentFieldPinType(field), required: true }];
  project.variables = [
    { id: 'picture', name: '图片', type: 'asset', assetKind: 'image', initial: '', persistent: false },
    { id: 'cover', name: '封面', type: 'asset', initial: '', persistent: false },
    { id: 'sound', name: '声音', type: 'asset', assetKind: 'audio', initial: '', persistent: false },
    { id: 'movie', name: '影片', type: 'asset', assetKind: 'video', initial: '', persistent: false },
    { id: 'title', name: '标题', type: 'string', initial: '', persistent: false },
    { id: 'row', name: '本行对白', type: 'string', source: 'historyDialogue', initial: '', persistent: false },
  ];
  const pageMount = structuredClone(behavior), stageMount = structuredClone(behavior);
  project.ui.components = [{ id: 'owner', page: 'say', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1, scriptBehaviors: [pageMount] }];
  project.ui.customPages = [{ id: 'play', name: '游戏页', modal: true, components: [] }];
  const runner = createBlueprintGraph('minigame', '独立小游戏');
  project.blueprints.push(runner);
  project.scenes[0].entryActions = [{ ...createVisualObject('solid'), instanceId: 'marker', name: '路标' }];
  project.minigames = [{ id: 'pilot', name: '试点', mode: 'blueprint', blueprintId: runner.id, uiPageId: 'play',
    stageObjects: [{ target: { kind: 'visual', instanceId: 'marker' }, components: [stageMount] }] }];
  const bind = (parameterId: string) => {
    for (const mount of [pageMount, stageMount, behavior]) mount.inputs.content = { source: 'parameter', parameterId };
  };
  return { project, graph, session, behavior, field, bind };
}

test('同标识的页面、舞台、停用常驻挂载分别计入删除计划，常驻输入变化使旧确认失效', () => {
  const { project, graph, session, behavior, bind } = sharedHosts();
  bind('picture');
  session.enabled = false;
  const original = inspectComponentFieldRemoval(project, graph.id, 'content');
  assert.equal(original.mounts.length, 3);
  assert.ok(original.mounts.includes(behavior));
  behavior.inputs.content = { source: 'parameter', parameterId: 'cover' };
  assert.throws(() => mutateProject(project, draft => removeComponentField(draft, graph.id, 'content', original.confirmationKey)), /用法已变化/);
  const plan = inspectComponentFieldRemoval(project, graph.id, 'content');
  const next = mutateProject(project, draft => removeComponentField(draft, graph.id, 'content', plan.confirmationKey));
  assert.deepEqual(next.ui.components[0].scriptBehaviors![0].inputs, {});
  assert.deepEqual(next.minigames[0].stageObjects![0].components[0].inputs, {});
  assert.deepEqual(next.gameRuntime!.objects[0].components[0].behavior!.inputs, {});
  assert.deepEqual(behavior.inputs.content, { source: 'parameter', parameterId: 'cover' });
  assert.equal(graph.exposedInputs.length, 1);
});

test('清理过期输入涵盖停用组件和停用行为，保留有效输入、其他定义和内置设置', () => {
  const { project, graph, session, behavior } = runtimeFixture();
  const other = createBlueprintGraph('function', '其他组件');
  other.componentDefinition = { version: 2 };
  project.blueprints.push(other);
  behavior.inputs = { kept: { source: 'constant', value: 1 }, retired: { source: 'constant', value: 2 } };
  session.components.push(
    { id: 'paused', enabled: false, behavior: { ...structuredClone(behavior), id: 'paused' } },
    { id: 'unrelated', behavior: { ...structuredClone(behavior), id: 'unrelated', graphId: other.id } },
    { id: 'audio', builtin: { type: 'audioSettings', version: 1, fields: { musicVolume: { source: 'constant', value: .5 } } } },
  );
  behavior.enabled = false;
  assert.equal(countStaleComponentInputValues(project, graph.id, ['kept']), 2);
  const next = mutateProject(project, draft => {
    assert.equal(removeStaleComponentInputValues(draft, graph.id, ['kept']), 2);
  });
  const components = next.gameRuntime!.objects[0].components;
  for (const component of components.slice(0, 2)) assert.deepEqual(component.behavior!.inputs, { kept: behavior.inputs.kept });
  assert.deepEqual(components.slice(2), session.components.slice(2));
  assert.equal(countStaleComponentInputValues(next, graph.id, ['kept']), 0);
  assert.equal(countStaleComponentInputValues(project, graph.id, ['kept']), 2);
});

test('只有常驻对象挂载时仍保护定义，停用不能代替解除挂载', () => {
  const { project, graph, session, behavior } = runtimeFixture();
  const disable = () => setUiBehaviorDefinition(project, graph.id, false);
  assert.throws(disable, /常驻对象.*挂载/);
  session.enabled = false;
  session.components[0].enabled = false;
  behavior.enabled = false;
  assert.throws(disable, /常驻对象.*挂载/);
  assert.deepEqual(graph.componentDefinition, { version: 2 });
  session.components = [];
  disable();
  assert.equal(graph.componentDefinition, undefined);
});

test('扩展恢复快照阻止取消定义，但不参与编辑器的输入清理', () => {
  const { project, graph, bind } = sharedHosts();
  bind('picture');
  const components = project.ui.components;
  project.ui.components = [];
  project.minigames = [];
  delete project.gameRuntime;
  const manifest = extensionManifestSchema.parse({ format: 'vns-extension', formatVersion: 2, id: 'shared.hosts', name: '共享扩展', version: '1.0.0',
    author: '测试', license: '允许使用', description: '', dependencies: [], bindings: [], project: 'a'.repeat(64), files: [],
    provides: [{ id: 'source_page', kind: 'page', name: '来源页面', slot: 'say' }] });
  project.extensions = { formatVersion: 2, adoptions: [], installed: [{ id: manifest.id, name: manifest.name, version: manifest.version, manifest,
    bindings: {}, idMap: { source_page: 'source_page' }, resources: [{ id: 'source_page', projectId: 'source_page', name: '来源页面', baselineVersion: manifest.version,
      kind: 'page', slot: 'say', baseline: { components, settings: { layout: 'custom' } } }] }] };
  const before = structuredClone(project.extensions);
  assert.equal(removeStaleComponentInputValues(project, graph.id, []), 0);
  assert.throws(() => setUiBehaviorDefinition(project, graph.id, false), /扩展记录.*挂载/);
  assert.deepEqual(project.extensions, before);
});

function hostProblems(project: Project) {
  const messages = (issues: readonly { message: string }[]) => issues.map(issue => issue.message).join('\n');
  return {
    page: messages(inspectUiBehaviorBindings(project, project.ui.components).problems),
    stage: messages(stageObjectProblems(project)),
    runtime: messages(gameRuntimeBehaviorDispatch(project).problems),
  };
}

test('三类宿主接受同类素材参数，未声明类别的参数默认为图片，未限制的字段接受任意素材参数', () => {
  const { project, field, bind } = sharedHosts();
  for (const [parameterId, kind] of [['picture', 'image'], ['cover', 'image'], ['sound', 'audio'], ['movie', 'video'], ['movie', undefined]] as const) {
    field.assetKind = kind;
    bind(parameterId);
    const page = inspectUiBehaviorBindings(project, project.ui.components), runtime = gameRuntimeBehaviorDispatch(project);
    assert.deepEqual(page.problems, []);
    assert.equal(page.bindings.length, 1);
    assert.deepEqual(stageObjectProblems(project), []);
    assert.deepEqual(runtime.problems, []);
    assert.equal(runtime.entries.get('show:')?.length, 1);
  }
});

test('素材参数类别不符时三类宿主均拒绝，页面和常驻对象不生成事件绑定', () => {
  const { project, field, bind } = sharedHosts();
  for (const [parameterId, kind] of [['sound', 'image'], ['cover', 'audio'], ['picture', 'video'], ['movie', 'font'], ['picture', 'spine']] as const) {
    field.assetKind = kind;
    bind(parameterId);
    for (const message of Object.values(hostProblems(project))) assert.match(message, /内容.*素材参数的素材类型与字段不一致/);
    assert.equal(inspectUiBehaviorBindings(project, project.ui.components).bindings.length, 0);
    assert.equal(gameRuntimeBehaviorDispatch(project).entries.size, 0);
  }
});

test('传值时区分素材和文字，保留本行数据的宿主诊断和作品变量引用要求', () => {
  const asset = sharedHosts({ type: 'asset' });
  for (const parameterId of ['title', 'missing']) {
    asset.bind(parameterId);
    for (const message of Object.values(hostProblems(asset.project))) assert.match(message, /参数来源不存在/);
  }
  const text = sharedHosts({ type: 'string' });
  text.bind('picture');
  for (const message of Object.values(hostProblems(text.project))) assert.match(message, /类型不符/);
  text.bind('row');
  const problems = hostProblems(text.project);
  assert.match(problems.page, /本行对白.*重复的面板/);
  assert.match(problems.stage, /舞台不可读取的本行数据/);
  const reference = sharedHosts({ type: 'variable', variableType: 'string' });
  reference.bind('title');
  for (const message of Object.values(hostProblems(reference.project))) assert.match(message, /作品变量字段需要选择变量引用/);
});
