import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { createProject, effectiveUiComponents, projectSchema, type Project, type StageViewport, type UiComponent } from '../src/core/model';
import { projectReferences } from '../src/core/project-references';
import { hasStageViewport, setStageViewport, setStageViewportObject, stageViewport, stageViewportMapping, stageViewportProblems } from '../src/core/stage-viewport';
import { hideInheritedUiObject, removeUiObject, removeUiObjects, restoreInheritedUiObject } from '../src/core/ui-hierarchy-edit';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';
import { createStageViewportRuntime } from '../src/runtime/stage-viewport-runtime';
import { adopt, expectCandidate, install, packageSource, pageProject, sayControls, sayPage } from './helpers/extension-packages';

function object(id: string, extra: Partial<UiComponent> = {}): UiComponent {
  return { id, name: id, objectRoot: true, kind: 'panel', page: 'say', text: '', x: 0, y: 0, width: 1, height: 1, ...extra };
}

function fixture(): Project {
  const project = createProject('对象舞台');
  project.width = 1000;
  project.height = 500;
  project.ui.components = [object('outer', { name: '舞台外框', x: .1, y: .1, width: .6, height: .8 }),
    object('stage', { name: '主舞台区域', parentId: 'outer', x: .2, y: .25, width: .5, height: .5 }),
    object('separate', { name: '独立对象', x: .7, y: .6, width: .2, height: .3 })];
  setStageViewportObject(project, 'stage');
  return project;
}

function regionEquals(actual: StageViewport, expected: Pick<StageViewport, 'x' | 'y' | 'width' | 'height'>): void {
  for (const property of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(actual[property] - expected[property]) < 1e-10, `${property}: ${actual[property]} != ${expected[property]}`);
}

test('舞台对象跟随父子布局与尺寸，读取不回写数值快照，编译和预览使用相同区域', () => {
  const project = fixture(), before = structuredClone(project);
  regionEquals(stageViewport(project), { x: .22, y: .3, width: .3, height: .4 });
  assert.equal(project.schemaVersion, 13);
  assert.deepEqual(stageViewportProblems(project), []);
  assert.deepEqual(project, before);
  const originalRuntime = createStageViewportRuntime(project);
  assert.match(originalRuntime, /zoom=0\.3/);
  assert.match(originalRuntime, /xysize=\(300, 150\), clipping=True/);
  project.ui.components[0].x = .2;
  project.ui.components[0].width = .8;
  project.ui.components[1].width = .25;
  regionEquals(stageViewport(project), { x: .36, y: .3, width: .2, height: .4 });
  assert.deepEqual(project.ui.pages!.say!.stageViewport, before.ui.pages!.say!.stageViewport);
  assert.equal(stageViewportMapping(project).viewport.width, 200);
  assert.match(createStageViewportRuntime(project), /zoom=0\.2/);
  assert.notEqual(createStageViewportRuntime(project), originalRuntime);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(problem => problem.severity === 'error'), []);
  assert.match(compiled.files['game/options.rpy'], /zoom=0\.2/);
});

test('舞台引用使用对象的完整布局，包含内边距、排列、缩放及任意独立对象', () => {
  const project = fixture();
  project.ui.components = [object('outer', { x: .1, y: .1, width: .8, height: .8,
    layout: { version: 1, flow: 'horizontal', paddingLeft: 20, paddingRight: 20, paddingTop: 10, paddingBottom: 10 } }),
  object('spacer', { parentId: 'outer', width: .25, height: .5 }),
  object('stage', { parentId: 'outer', width: .5, height: .5 }), object('separate', { x: .7, y: .6, width: .2, height: .3 })];
  regionEquals(stageViewport(project), { x: .31, y: .12, width: .38, height: .38 });
  project.ui.components[0].layout!.scaleX = 1.5;
  project.ui.components[0].layout!.scaleY = .5;
  regionEquals(stageViewport(project), { x: .415, y: .11, width: .57, height: .19 });
  setStageViewportObject(project, 'separate');
  regionEquals(stageViewport(project), { x: .7, y: .6, width: .2, height: .3 });
});

test('解除对象引用固定当前计算区域，之后移动原对象不改变舞台', () => {
  const project = fixture();
  project.ui.components[0].x = .2;
  const current = stageViewport(project);
  setStageViewportObject(project);
  const { objectId, ...saved } = current;
  assert.equal(objectId, 'stage');
  assert.deepEqual(project.ui.pages!.say!.stageViewport, saved);
  project.ui.components[0].x = .8;
  assert.deepEqual(stageViewport(project), saved);
  assert.deepEqual(stageViewportProblems(project), []);
  removeUiObject(project, 'outer');
  assert.deepEqual(project.ui.components.map(component => component.id), ['separate']);
});

