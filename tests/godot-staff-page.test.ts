import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Diagnostic, type Project, type UiComponent, type VariableValue } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { prepareGodotStaffPage } from '../src/runtime/godot-staff-page';

function prepare(project: Project, values: Record<string, VariableValue> = {}) {
  const media: string[] = [];
  const warnings: Diagnostic[] = [];
  const page = prepareGodotStaffPage(project, values, (identity, kind) => media.push(kind + ':' + identity), warnings);
  return { page, media, warnings };
}

function component(id: string, fields: Partial<UiComponent>): UiComponent {
  return { id, page: 'staff', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...fields };
}

test('制作人员默认模板提供名单文字与返回按钮，重复编译保留工程原值', () => {
  const project = createProject('山海之间');
  const original = structuredClone(project);
  const { page, warnings } = prepare(project);
  assert.ok(page);
  assert.equal(page.pageId, 'ui:staff');
  assert.equal(page.background, project.ui.background);
  assert.ok(page.layers.some(layer => layer.kind === 'text' && layer.text === '策划与制作'));
  assert.ok(page.layers.some(layer => layer.button?.action === 'return' && !layer.button.disabled));
  assert.deepEqual(warnings, []);
  assert.deepEqual(prepare(project).page, page);
  assert.deepEqual(project, original);
});

test('控制器指定名单和返回按钮，保留中文长文、缩进、图层顺序、页面外观与对象位置', () => {
  const project = createProject('片尾');
  const credits = '  策划与制作  \n\n' + '编剧　海青\n美术　北舟\n'.repeat(120) + '\n  感谢游玩  \n';
  project.assets = [
    { id: 'night', kind: 'image', name: '夜空', path: 'assets/night.png' },
    { id: 'serif', kind: 'font', name: '宋体', path: 'assets/serif.otf' },
    { id: 'turn', kind: 'audio', name: '翻页', path: 'assets/turn.ogg' },
  ];
  project.ui.pages = { staff: { layout: 'custom', background: '#050505', backgroundOpacity: .65, backgroundId: 'night',
    appearance: { fontAssetId: 'serif', textColor: '#EFEDE8' } } };
  project.variables.push({ id: 'show_names', type: 'boolean', name: '显示名单', persistent: false, initial: false });
  project.ui.components = [
    component('heading', { kind: 'text', text: '纪念册', height: .1 }),
    component('group', { objectRoot: true, x: .125, y: .125, width: .75, height: .625,
      propertyControls: { visible: { mode: 'follow', parameterId: 'show_names' } },
      controller: { version: 1, routes: [
        { kind: 'view', view: 'staffRoll', targetId: 'names' },
        { kind: 'action', action: 'return', targetId: 'back' },
      ] } }),
    component('names', { objectId: 'group', text: credits, style: { fontSize: 38, background: '#00000000' } }),
    component('back', { kind: 'button', text: '离开', x: .75, y: .875, width: .125, height: .1, clickSoundId: 'turn' }),
  ];
  project.schemaVersion = pageAndBindingFormat(project);
  const source = projectSchema.parse(project);
  const { page, media, warnings } = prepare(source, { show_names: true });
  assert.deepEqual(warnings, []);
  assert.ok(page);
  assert.equal(page.background, '#050505');
  assert.equal(page.backgroundOpacity, .65);
  assert.equal(page.backgroundId, 'night');
  assert.deepEqual(media.sort(), ['audio:turn', 'font:serif', 'image:night']);
  assert.deepEqual(page.layers.map(layer => layer.id), ['heading', 'names', 'back']);
  const roll = page.layers[1];
  assert.equal(roll.kind, 'staffRoll');
  assert.equal(roll.text, credits);
  assert.equal(roll.style.fontSize, 38);
  assert.equal(roll.style.fontAssetId, 'serif');
  assert.equal(roll.style.textColor, '#EFEDE8');
  assert.equal(roll.style.align, 'center');
  assert.equal(roll.gates?.[0].initial, true);
  assert.deepEqual(roll.frame.matrix.slice(4), [160, 90]);
  assert.deepEqual([roll.frame.width, roll.frame.height], [960, 450]);
  assert.equal(page.layers[2].button?.action, 'return');
  assert.deepEqual(page.layers[2].frame.matrix.slice(4), [960, 630]);
  assert.equal(source.ui.components[2].kind, 'panel');
});

