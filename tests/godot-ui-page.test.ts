import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, type Diagnostic, type UiComponent } from '../src/core/model';
import { prepareGodotChoice } from '../src/runtime/godot-choice';
import { prepareGodotDialoguePage } from '../src/runtime/godot-dialogue-page';
import { prepareGodotTitle } from '../src/runtime/godot-title';
import { projectGodotPage } from '../src/runtime/godot-ui-page';
import { uiGeometryContains, uiPointInPolygon, uiTransformPoint } from '../src/core/ui-layout';

function component(id: string, fields: Partial<UiComponent> = {}): UiComponent {
  return { id, kind: 'text', page: 'say', text: '', x: 0, y: 0, width: 1, height: 1, ...fields };
}

function fixture() {
  const project = createProject('观测站');
  project.variables = [
    { id: 'level', name: '进度', type: 'number', persistent: false, initial: 0.25 },
    { id: 'ready', name: '就绪', type: 'boolean', persistent: false, initial: true },
    { id: 'picture', name: '背景', type: 'asset', assetKind: 'image', persistent: false, initial: 'day' },
  ];
  project.assets = ['day', 'night', 'rain', 'sun', 'cloud'].map(id => ({ id, name: id, kind: 'image' as const, path: `assets/${id}.png` }));
  const warnings: Diagnostic[] = [], problems: string[] = [];
  const media = new Set<string>();
  const collect = (id: string) => media.add(id);
  const title = () => prepareGodotTitle(project, collect, message => problems.push(message), warnings);
  const dialogue = () => prepareGodotDialoguePage(project, collect, warnings, {});
  const choice = () => prepareGodotChoice(project, collect, warnings);
  return { project, warnings, problems, media, collect, title, dialogue, choice };
}

test('任意名称的标题、选项和正文共用页面坐标、内容堆栈和父级显隐', () => {
  const { project, warnings, problems, title, dialogue, choice } = fixture();
  for (const page of ['main', 'say', 'choice'] as const) {
    project.ui.components.push(
      component(`${page}_frame`, { page, kind: 'panel', objectRoot: true, x: .125, width: .5, visible: false,
        propertyControls: { visible: { mode: 'follow', parameterId: 'ready' }, x: { mode: 'follow', parameterId: 'level' } } }),
      component(`${page}_caption`, { page, name: '随意改名', objectId: `${page}_frame`, propertyControls: {
        text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: [
          { kind: 'content', binding: 'title' }, ' / ', { kind: 'variable', variableId: 'level' }, ' / ', { kind: 'variable', variableId: 'ready' },
        ] }, modifiers: [{ id: 'unit', kind: 'affix', suffix: '。' }] } },
        fontSize: { mode: 'follow', stack: { version: 1, type: 'number', base: { kind: 'variable', variableId: 'level' },
          modifiers: [{ id: 'scale', kind: 'number', operation: 'multiply', value: 100 }] } },
      } }),
    );
  }
  project.ui.components.push(component('text', { binding: 'dialogue' }), component('begin', { page: 'main', kind: 'button', action: 'start' }),
    component('list', { page: 'choice', kind: 'choiceList' }));
  const before = structuredClone(project);
  const main = title(), say = dialogue(), answers = choice();
  const layers = [main.items.find(item => item.id === 'main_caption'), say?.layers.find(item => item.id === 'say_caption'), answers?.before[0]];
  const plans = [main.layout, say?.layout, answers?.layout];
  for (const [index, layer] of layers.entries()) {
    assert.ok(layer);
    assert.equal(layer.frame.width, 640);
    const member = plans[index]?.nodes.find(entry => entry.id === layer.frame.layoutId);
    const owner = plans[index]?.nodes.find(entry => entry.id === member?.parent);
    assert.equal(member?.background, true);
    assert.equal(member?.values.width, 1);
    assert.equal(owner?.values.x, .125);
    assert.equal(owner?.bindings?.x.initial, .25);
    assert.equal(owner?.bindings?.visible.initial, true);
    assert.equal(layer.gates?.[0].initial, true);
    assert.equal(layer.bindings?.text?.initial, '观测站 / 0.25 / 是。');
    assert.deepEqual(layer.bindings?.text?.parameters, ['level', 'ready']);
    assert.equal(layer.bindings?.fontSize?.initial, 25);
    assert.deepEqual({ ...layer.frame, layoutId: undefined }, { ...layers[0]?.frame, layoutId: undefined });
    assert.deepEqual(layer.bindings, layers[0]?.bindings);
  }
  assert.equal(new Set(layers.map(layer => layer?.frame.layoutId)).size, 3);
  assert.deepEqual(warnings, []);
  assert.deepEqual(problems, []);
  assert.deepEqual(project, before);
});

