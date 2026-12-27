import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, uiComponentSchema, type UiComponent } from '../src/core/model';
import { resolveUiLayout, uiGeometryContains } from '../src/core/ui-layout';
import { projectUiObjectComponents, uiObjectStateSources, uiVisualStateResolver } from '../src/core/ui-object-projection';
import { uiPropertyApplies } from '../src/core/ui-properties';
import { applyUiDesignProperty, readUiDesignProperty } from '../src/core/ui-design-properties';
import { pageAndBindingFormat, withAuthorWorkflowFormat, projectContentVersionProblem } from '../src/core/project-format';
import { uiInspectorSearchLabels } from '../src/core/ui-inspector-search';

function fixture() {
  const project = createProject('组件独立区域'); project.width = 1000; project.height = 600;
  project.ui.instances = []; project.ui.customPages = [];
  const base = { page: 'main', text: '', x: 0, y: 0, width: 1, height: 1 } as const;
  const owner: UiComponent = { ...base, id: 'owner', kind: 'panel', objectRoot: true, x: .1, y: .2, width: .5, height: .5, layout: { version: 1, paddingLeft: 50, flow: 'vertical', scroll: 'vertical' } };
  const click: UiComponent = { ...base, id: 'click', kind: 'button', objectId: owner.id, action: 'start', skin: { hideText: true }, style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', selectedBackground: '#00000000', disabledBackground: '#00000000', borderWidth: 0 } };
  const image: UiComponent = { ...base, id: 'image', kind: 'image', objectId: owner.id };
  project.ui.components = [owner, click, image];
  return { project, owner, click, image };
}

test('自定义点击区域不缩放同对象图像，跟随仍保留旧几何', () => {
  const { project, owner, click, image } = fixture();
  const old = resolveUiLayout(project.ui.components, project);
  assert.deepEqual(old.get(image.id)?.bounds, old.get(owner.id)?.bounds);
  click.region = { mode: 'custom', x: .25, y: .1, width: .5, height: .6 };
  let rows = resolveUiLayout(project.ui.components, project);
  assert.deepEqual(rows.get(click.id)?.bounds, { x: 225, y: 150, width: 250, height: 180 });
  assert.deepEqual(rows.get(image.id)?.bounds, old.get(owner.id)?.bounds);
  assert.equal(uiGeometryContains(rows.get(click.id)!, { x: 150, y: 200 }), false);
  assert.equal(uiGeometryContains(rows.get(click.id)!, { x: 300, y: 200 }), true);
  image.region = { mode: 'custom', x: -.1, y: .2, width: 1.2, height: .7 };
  rows = resolveUiLayout(project.ui.components, project);
  assert.deepEqual(rows.get(image.id)?.bounds, { x: 50, y: 180, width: 600, height: 210 });
  assert.equal(rows.get(owner.id)?.scrollMaximumY, 0);
  click.region.mode = 'owner';
  assert.deepEqual(resolveUiLayout(project.ui.components, project).get(click.id)?.bounds, old.get(owner.id)?.bounds);
  assert.equal(click.region.x, .25);
});

test('区域投影幂等且图像仍跟随点击组件状态，不修改持久化布局', () => {
  const { project, click, image } = fixture();
  image.region = { mode: 'custom', x: .1, y: .2, width: .8, height: .6 };
  const before = structuredClone(project.ui.components);
  const projected = projectUiObjectComponents(project.ui.components);
  assert.deepEqual(projectUiObjectComponents(projected), projected);
  assert.deepEqual(project.ui.components, before);
  const state = uiVisualStateResolver(new Map(projected.map(item => [item.id, item])), uiObjectStateSources(projected), item => item.id === click.id ? 'hover' : 'idle', () => true);
  assert.equal(state(projected.find(item => item.id === image.id)!), 'hover');
  assert.equal(image.width, 1);
});

test('区域字段可由设计属性与参数修改，限定对象成员且保留旧视觉值', () => {
  const { project, owner, click, image } = fixture();
  image.skin = { brightness: { idle: .4 } }; owner.style = { opacity: .5 };
  assert.equal(uiPropertyApplies(owner, 'regionWidth'), false);
  assert.equal(uiPropertyApplies(click, 'regionWidth'), true);
  applyUiDesignProperty(project, image, 'regionWidth', .7);
  assert.deepEqual(image.region, { mode: 'custom', x: 0, y: 0, width: .7, height: 1 });
  assert.equal(readUiDesignProperty(project, image, 'regionWidth').value, .7);
  assert.equal(uiComponentSchema.safeParse(image).success, true);
  assert.equal(image.skin.brightness!.idle, .4); assert.equal(owner.style.opacity, .5);
  assert.deepEqual(uiInspectorSearchLabels(project, owner, 'visibility'), []);
  assert.deepEqual(uiInspectorSearchLabels(project, click, 'visibility'), []);
  assert.equal(uiInspectorSearchLabels(project, image, 'appearance').includes('图片亮度 %'), false);
});

test('格式只在实际区域数据存在时提升，包含非活动方案、预制体与非法范围保护', () => {
  const { project, owner, image } = fixture();
  const oldFormat = pageAndBindingFormat(project);
  image.region = { mode: 'custom', x: 0, y: 0, width: .5, height: 1 };
  assert.equal(pageAndBindingFormat(project), 33);
  project.schemaVersion = oldFormat;
  assert.match(projectContentVersionProblem(project)!, /33/);
  const updated = withAuthorWorkflowFormat(project);
  assert.equal(updated.schemaVersion, 33); assert.equal(projectSchema.safeParse(updated).success, true);
  assert.equal(uiComponentSchema.safeParse({ ...owner, region: image.region }).success, false);
  assert.equal(uiComponentSchema.safeParse({ ...image, region: { ...image.region, width: -1 } }).success, false);
  assert.equal(uiComponentSchema.safeParse({ ...image, region: { ...image.region, x: Infinity } }).success, false);
  project.ui.components = [];
  project.ui.prefabs = [{ id: 'prefab', name: '区域预制体', version: 1, revision: 1, rootId: owner.id, components: [owner, image], exposed: [], graphs: [], animations: [], bindings: [] }];
  assert.equal(pageAndBindingFormat(project), 33);
});