test('自定义页按系统用途选取，制作者预制件保留普通文字绑定及返回对象移动', () => {
  const project = createProject('自定义名单');
  project.ui.components.push(component('unused', { kind: 'staffRoll', text: '原模板' }));
  const host = component('host', { page: 'custom', objectRoot: true });
  const pageId = 'afterword';
  project.ui.customPages.push({ id: pageId, name: '尾声', modal: true, background: '#123456', components: [host] });
  addUiSystemPresenter(project, pageId, host.id, 'staff', true);
  project.ui.systemPageDefaults = { staff: pageId };
  project.variables.push({ id: 'team', name: '工作室', type: 'string', persistent: false, initial: '山海' });
  const parts = project.ui.customPages[0].components;
  const names = parts.find(part => part.text === '策划与制作')!;
  names.propertyControls = { text: { mode: 'follow', parameterId: 'team' } };
  const back = parts.find(part => part.action === 'return')!;
  const owner = parts.find(part => part.id === back.objectId)!;
  owner.x = .625;
  owner.y = .125;
  project.schemaVersion = pageAndBindingFormat(project);
  const { page, warnings } = prepare(projectSchema.parse(project), { team: '银杏工作室' });
  assert.deepEqual(warnings, []);
  assert.ok(page);
  assert.equal(page.pageId, pageId);
  assert.equal(page.background, '#123456');
  assert.ok(!page.layers.some(layer => layer.id === 'unused'));
  assert.equal(page.layers.find(layer => layer.id === names.id)?.bindings?.text?.initial, '银杏工作室');
  assert.deepEqual(page.layers.find(layer => layer.id === back.id)?.frame.matrix.slice(4), [800, 90]);
});

test('空白、隐藏、越界或只有按钮装饰的页面给出定位提示，跳过无效页的素材', () => {
  const project = createProject('空名单');
  project.ui.pages = { staff: { layout: 'custom' } };
  project.assets.push({ id: 'face', name: '按钮', kind: 'image', path: 'assets/face.png' });
  project.ui.components = [
    component('owner', { objectRoot: true }),
    component('face_image', { kind: 'image', objectId: 'owner', assetId: 'face' }),
    component('caption', { kind: 'text', objectId: 'owner', text: '退出' }),
    component('exit', { kind: 'button', objectId: 'owner', action: 'return' }),
  ];
  for (const fields of [undefined, { text: '　 \n' }, { visible: false }, { active: false }, { x: 2 }, { style: { opacity: 0 } }]) {
    const source = structuredClone(project);
    if (fields) source.ui.components.push(component('roll', { kind: 'staffRoll', text: '编剧　北舟', ...fields }));
    const { page, warnings, media } = prepare(source);
    assert.equal(page, undefined);
    assert.deepEqual(media, []);
    assert.ok(warnings.some(issue => issue.code === 'preview.godot.staff' && issue.ui?.page === 'staff' && issue.ui.componentId === (fields ? 'roll' : undefined)));
  }
});

test('停用、失效路由和错误的控制器均返回制作人员页诊断', () => {
  const project = createProject('名单路由');
  project.ui.disabledPages = ['staff'];
  const disabled = prepare(project);
  assert.equal(disabled.page, undefined);
  assert.match(disabled.warnings[0].message, /停用/);
  project.ui.disabledPages = [];
  project.ui.systemPageDefaults = { staff: 'missing' };
  const missing = prepare(project);
  assert.equal(missing.page, undefined);
  assert.match(missing.warnings[0].message, /系统用途/);
  project.ui.systemPageDefaults = {};
  project.ui.components.push(component('host', { objectRoot: true, controller: { version: 1,
    routes: [{ kind: 'view', view: 'staffRoll', targetId: 'missing' }] } }));
  const broken = prepare(project);
  assert.equal(broken.page, undefined);
  assert.equal(broken.warnings[0].ui?.componentId, 'host');
  assert.match(broken.warnings[0].message, /控制器/);
});