test('初始隐藏的按钮保留显隐关联，静态隐藏的按钮不导出', () => {
  const { project, warnings, collect } = fixture();
  project.ui.components = [
    component('hidden', { page: 'main', kind: 'button', action: 'start', visible: false,
      propertyControls: { visible: { mode: 'follow', parameterId: 'ready' } } }),
    component('never', { page: 'main', kind: 'button', action: 'start', visible: false }),
  ];
  for (const ready of [false, true]) {
    const page = projectGodotPage(project, 'ui:main', 'title', collect, warnings, { ready });
    const layers = page.layers(page.rows, new Set(['start']));
    assert.deepEqual(layers.map(layer => layer.id), ['hidden']);
    assert.equal(layers[0].gates?.[0].initial, ready);
  }
  assert.deepEqual(warnings, []);
});

test('多层裁剪随各自的容器移动，初始移出边界的控件仍可恢复，成员跟随对象', () => {
  const { project, warnings, collect } = fixture();
  const follow = { mode: 'follow' as const, parameterId: 'level' };
  project.ui.components = [
    component('panel', { kind: 'panel', x: .65, width: .5, height: .6, layout: { version: 1, clip: true, scaleX: -1, rotation: 12 }, propertyControls: { y: follow } }),
    component('crop', { kind: 'panel', parentId: 'panel', width: .75, layout: { version: 1, paddingLeft: 4, clip: true }, propertyControls: { x: follow } }),
    component('owner', { parentId: 'crop', kind: 'panel', objectRoot: true, x: 2, width: .333, propertyControls: { x: follow } }),
    component('title', { objectId: 'owner', x: .82, text: '航线' }),
  ];
  const before = structuredClone(project);
  const page = projectGodotPage(project, 'ui:say', 'dialogue', collect, warnings);
  const row = page.rows.find(item => item.component.id === 'title')!;
  assert.ok(row.geometry?.clippedOut);
  const frame = page.placement(row)!.frame;
  assert.equal(frame.layoutId, 'ui:say/title');
  assert.deepEqual(page.layout?.nodes.map(entry => entry.parent), [undefined, 'ui:say/panel', 'ui:say/crop', 'ui:say/owner']);
  assert.deepEqual(page.layout?.nodes.map(entry => entry.values.x), [.65, 0, 2, 0]);
  assert.deepEqual(page.layout?.nodes.filter(entry => entry.values.clip).map(entry => entry.id), ['ui:say/panel', 'ui:say/crop']);
  assert.equal(frame.width, (480 - 4) * .333);
  assert.deepEqual(frame.clip, { x: 0, y: 0, width: frame.width, height: frame.height });
  assert.equal(page.layout?.nodes[0].values.scaleX, -1);
  assert.equal(page.layout?.nodes[1].values.paddingLeft, 4);
  assert.equal(page.layout?.nodes[2].bindings?.x.initial, .25);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project, before);
});

