import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { createUiComponent, uiPaletteKinds } from '../src/core/ui-component-catalog';
import { addUiObjectComponent, addUiObjectStageDisplay, insertUiObject, uiObjectComponentOptions } from '../src/core/ui-objects';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { uiPropertyApplies, uiPropertyDefault, uiPropertyDefaults } from '../src/core/ui-properties';
import { createScreens } from '../src/runtime/screens';
import { refreshUnifiedImageContent } from '../scripts/lib/unified-image-content';

test('只提供图像，不再创建底板或为它执行隐式兼容转换', () => {
  const project = createProject();
  project.assets.push({ id: 'first', name: '不可自动采用', kind: 'image', path: 'assets/first.png' });
  const owner = insertUiObject(project, 'ui:main');
  assert.equal(uiPaletteKinds('main').includes('panel'), false);
  assert.equal(uiObjectComponentOptions(project, 'ui:main', owner.id).some(item => item.kind === 'panel'), false);
  assert.equal(uiObjectComponentOptions(project, 'ui:main', owner.id).find(item => item.kind === 'image')?.name, '图像');
  assert.equal(createUiComponent(project, 'main', 'image', 'new_image').assetId, undefined);
  const before = structuredClone(project);
  assert.throws(() => addUiObjectComponent(project, 'ui:main', owner.id, 'panel'), /已移除/);
  assert.deepEqual(project, before);
  assert.equal(projectSchema.parse(project).ui.components[0].kind, 'panel');
  assert.equal(projectDraftSchema.parse(project).ui.components[0].kind, 'panel');
  for (const key of ['background', 'borderWidth', 'radius'] as const) assert.equal(uiPropertyApplies(owner, key), false);
  assert.ok(addUiObjectStageDisplay(project, 'ui:main', owner.id).stageDisplay);
});

test('同一图像接收背景颜色与素材，按钮不再拆成底板和底图', () => {
  const project = createProject();
  const owner = insertUiObjectRecipe(project, 'ui:main', 'button', { assetId: 'picture', style: { background: '#123456', borderWidth: 3, radius: 18 } });
  const images = project.ui.components.filter(component => component.objectId === owner.id && component.kind === 'image');
  assert.equal(images.length, 1);
  assert.equal(images[0].name, '图像');
  assert.equal(images[0].assetId, 'picture');
  assert.equal(images[0].style?.borderWidth, 3);
  assert.equal(images[0].style?.radius, 18);
  assert.equal(project.ui.components.some(component => component.objectId && component.kind === 'panel'), false);
});

test('图像纯色及交互状态进入共享属性、蓝图赋值和原生绘制', () => {
  const project = createProject();
  const owner = insertUiObjectRecipe(project, 'ui:main', 'button', { style: { background: '#12345680', hoverBackground: '#abcdefff', borderWidth: 3, radius: 18 } });
  const image = project.ui.components.find(component => component.objectId === owner.id && component.kind === 'image')!;
  delete image.style!.pressedBackground;
  delete image.style!.disabledBackground;
  for (const key of ['background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground', 'borderWidth', 'radius'] as const) assert.equal(uiPropertyApplies(image, key), true, key);
  assert.equal(uiPropertyDefault(project, image, 'pressedBackground'), '#abcdefff');
  assert.equal(uiPropertyDefault(project, image, 'disabledBackground'), '#12345680');
  assert.equal(uiPropertyDefaults(project, [image])[image.id].background, '#12345680');
  assert.ok(createScreens(project).includes(`vn_ui_get("${image.id}", "pressedBackground")`));
});

test('不再为旧底板绘制颜色，空容器继续管理布局', () => {
  const project = createProject();
  const panel: UiComponent = { id: 'retired', kind: 'panel', page: 'main', text: '', x: .1, y: .1, width: .3, height: .2, style: { background: '#123456', radius: 10, borderWidth: 3 } };
  project.ui.components = [panel];
  assert.equal(uiPropertyApplies(panel, 'background'), false);
  const block = createScreens(project).split('screen vn_components_main_component_retired(')[1].split('\nscreen ')[0];
  assert.match(block, /background None/);
  assert.doesNotMatch(block, /vn_ui_box\(/);
  assert.equal(projectSchema.parse(project).ui.components[0].kind, 'panel');
});

test('制作内容时更新视觉组件，保留控制器和蓝图指定的功能容器', () => {
  const project = {
    components: [
      { id: 'color', page: 'main', kind: 'panel', name: '底板', style: { background: '#123456' } },
      { id: 'direct', page: 'main', kind: 'panel' },
      { id: 'script_view', page: 'main', kind: 'panel' },
      { id: 'owner', page: 'main', kind: 'panel', objectRoot: true,
        controller: { routes: [{ kind: 'view', targetId: 'direct' }] },
        scriptBehaviors: [{ graphId: 'logic', definition: true, inputs: { target: { source: 'component', componentId: 'script_view' } } }] },
      { id: 'stage', page: 'main', kind: 'panel', stageDisplay: {} },
      { id: 'repeat', page: 'main', kind: 'panel', repeat: {} },
    ],
    blueprints: [{ id: 'logic', componentDefinition: { routes: { target: { kind: 'view' } } } }],
  };
  assert.deepEqual(refreshUnifiedImageContent(project), ['color']);
  assert.equal(project.components[0].kind, 'image');
  assert.equal(project.components[0].name, '图像');
  assert.deepEqual(project.components[0].style, { background: '#123456' });
  assert.ok(project.components.slice(1).every(component => component.kind === 'panel'));
  assert.deepEqual(refreshUnifiedImageContent(project), []);
});
