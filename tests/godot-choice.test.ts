import assert from 'node:assert/strict';
import test from 'node:test';
import { choiceListMetrics } from '../src/core/choice-list-metrics';
import { createProject, projectSchema, type Diagnostic, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { collectionPixelRect } from '../src/core/ui-collection-layout';
import { prepareGodotChoice } from '../src/runtime/godot-choice';
import { systemPresenterFixture } from './fixtures/system-presenter-hosts';

function prepare(project: Project) {
  const media = new Set<string>();
  const warnings: Diagnostic[] = [];
  const data = prepareGodotChoice(project, (id, kind) => media.add(`${kind}:${id}`), warnings);
  return { data, media, warnings };
}

function component(id: string, fields: Partial<UiComponent>): UiComponent {
  return { id, page: 'choice', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...fields };
}

function choices() {
  const project = createProject('分支');
  project.width = 1920;
  project.height = 1080;
  project.assets = [
    ...['paper', 'hover', 'frame', 'button'].map(id => ({ id, name: id, kind: 'image' as const, path: `assets/${id}.png` })),
    ...['caption', 'body'].map(id => ({ id, name: id, kind: 'font' as const, path: `assets/${id}.ttf` })),
    ...['over', 'pick'].map(id => ({ id, name: id, kind: 'audio' as const, path: `assets/${id}.ogg` })),
  ];
  project.ui.clickSoundId = 'pick';
  project.ui.hoverSoundId = 'over';
  project.ui.components = [
    component('owner', { objectRoot: true, x: 481.5 / 1920, y: 290 / 1080, width: 957 / 1920, height: 500 / 1080 }),
    component('answers', { kind: 'choiceList', objectId: 'owner', name: '任意名称',
      skin: { idle: 'paper', hover: 'hover', fit: 'stretch' },
      list: { gapY: 10, itemHeight: 109, caption: { x: .2364336928603791, y: .18875505071167553, width: .6589152656005094, height: .5560183393845864 } },
      style: { fontAssetId: 'caption', fontSize: 36, textColor: '#ffffff', align: 'center' } }),
    component('backdrop', { page: 'say', kind: 'image', assetId: 'frame', y: 655 / 1080, height: 425 / 1080, style: { imageFit: 'stretch' } }),
    component('prompt', { page: 'say', kind: 'text', binding: 'dialogue', x: .105, y: .805, width: .785, height: .195,
      style: { fontAssetId: 'body', fontSize: 32, textColor: '#ffffff' } }),
    component('speaker', { page: 'say', kind: 'text', binding: 'speaker' }),
    component('tools', { page: 'say', objectRoot: true }),
    component('save', { page: 'say', objectId: 'tools', kind: 'button', action: 'save' }),
    component('save_image', { page: 'say', objectId: 'tools', kind: 'image', assetId: 'button' }),
  ];
  project.nodes[1] = { id: project.nodes[1].id, kind: 'choice', name: '选择', sceneId: project.scenes[0].id, x: 0, y: 0,
    prompt: '要如何回应？', choices: ['first', 'second'].map(id => ({ id, text: '同名选项', target: project.nodes[2].id })) };
  project.schemaVersion = pageAndBindingFormat(project);
  return projectSchema.parse(project);
}

test('选项采用对象的实际像素、独立字框和状态图，提示语借用对白页且不带交互控件', () => {
  const project = choices();
  const original = structuredClone(project);
  const { data, media, warnings } = prepare(project);
  assert.ok(data);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project, original);
  assert.deepEqual(data.list.frame.matrix, [1, 0, 0, 1, 482, 290]);
  assert.deepEqual(data.list.frame.clip, { x: 0, y: 0, width: 957, height: 500 });
  assert.equal(data.list.skin.pressed, 'hover');
  assert.equal(data.list.style.fontAssetId, 'caption');
  assert.equal(data.list.style.textColor, '#ffffff');
  assert.deepEqual(data.list.layouts[0], { capacity: 4, overflow: false, itemWidth: 957, itemHeight: 109, gap: 10,
    caption: { x: 226, y: 21, width: 631, height: 61 }, fontSize: 36 });
  assert.equal(data.list.layouts[1].itemWidth, 939);
  assert.equal(data.list.layouts[1].overflow, true);
  assert.equal(data.layout, undefined);
  assert.equal(data.narrationLayout, undefined);
  assert.equal(data.list.reflow, undefined);
  assert.equal(data.narration.length, 2);
  assert.equal(data.narration[0].assetId, 'frame');
  assert.equal(data.narration[1].prompt, true);
  assert.equal(data.narration[1].style.fontSize, 32);
  assert.deepEqual(media, new Set(['image:paper', 'image:hover', 'image:frame', 'font:caption', 'font:body', 'audio:over', 'audio:pick']));
  assert.deepEqual(JSON.parse(JSON.stringify(data)).list.layouts, data.list.layouts);
});