test('整卡开关的两条分支沿用编辑器修改器，单项关联优先，空尺寸和成员自定义区域可以恢复', () => {
  const { project, warnings, collect } = fixture();
  const follow = { mode: 'follow' as const, parameterId: 'level' };
  project.ui.components = [
    component('owner', { kind: 'panel', objectRoot: true, width: 0, height: .5, x: .125,
      transformInput: { stack: { version: 1, type: 'uiTransform', base: {
        kind: 'select', condition: { kind: 'variable', variableId: 'ready' }, whenTrue: { kind: 'literal', value: { width: .75, height: .4, opacity: .25 } },
        whenFalse: { kind: 'design' },
      }, modifiers: [{ id: 'offset', kind: 'transform', operation: 'offset', value: { height: .125 } }] } },
      propertyControls: { height: follow, layoutOrder: follow, childGap: follow, anchorX: follow, paddingTop: follow } }),
    component('member', { objectId: 'owner', region: { mode: 'custom', x: .1, y: .2, width: .8, height: .6 },
      propertyControls: { regionX: follow, regionHeight: follow } }),
    component('static', { text: '固定' }),
  ];
  const before = structuredClone(project);
  const page = projectGodotPage(project, 'ui:say', 'dialogue', collect, warnings);
  assert.deepEqual(warnings, []);
  const layers = page.layers(page.rows);
  const owner = page.layout!.nodes[0], member = page.layout!.nodes[1];
  assert.equal(owner.values.width, 0);
  assert.equal(owner.bindings?.width.initial, .75);
  assert.equal(owner.bindings?.height.initial, .25);
  assert.deepEqual(owner.bindings?.width.parameters, ['ready']);
  assert.equal(owner.bindings?.order.initial, .25);
  assert.equal(owner.bindings?.gap.initial, .25);
  assert.equal(owner.bindings?.anchorX.initial, .25);
  assert.equal(owner.bindings?.paddingTop.initial, .25);
  assert.equal(member.values.x, .1);
  assert.equal(member.bindings?.x.initial, .25);
  assert.equal(member.bindings?.height.initial, .25);
  assert.equal(layers.find(item => item.id === 'member')?.frame.layoutId, member.id);
  assert.equal(layers.find(item => item.id === 'member')?.bindings, undefined);
  assert.equal(layers.find(item => item.id === 'static')?.frame.layoutId, undefined);
  assert.equal(page.layout?.nodes.length, 2);
  const changed = projectGodotPage(project, 'ui:say', 'dialogue', collect, warnings, { ready: false });
  assert.equal(changed.layout?.nodes[0].bindings?.width.initial, 0);
  assert.deepEqual(project, before);
});

test('只关联子项显隐也会编译排列树，同页静态容器仍采用静态裁剪', () => {
  const { project, warnings, collect } = fixture();
  project.ui.components = [component('fixed', { kind: 'panel', layout: { version: 1, clip: true } }),
    component('flow', { kind: 'panel', layout: { version: 1, flow: 'vertical' } }),
    component('first', { parentId: 'flow', height: .45, visibleWhen: { kind: 'compare', variableId: 'ready', operator: 'eq', value: true } }),
    component('last', { parentId: 'flow', height: .25 }),
    component('scroll', { kind: 'panel', layout: { version: 1, scroll: 'horizontal' } }),
    component('edge', { parentId: 'scroll', x: 1.2 }),
  ];
  const page = projectGodotPage(project, 'ui:say', 'dialogue', collect, warnings);
  assert.deepEqual(page.layout?.nodes.map(entry => entry.id), ['ui:say/flow', 'ui:say/first', 'ui:say/last', 'ui:say/scroll', 'ui:say/edge']);
  assert.deepEqual(page.layout?.nodes[1].bindings?.visible.parameters, ['ready']);
  assert.equal(page.layers(page.rows).find(entry => entry.id === 'edge')?.frame.layoutId, 'ui:say/edge');
  assert.deepEqual(warnings, []);
});

test('旋转裁剪按编辑器的可见多边形命中，保留亚像素尺寸并跳过静态框外控件', () => {
  const { project, warnings, collect } = fixture();
  project.ui.components = [
    component('border', { kind: 'panel', x: .25, y: .1, width: .45, height: .45, layout: { version: 1, clip: true, rotation: 15, paddingTop: 6 } }),
    component('card', { parentId: 'border', x: .3, y: .18, width: .846, height: .972, layout: { version: 1, rotation: -29 } }),
    component('outside', { parentId: 'border', y: 2 }),
  ];
  const page = projectGodotPage(project, 'ui:say', 'dialogue', collect, warnings);
  const card = page.rows.find(row => row.component.id === 'card')!;
  const frame = page.placement(card)!.frame;
  assert.equal(frame.width, 576 * .846);
  assert.equal(frame.height, 318 * .972);
  assert.ok(frame.polygon);
  assert.equal(page.placement(page.rows.find(row => row.component.id === 'outside')!), undefined);
  let cutCorners = 0;
  for (let left = 1; left < frame.width; left += 13) for (let top = 1; top < frame.height; top += 13) {
    const point = { x: left, y: top };
    const hit = uiPointInPolygon(point, frame.polygon);
    assert.equal(hit, uiGeometryContains(card.geometry!, uiTransformPoint(frame.matrix, point)));
    if (!hit && left > frame.clip.x && left < frame.clip.x + frame.clip.width && top > frame.clip.y && top < frame.clip.y + frame.clip.height) cutCorners++;
  }
  assert.ok(cutCorners > 0);
  assert.deepEqual(warnings, []);
});