test('旧数值区域与全屏保持原格式和读取行为，不会自动转换成对象引用', () => {
  const project = createProject(), initial = structuredClone(project);
  assert.equal(hasStageViewport(project), false);
  assert.deepEqual(stageViewport(project), { x: 0, y: 0, width: 1, height: 1, fit: 'contain' });
  assert.deepEqual(project, initial);
  const region: StageViewport = { x: -.1, y: .2, width: 1.2, height: .5, fit: 'cover' };
  setStageViewport(project, region);
  const saved = structuredClone(project);
  assert.deepEqual(stageViewport(project), region);
  assert.deepEqual(stageViewportProblems(project), []);
  setStageViewportObject(project);
  assert.deepEqual(project, saved);
  assert.equal(project.schemaVersion, Math.max(initial.schemaVersion, 5));
});

test('目标缺失、跨页、非空对象、零尺寸、旋转和滚动均有定位诊断且阻止编译', () => {
  const cases: [string, (project: Project) => void, RegExp][] = [
    ['missing', project => { project.ui.components = project.ui.components.filter(component => component.id !== 'stage'); }, /已不存在|被隐藏/],
    ['page', project => { project.ui.components[1].page = 'main'; }, /当前对话页/],
    ['component', project => { delete project.ui.components[1].objectRoot; }, /需要引用空对象/],
    ['zero', project => { project.ui.components[0].width = 0; }, /为零/],
    ['rotated', project => { project.ui.components[0].layout = { version: 1, rotation: 15, scaleX: 2 }; }, /旋转或斜切/],
    ['scroll', project => { project.ui.components[0].layout = { version: 1, scroll: 'horizontal' }; }, /不跟随滚动/],
    ['parent', project => { project.ui.components[1].parentId = 'missing'; }, /层级无效/],
  ];
  for (const [name, change, expected] of cases) {
    const project = fixture(), saved = structuredClone(project.ui.pages!.say!.stageViewport);
    change(project);
    const problems = stageViewportProblems(project);
    assert.equal(problems.length, 1, name);
    assert.equal(problems[0].severity, 'error', name);
    assert.match(problems[0].message, expected, name);
    assert.equal(problems[0].ui?.page, 'say');
    assert.deepEqual(stageViewport(project), saved, name);
    assert.ok(validateProject(project).some(problem => problem.code === 'ui.stageViewport.object'), name);
    assert.deepEqual(compileProject(project).files, {}, name);
  }
});

test('无效对象不能新建引用，失败时不更改区域或工程格式', () => {
  const project = fixture();
  for (const target of ['missing', 'outer']) {
    project.ui.components[0].height = 0;
    const before = structuredClone(project);
    assert.throws(() => setStageViewportObject(project, target), /已不存在|为零/);
    assert.deepEqual(project, before);
  }
});

test('舞台诊断静态识别布局参数、界面动画与蓝图写入，不执行行为脚本', () => {
  const project = fixture();
  project.ui.components[0].propertyControls = { x: { mode: 'follow', parameterId: 'offset' } };
  assert.ok(stageViewportProblems(project).some(problem => /参数动态控制/.test(problem.message)));
  delete project.ui.components[0].propertyControls;
  project.ui.animations = [{ id: 'motion', name: '移动舞台', pageId: 'ui:say', duration: 1,
    tracks: [{ id: 'track', componentId: 'stage', property: 'x', keys: [{ id: 'key', time: 1, value: .4, easing: 'linear' }] }] }];
  assert.ok(stageViewportProblems(project).some(problem => /移动舞台.*运行时变形/.test(problem.message)));
  project.ui.animations = [];
  const write = blueprintNodeDefaults('setUiProperty');
  write.properties = { componentId: 'outer', property: 'width', value: .9 };
  project.blueprints = [{ id: 'layout_graph', name: '移动布局', kind: 'ui', uiPageId: 'ui:say', nodes: [write], links: [], exposedInputs: [], exposedOutputs: [] }];
  assert.ok(stageViewportProblems(project).some(problem => /移动布局.*舞台外框/.test(problem.message)));
  write.properties.property = 'opacity';
  project.ui.components[0].propertyControls = { opacity: { mode: 'follow', parameterId: 'alpha' } };
  assert.deepEqual(stageViewportProblems(project), []);
});