test('选项与提示语分别携带所属页面的动态布局，列表保留未按初始高度裁减的字号和相对字框', () => {
  const project = choices();
  const owner = project.ui.components.find(item => item.id === 'owner')!;
  const answers = project.ui.components.find(item => item.id === 'answers')!;
  const prompt = project.ui.components.find(item => item.id === 'prompt')!;
  owner.height = 40 / project.height;
  project.variables = [
    { id: 'list_width', name: '列表宽', type: 'number', initial: owner.width, persistent: false },
    { id: 'list_height', name: '列表高', type: 'number', initial: owner.height, persistent: false },
    { id: 'prompt_width', name: '提示宽', type: 'number', initial: prompt.width, persistent: false },
  ];
  const follow = (parameterId: string) => ({ mode: 'follow' as const, parameterId });
  owner.propertyControls = { width: follow('list_width'), height: follow('list_height') };
  prompt.propertyControls = { width: follow('prompt_width') };
  project.schemaVersion = pageAndBindingFormat(project);
  const parsed = projectSchema.parse(project);
  const original = structuredClone(parsed);
  const { data, warnings } = prepare(parsed);
  assert.ok(data);
  assert.deepEqual(warnings, []);
  assert.ok(data.layout && data.narrationLayout);
  const listNode = data.layout.nodes.find(item => item.id === data.list.frame.layoutId);
  const ownerNode = data.layout.nodes.find(item => item.id === listNode?.parent);
  const promptId = data.narration.find(item => item.prompt)?.frame.layoutId;
  assert.ok(listNode && ownerNode && promptId);
  assert.deepEqual(ownerNode.bindings?.width.parameters, ['list_width']);
  assert.deepEqual(ownerNode.bindings?.height.parameters, ['list_height']);
  assert.deepEqual(data.narrationLayout.nodes.find(item => item.id === promptId)?.bindings?.width.parameters, ['prompt_width']);
  assert.ok(!data.layout.nodes.some(item => item.id === promptId));
  assert.ok(!data.narrationLayout.nodes.some(item => item.id === listNode.id));
  assert.deepEqual(data.list.reflow, { fontSize: 36, gapY: 10, itemHeight: 109, caption: answers.list!.caption });
  assert.equal(data.list.style.fontSize, 28);
  const { width, height } = data.list.frame.clip;
  const expected = choiceListMetrics(width, height, 1, data.list.style.fontSize, answers.list);
  assert.equal(data.list.layouts[0].itemWidth, expected.itemWidth);
  assert.deepEqual(data.list.layouts[0].caption, collectionPixelRect(answers.list!.caption!, expected.itemWidth, expected.itemHeight));
  const separate = prepareGodotChoice(parsed, () => {}, warnings, true);
  assert.ok(separate?.layout);
  assert.deepEqual(separate.narration, []);
  assert.equal(separate.narrationLayout, undefined);
  assert.deepEqual(parsed, original);
});

test('动态列表自动行高保留缺省值，停用对白页时使用独立的默认提示语', () => {
  const project = choices();
  project.ui.disabledPages = ['say'];
  project.variables = [{ id: 'height', name: '高度', type: 'number', initial: .5, persistent: false }];
  project.ui.components.find(item => item.id === 'owner')!.propertyControls = { height: { mode: 'follow', parameterId: 'height' } };
  const answers = project.ui.components.find(item => item.id === 'answers')!;
  answers.list = { gapY: 9.9 };
  const { data, warnings } = prepare(project);
  assert.ok(data?.layout);
  assert.deepEqual(warnings, []);
  assert.deepEqual(JSON.parse(JSON.stringify(data.list)).reflow, { gapY: 9.9, fontSize: 36 });
  assert.equal(data.narration.length, 1);
  assert.equal(data.narration[0].prompt, true);
  assert.equal(data.narrationLayout, undefined);
  answers.enabledWhen = { kind: 'compare', variableId: 'height', operator: 'gt', value: 0 };
  const blocked = prepare(project);
  assert.equal(blocked.data, undefined);
  assert.ok(blocked.warnings.some(issue => issue.ui?.componentId === answers.id));
});