test('状态皮肤、作品参数图片、条件两支及剧情赋值均按资源 ID 登记，色块不请求图片', () => {
  const { project, warnings, media, dialogue } = fixture();
  project.nodes.push({ kind: 'set', id: 'change', name: '换图', sceneId: project.scenes[0].id, x: 0, y: 0,
    variableId: 'picture', operation: 'set', value: 'night', next: project.nodes[2].id });
  project.ui.components = [component('words', { binding: 'dialogue' }), component('object', { kind: 'panel', objectRoot: true }),
    component('icon', { kind: 'image', objectId: 'object', assetParameterId: 'picture', skin: { hover: 'rain' } }),
    component('button', { kind: 'button', objectId: 'object', action: 'auto', propertyControls: {
      enabled: { mode: 'follow', parameterId: 'ready' },
      idleImage: { mode: 'follow', stack: { version: 1, type: 'asset', base: { kind: 'select',
        condition: { kind: 'variable', variableId: 'ready' }, whenTrue: { kind: 'resource', resource: 'asset', id: 'sun' },
        whenFalse: { kind: 'resource', resource: 'asset', id: 'cloud' } } } },
    }, selectedWhen: { kind: 'compare', variableId: 'level', operator: 'gt', value: .2 } }),
    component('color', { kind: 'image', imageMode: 'color', assetId: 'ignored', assetParameterId: 'picture', style: { background: '#123456' } })];
  const layers = dialogue()!.layers;
  const icon = layers.find(item => item.id === 'icon')!;
  const button = layers.find(item => item.id === 'button')!;
  assert.equal(icon.owner, 'button');
  assert.equal(icon.actionOwner, 'button');
  assert.equal(icon.states?.hover, 'rain');
  assert.equal(icon.bindings?.image?.initial, 'day');
  assert.equal(button.bindings?.idleImage?.initial, 'sun');
  assert.equal(button.bindings?.selected?.initial, true);
  assert.equal(button.bindings?.enabled?.initial, true);
  assert.equal(layers.find(item => item.id === 'color')?.bindings, undefined);
  assert.deepEqual(media, new Set(['day', 'night', 'rain', 'sun', 'cloud']));
  assert.deepEqual(warnings, []);
});

test('仅选择带入本局参数也要登记新游戏，首个索引零与普通开始互不混淆', () => {
  const { project, title, warnings, problems } = fixture();
  project.ui.components = [component('carry', { page: 'main', kind: 'button', action: 'start', newGame: { resetParameters: false } }),
    component('normal', { page: 'main', kind: 'button', action: 'start' })];
  const page = title();
  assert.deepEqual(page.items.map(item => [item.button?.action, item.button?.newGame]), [['start', 0], ['start', undefined]]);
  assert.deepEqual(page.newGames, [{ entryId: project.entryId, ending: false, resetParameters: false }]);
  assert.deepEqual([...warnings, ...problems], []);
});

test('无效条件关闭入口，未知来源定位控件，独立的宽度关联仍可用，不执行部分点击链', () => {
  const { project, title, warnings, problems, collect } = fixture();
  project.ui.components = [component('begin', { page: 'main', kind: 'button', action: 'start' }),
    component('other', { page: 'main', kind: 'button', action: 'start', newGame: { graphId: 'missing' } }),
    component('confirm', { page: 'main', kind: 'button', action: 'quit', confirmBeforeClick: {} }),
    component('scripted', { page: 'main', kind: 'button', action: 'load', events: { beforeClick: 'before' } }),
    component('words', { text: '原文', visibleWhen: { kind: 'compare', variableId: 'missing', operator: 'eq', value: true },
      propertyControls: { text: { mode: 'follow', parameterId: 'missing' }, width: { mode: 'follow', parameterId: 'level' } } })];
  const result = title();
  assert.deepEqual(result.items.map(item => item.action), ['start', 'unsupported', 'unsupported', 'unsupported']);
  for (const id of ['other', 'confirm', 'scripted']) assert.ok(warnings.some(issue => issue.ui?.componentId === id));
  const projection = projectGodotPage(project, 'ui:say', 'dialogue', collect, warnings);
  const [words] = projection.layers(projection.rows);
  assert.equal(words.text, '原文');
  assert.equal(words.frame.width, project.width);
  assert.equal(words.gates?.[0].initial, false);
  assert.equal(words.bindings, undefined);
  assert.equal(projection.layout?.nodes.find(entry => entry.id === words.frame.layoutId)?.bindings?.width.initial, .25);
  assert.equal(warnings.filter(issue => issue.ui?.componentId === 'words').length, 2);
  assert.deepEqual(problems, []);
});