test('排列中的兄弟对象尺寸也影响舞台位置，绑定它时必须提示动态布局', () => {
  const project = fixture();
  project.ui.components[0].layout = { version: 1, flow: 'horizontal' };
  project.ui.components.splice(1, 0, object('spacer', { parentId: 'outer', width: .1, propertyControls: { width: { mode: 'follow', parameterId: 'gap' } } }));
  assert.ok(stageViewportProblems(project).some(problem => /spacer.*参数动态控制/.test(problem.message)));
});

test('派生方案沿用舞台对象引用并按本方案对象覆盖计算，显式全屏和恢复继承仍可用', () => {
  const project = fixture(), base = stageViewport(project);
  project.ui.instances = [{ id: 'child', name: '另一种布局', components: [{ ...project.ui.components[0], x: .3 }] }];
  project.ui.activeInstanceId = 'child';
  regionEquals(stageViewport(project), { x: .42, y: .3, width: .3, height: .4 });
  assert.equal(project.ui.instances[0].pages, undefined);
  setStageViewport(project, null);
  assert.equal(hasStageViewport(project), false);
  setStageViewport(project, undefined);
  assert.equal(stageViewport(project).objectId, 'stage');
  project.ui.activeInstanceId = undefined;
  assert.deepEqual(stageViewport(project), base);
});

test('删除舞台目标、祖先或批量混选均原子阻止，删除无关对象仍允许', () => {
  for (const selection of [['stage'], ['outer'], ['separate', 'outer']]) {
    const project = fixture(), before = structuredClone(project);
    assert.throws(() => removeUiObjects(project, selection), /演出区域.*主舞台区域.*更换目标或解除引用/);
    assert.deepEqual(project, before);
  }
  const project = fixture();
  removeUiObject(project, 'separate');
  assert.deepEqual(project.ui.components.map(component => component.id), ['outer', 'stage']);
});

test('隐藏继承对象或删除其他方案仍引用的目标受保护，恢复等价对象覆盖仍允许', () => {
  const project = fixture();
  project.ui.instances = [{ id: 'child', name: '另一种布局', components: [] }];
  project.ui.activeInstanceId = 'child';
  const before = structuredClone(project);
  assert.throws(() => hideInheritedUiObject(project, 'outer'), /另一种布局.*演出区域/);
  assert.deepEqual(project, before);
  assert.throws(() => removeUiObject(project, 'outer'), /另一种布局.*演出区域/);
  assert.deepEqual(project, before);
  project.ui.instances[0].components = [{ ...project.ui.components[1], x: .4 }];
  restoreInheritedUiObject(project, 'stage');
  assert.deepEqual(project.ui.instances[0].components, []);
  const local = stageViewport(project);
  setStageViewport(project, { ...local });
  project.ui.activeInstanceId = undefined;
  setStageViewport(project, undefined);
  const onlyChild = structuredClone(project);
  assert.throws(() => removeUiObject(project, 'outer'), /另一种布局.*演出区域/);
  assert.deepEqual(project, onlyChild);
});

test('对话页分享复制对象与舞台引用并统一改号，接收方编辑后仍跟随对象', () => {
  const sourceProject = pageProject([...sayControls(), object('stage', { name: '包内主舞台', x: .1, y: .15, width: .6, height: .5 })], project => setStageViewportObject(project, 'stage'));
  const source = packageSource('sample.objectstage', '1.0.0', sourceProject, [sayPage()]);
  let target = createProject('接收作品');
  target.ui.components.push(object('stage', { page: 'main', name: '已有同号对象' }));
  target.schemaVersion = 13;
  target = adopt(expectCandidate(install(target, source)), source.manifest.id, 'say_page');
  const imported = effectiveUiComponents(target.ui).find(component => component.name === '包内主舞台')!;
  assert.ok(imported);
  assert.notEqual(imported.id, 'stage');
  assert.equal(stageViewport(target).objectId, imported.id);
  assert.ok(projectReferences(target).some(reference => reference.kind === 'component' && reference.role === 'use' && reference.id === imported.id && reference.path.includes('stageViewport')));
  assert.deepEqual(stageViewportProblems(target), []);
  imported.x = .25;
  regionEquals(stageViewport(target), { x: .25, y: .15, width: .6, height: .5 });
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(target)));
  assert.equal(stageViewport(reopened).objectId, imported.id);
  regionEquals(stageViewport(reopened), { x: .25, y: .15, width: .6, height: .5 });
});