test('系统用途路由到自定义页，控制器将面板投影为选项，按绘制顺序保留装饰与局部外观', () => {
  const project = systemPresenterFixture();
  const page = project.ui.customPages.find(item => item.id === project.ui.systemPageDefaults!.choice)!;
  page.name = '随意改名';
  const target = page.components.find(item => item.kind === 'choiceList')!;
  target.kind = 'panel';
  const owner = page.components.find(item => item.objectRoot)!;
  owner.controller = { version: 1, routes: [{ kind: 'view', view: 'choiceList', targetId: target.id }] };
  page.components.push(component('credit', { page: 'custom', kind: 'text', binding: 'title' }));
  project.ui.components.push(component('other', { kind: 'choiceList', skin: { idle: 'ignored' } }));
  project.assets = choices().assets;
  project.ui.fontAssetId = 'body';
  project.ui.hoverSoundId = 'over';
  page.appearance = { fontAssetId: 'caption', fontSize: 25, textColor: '#fedcba', hoverSoundId: '', clickSoundId: 'pick' };
  const { data, media, warnings } = prepare(project);
  assert.ok(data);
  assert.deepEqual(warnings, []);
  assert.equal(data.pageId, page.id);
  assert.equal(data.list.id, target.id);
  assert.equal(target.kind, 'panel');
  assert.equal(data.list.style.fontSize, 25);
  assert.equal(data.list.style.textColor, '#fedcba');
  assert.equal(data.list.style.fontAssetId, 'caption');
  assert.equal(data.before.length, 1);
  assert.equal(data.after[0].text, project.name);
  assert.equal(data.hoverSoundId, undefined);
  assert.equal(data.clickSoundId, 'pick');
  assert.deepEqual(media, new Set(['font:caption', 'audio:pick']));
});

test('列表按当次可用项数适配行高，裁剪后为溢出滚动条让宽，字框随之重算', () => {
  const project = createProject();
  const list = component('list', { kind: 'choiceList', parentId: 'area', height: 1.5,
    style: { fontSize: 20 }, list: { gapY: 9.9, caption: { x: .1, y: .2, width: .7, height: .6 } } });
  project.ui.components = [component('area', { width: .5, height: .5, layout: { version: 1, clip: true, paddingLeft: 10 } }), list];
  const { data } = prepare(project);
  assert.ok(data);
  assert.equal(data.list.frame.clip.width, 630);
  assert.equal(data.list.frame.clip.height, 360);
  for (let count = 1; count <= 100; count++) {
    const layout: NonNullable<ReturnType<typeof prepareGodotChoice>>['list']['layouts'][number] = data.list.layouts.find(item => count <= item.capacity || item.overflow)!;
    const expected = choiceListMetrics(630, 360, count, 20, list.list);
    assert.equal(layout.itemHeight, expected.itemHeight);
    assert.equal(layout.itemWidth, expected.itemWidth);
    assert.equal(layout.gap, 9);
    assert.equal(layout.overflow, expected.maxScroll > 0);
    assert.deepEqual(layout.caption, collectionPixelRect(list.list!.caption!, expected.itemWidth, expected.itemHeight));
  }
});

test('默认页或停用页保留原菜单，失效列表诊断后回退，避免加载无关素材', () => {
  assert.deepEqual(prepare(createProject()), { data: undefined, media: new Set(), warnings: [] });
  const project = choices();
  project.ui.disabledPages = ['choice'];
  assert.deepEqual(prepare(project), { data: undefined, media: new Set(), warnings: [] });
  project.ui.disabledPages = [];
  for (const change of [{ visible: false }, { disabled: true }, { active: false }, { x: 2 }, { width: 0 }]) {
    const copy = structuredClone(project);
    Object.assign(copy.ui.components[0], change);
    const { data, media, warnings } = prepare(copy);
    assert.equal(data, undefined);
    assert.equal(media.size, 0);
    assert.equal(warnings[0].code, 'preview.godot.choice');
    assert.equal(warnings[0].ui?.componentId, 'answers');
  }
});