test('默认对话页复用现有全屏演出和剧情回退，缩小演出区域时提示能力限制', () => {
  const project = createAuthoringProject('全屏舞台');
  const warnings: Diagnostic[] = [];
  const dialogue = () => prepareGodotDialoguePage(project, () => {}, warnings, {});
  const display = project.ui.components.find(item => item.stageDisplay?.source === 'story')!;
  assert.ok(dialogue()?.layers.some(layer => layer.button?.action === 'rollback'));
  assert.equal(warnings.length, 0);
  const owner = project.ui.components.find(item => item.id === display.objectId)!;
  owner.width = .5;
  dialogue();
  assert.ok(warnings.some(item => item.ui?.componentId === display.id));
});

test('默认标题保留内建入口，条件列表回退，正文显示玩家偏好与格式化参数', () => {
  const { project, title, problems, dialogue, choice, warnings } = fixture();
  assert.deepEqual(title().items, []);
  assert.deepEqual(problems, []);
  project.ui.components = [component('list', { kind: 'choiceList', page: 'choice', visibleWhen: { kind: 'compare', variableId: 'ready', operator: 'eq', value: true } }),
    component('words', { binding: 'dialogue' }),
    component('level_text', { propertyControls: { text: { mode: 'follow', parameterId: 'level', format: { version: 1, number: 'percent' } } } }),
    component('preference', { propertyControls: { text: { mode: 'follow', preference: 'dialogueOpacity' } } })];
  assert.equal(choice(), undefined);
  assert.ok(warnings.some(issue => issue.ui?.componentId === 'list'));
  const page = dialogue()!;
  assert.equal(page.layers.find(layer => layer.id === 'level_text')?.bindings?.text?.initial, '25%');
  assert.equal(typeof page.layers.find(layer => layer.id === 'preference')?.bindings?.text?.initial, 'string');
});

test('继续提示的图片参数初始为空时仍导出后续赋值使用的素材', () => {
  const { project, media, dialogue, warnings } = fixture();
  project.variables.find(variable => variable.id === 'picture')!.initial = '';
  project.nodes.push({ kind: 'set', id: 'change', name: '显示提示', sceneId: project.scenes[0].id, x: 0, y: 0,
    variableId: 'picture', operation: 'set', value: 'sun', next: project.nodes[2].id });
  project.ui.components = [component('words', { binding: 'dialogue' }), component('host', { kind: 'panel', objectRoot: true }),
    component('next', { objectId: 'host', kind: 'panel', dialogueIndicator: { version: 1, targetId: 'words', parameterId: 'picture', width: 24 } })];
  assert.deepEqual(dialogue()?.indicator, { assetId: '', width: 24, parameterId: 'picture' });
  assert.deepEqual(media, new Set(['sun']));
  assert.deepEqual(warnings, []);
});

test('结束页与标题共用按钮投影，按用途限制操作且保留状态皮肤', () => {
  const { project, title, problems } = fixture();
  project.ui.components = [component('begin', { page: 'main', kind: 'button', action: 'start' }),
    component('home', { page: 'gameOver', kind: 'button', action: 'mainMenu', skin: { idle: 'day', hover: 'sun' } }),
    component('unknown', { page: 'gameOver', kind: 'button', action: 'preferences' })];
  const result = title();
  assert.deepEqual(problems, []);
  assert.ok(result.ending);
  assert.deepEqual(result.ending.items.map(item => item.button?.action), ['mainMenu', 'unsupported']);
  assert.deepEqual(result.ending.items[0].frame, result.items[0].frame);
  assert.equal(result.ending.items[0].states?.pressed, 'sun');
});
