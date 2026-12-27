import assert from 'node:assert/strict';
import test from 'node:test';
import { gameRuntimeVisualPage } from '../src/core/game-runtime';
import { addGameRuntimeUiObject, ensureGameRuntimeUiPage } from '../src/core/game-runtime-ui';
import { createProject, projectSchema, uiComponentLimit, type Project } from '../src/core/model';
import { createParameterHud, createParameterProgress, editableProgressRange, parameterHudPlacement, parameterProgressPlacement, parameterProgressRange, updateParameterProgress } from '../src/core/parameter-hud';
import { parameterHudVisibility, setParameterHudVisibility } from '../src/core/parameter-hud-visibility';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { prepareStoryHud, storyHudProgress, storyHudText, storyHudVisible } from '../src/core/story-hud';
import { insertUiObject, uiObjectMembers } from '../src/core/ui-objects';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { calculate } from './fixtures/godot-ui-events';
import { validateProject } from '../src/core/validate';
import { parseProject } from '../src/desktop/project-store';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = createProject('常驻画布');
  project.variables.push(
    { id: 'score', name: '名望', type: 'number', initial: 1, persistent: false, setting: { unit: '点' } },
    { id: 'flag', name: '有信', type: 'boolean', initial: false, persistent: false },
    { id: 'route', name: '去处', type: 'string', initial: '夜宴', persistent: false },
    { id: 'ratio', name: '进度', type: 'number', initial: .375, persistent: false, setting: { display: 'percent' } },
  );
  return project;
}

function display(project: Project, id: string) {
  const placement = createParameterHud(project, id);
  const page = gameRuntimeVisualPage(project)!;
  return { ...placement, page, root: page.components.find(item => item.id === placement.rootId)!, member: page.components.find(item => item.id === placement.memberId)! };
}

test('从空工程一次创建常驻文字，重复定位不覆盖样式，撤销重做和读盘保留稳定引用', () => {
  const project = fixture();
  const original = structuredClone(project);
  assert.equal(compileGodotStory(project, {}, 'old').book.hud, undefined);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('显示在游戏画面', draft => { createParameterHud(draft, 'score'); }, { separate: true });
  const saved = parseProject(JSON.parse(JSON.stringify(history.project))).project;
  const placement = parameterHudPlacement(saved, 'score');
  assert.ok(placement.rootId && placement.memberId && placement.pageId);
  assert.equal(saved.ui.customPages.length, 1);
  assert.equal(gameRuntimeVisualPage(saved)?.components.length, 2);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  const member = gameRuntimeVisualPage(saved)!.components[1];
  member.style!.textColor = '#123456';
  const before = structuredClone(saved);
  assert.deepEqual(createParameterHud(saved, 'score'), placement);
  assert.deepEqual(saved, before);
  const old = { kind: 'variable', id: 'score' } as const;
  assert.ok(scopedReferenceUses(saved, old).some(reference => reference.path.includes('propertyControls')));
  const replaced = rewriteScopedProjectIdentity(saved, old, 'renamed');
  assert.equal(gameRuntimeVisualPage(replaced)!.components[1].propertyControls?.text?.parameterId, 'renamed');
  history.undo();
  assert.deepEqual(history.project, original);
  history.redo();
  assert.deepEqual(parameterHudPlacement(history.project, 'score'), placement);
});

test('常驻参数文字传递完整阴影，颜色透明度不重复合成', () => {
  const project = fixture();
  const { member } = display(project, 'score');
  const shadow = { shadowX: -4, shadowY: 2.5, shadowBlur: 12, shadowSpread: 3, shadowOpacity: .6, shadowColor: '#33224480' };
  member.style = { ...member.style, ...shadow, outlineOpacity: .5, outlineColor: '#13203080' };
  const { book } = compileGodotStory(projectSchema.parse(project), {}, 'hud-effects');
  const style = book.hud!.layers[0].style;
  for (const [key, value] of Object.entries(shadow)) assert.equal(style[key as keyof typeof shadow], value);
  assert.equal(style.outlineColor, '#13203080');
  assert.equal(style.outlineOpacity, .5);
  assert.equal(Math.round(128 * style.outlineOpacity), 0x40);
});

test('多个参数按空位排列，数值单位、百分比、开关和文字跟随运行值', () => {
  const project = fixture();
  for (const id of ['score', 'flag', 'route', 'ratio']) createParameterHud(project, id);
  const { items, warnings } = prepareStoryHud(project);
  assert.deepEqual(warnings, []);
  assert.equal(items.length, 4);
  const { book, diagnostics } = compileGodotStory(project, { variables: { score: 3, flag: true, route: '庭院' } }, 'test');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.hud?.layers.map(layer => layer.id), items.map(item => item.id));
  for (const [index, layer] of book.hud!.layers.entries()) {
    const item = items[index];
    assert.equal(layer.kind, item.kind);
    assert.deepEqual(layer.bindings?.text?.parameters, [item.parameterId]);
    assert.equal(layer.bindings?.text?.initial, storyHudText(item, book.variables));
    assert.deepEqual(layer.frame.matrix.slice(4), [item.rect.x, item.rect.y]);
    assert.deepEqual([layer.frame.width, layer.frame.height], [item.rect.width, item.rect.height]);
  }
  assert.deepEqual(items.map(item => storyHudText(item, book.variables)), ['名望　3点', '有信　开启', '去处　庭院', '进度　37.5%']);
  for (const [index, item] of items.entries()) {
    assert.ok(item.rect.x >= 0 && item.rect.y >= 0 && item.rect.x + item.rect.width <= project.width);
    if (index) assert.ok(item.rect.y >= items[index - 1].rect.y + items[index - 1].rect.height);
  }
  const { member } = display(project, 'score');
  member.propertyControls!.text.format = { version: 1, zeroText: '暂无名望', prefix: '共', suffix: '点', decimals: 1, trimZeros: false };
  const [custom] = prepareStoryHud(project).items;
  assert.equal(storyHudText(custom, { score: 0 }), '暂无名望');
  assert.equal(storyHudText(custom, { score: -1.25 }), '共-1.3点');
  assert.equal(storyHudText(custom, { score: 2 }), '共2.0点');
});

test('常驻画布按父子位置、图层和显示条件投影，开关可覆盖静态隐藏', () => {
  const project = fixture();
  const page = ensureGameRuntimeUiPage(project);
  const parent = insertUiObject(project, page.id, undefined, { name: '父对象', x: .25, y: .25, width: .5, height: .5 });
  parent.active = false;
  parent.style = { opacity: .5 };
  parent.propertyControls = { active: { mode: 'follow', parameterId: 'flag' } };
  const { root, member } = display(project, 'score');
  Object.assign(root, { parentId: parent.id, x: .25, y: 0, width: .5, height: .5 });
  root.visibleWhen = { kind: 'compare', variableId: 'score', operator: 'gt', value: 3 };
  member.style!.opacity = .8;
  const { items, warnings } = prepareStoryHud(project);
  assert.deepEqual(warnings, []);
  assert.equal(items.length, 1);
  const [item] = items;
  assert.deepEqual(item.rect, { x: 480, y: 180, width: 320, height: 180 });
  assert.equal(item.opacity, .4);
  assert.equal(storyHudVisible(item, { flag: false, score: 10 }), false);
  assert.equal(storyHudVisible(item, { flag: true, score: 3 }), false);
  assert.equal(storyHudVisible(item, { flag: true, score: 4 }), true);
  parent.visible = false;
  assert.deepEqual(prepareStoryHud(project).items, []);
});

test('图片和字体按需加入 Godot 资源，复杂控件单独警告并保留可用项', () => {
  const project = fixture();
  const { page, member } = display(project, 'flag');
  member.style!.fontAssetId = 'title_font';
  project.assets.push({ id: 'title_font', name: '标题字', path: 'assets/title.ttf', kind: 'font' },
    { id: 'icon', name: '图标', path: 'assets/coin.png', kind: 'image' });
  insertUiObject(project, page.id, 'image', { assetId: 'icon', imageMode: 'image', layer: -1 });
  const unsupported = insertUiObject(project, page.id, 'button', { text: '打开背包' });
  const { book, media, diagnostics, warnings } = compileGodotStory(projectSchema.parse(project), {}, 'test');
  assert.deepEqual(diagnostics, []);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].ui?.customPageId, page.id);
  assert.equal(warnings[0].ui?.componentId, page.components.find(item => item.objectId === unsupported.id)?.id);
  assert.equal(warnings[0].severity, 'warning');
  assert.deepEqual(book.hud?.layers.map(item => item.kind), ['image', 'text']);
  assert.equal(book.hud?.layers[0].assetId, 'icon');
  assert.ok(media.has('icon') && media.has('title_font'));
});

test('常驻画布与普通页面共用点击蓝图、设置、快捷键、动态启用和旋转布局', () => {
  const project = fixture();
  const page = ensureGameRuntimeUiPage(project);
  const root = insertUiObject(project, page.id, 'button', { text: '发送信号', x: .2, y: .2, width: .15, height: .1 });
  root.layout = { version: 1, rotation: 15 };
  const [signal] = uiObjectMembers(page.components, root.id);
  assert.equal(signal.action, undefined, '常驻按钮不应默认关闭页面');
  signal.enabledWhen = { kind: 'compare', variableId: 'flag', operator: 'eq', value: true };
  const graph = createUiEventGraph(project, page.id, page.name);
  const click = ensureUiClickEvent(project, graph, signal.id, page.id);
  calculate(graph, click, 'score', 'add', 1);
  insertUiObject(project, page.id, 'button', { action: 'preferences', text: '设置', shortcut: 'K_j' });
  const { book, diagnostics, warnings } = compileGodotStory(projectSchema.parse(project), {}, 'hud-click');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  assert.equal(book.hud?.pageId, page.id);
  const layer = book.hud!.layers.find(item => item.id === signal.id)!;
  assert.notEqual(layer.frame.matrix[1], 0);
  assert.deepEqual(layer.bindings?.enabled?.parameters, ['flag']);
  assert.equal(layer.bindings?.enabled?.initial, false);
  assert.equal(layer.button?.action, 'blueprint');
  assert.equal(layer.button?.events?.length, 1);
  assert.ok(book.uiEvents?.entries[layer.button!.events![0]]);
  const settings = book.hud!.layers.find(item => item.button?.action === 'preferences');
  assert.equal(settings?.button?.shortcut, 'J');
});

test('已停用的常驻对象不绘制、不编译子按钮、不收集其资源，重新启用恢复', () => {
  const project = fixture();
  const { object, root } = addGameRuntimeUiObject(project, '控制面板');
  const page = gameRuntimeVisualPage(project)!;
  const child = insertUiObject(project, page.id, 'button', { action: 'load', text: '读档', parentId: root.id });
  const [member] = uiObjectMembers(page.components, child.id);
  project.assets.push({ id: 'button_icon', name: '图标', path: 'assets/button.png', kind: 'image' });
  member.assetId = 'button_icon';
  object.enabled = false;
  const paused = compileGodotStory(project, {}, 'hud-disabled');
  assert.equal(paused.book.hud, undefined);
  assert.equal(paused.media.has('button_icon'), false);
  object.enabled = true;
  const enabled = compileGodotStory(project, {}, 'hud-enabled');
  assert.equal(enabled.book.hud?.layers[0].button?.action, 'load');
  assert.equal(enabled.media.has('button_icon'), true);
});

test('文字和进度条独立定位，负数范围和越界值只影响画面，改名后读盘仍跟随', () => {
  const project = fixture();
  const original = structuredClone(project.variables);
  const label = createParameterHud(project, 'score');
  const bar = createParameterProgress(project, 'score', { min: -20, max: 40 });
  assert.deepEqual(project.variables, original);
  assert.equal(label.pageId, bar.pageId);
  assert.notEqual(label.rootId, bar.rootId);
  assert.deepEqual(parameterHudPlacement(project, 'score'), label);
  const snapshot = structuredClone(project);
  assert.deepEqual(createParameterProgress(project, 'score', { min: 0, max: 1 }), bar);
  assert.deepEqual(project, snapshot);
  const identity = { kind: 'variable', id: 'score' } as const;
  assert.ok(scopedReferenceUses(project, identity).some(reference => reference.path.includes('stack')));
  const renamed = rewriteScopedProjectIdentity(project, identity, 'reputation');
  const saved = parseProject(JSON.parse(JSON.stringify(renamed))).project;
  assert.deepEqual(parameterProgressPlacement(saved, 'reputation'), bar);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  const { items, warnings } = prepareStoryHud(saved);
  assert.deepEqual(warnings, []);
  const caption = items.find(item => item.id === label.memberId)!;
  const progress = items.find(item => item.id === bar.memberId)!;
  assert.equal(progress.kind, 'progress');
  assert.equal(progress.value, .35);
  assert.equal(progress.rect.x, caption.rect.x);
  assert.equal(progress.rect.width, caption.rect.width);
  assert.ok(progress.rect.y >= caption.rect.y + caption.rect.height);
  for (const [reputation, expected] of [[-100, 0], [-20, 0], [-5, .25], [10, .5], [40, 1], [86, 1]]) {
    const values = Object.freeze({ reputation });
    assert.equal(storyHudProgress(progress, values), expected);
    assert.equal(storyHudText(caption, values), `名望　${reputation}点`);
  }
  const { book, diagnostics } = compileGodotStory(saved, { variables: { reputation: -5 } }, 'test');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.hud?.layers.map(layer => layer.id), items.map(item => item.id));
  const compiled = book.hud?.layers.find(layer => layer.id === bar.memberId)?.bindings?.value;
  assert.ok(compiled && 'base' in compiled);
  assert.deepEqual(compiled.parameters, ['reputation']);
  assert.deepEqual(compiled.modifiers, progress.modifiers);
  assert.equal(compiled.initial, .25);
  assert.equal(storyHudProgress(progress, book.variables), .25);
});

test('进度条沿用百分比范围和作者调整后的数值修改器，支持直接比例', () => {
  const project = fixture();
  const ratio = project.variables.find(item => item.id === 'ratio')!;
  assert.deepEqual(parameterProgressRange(ratio), { min: 0, max: 1 });
  const bar = createParameterProgress(project, ratio.id);
  const member = gameRuntimeVisualPage(project)!.components.find(item => item.id === bar.memberId)!;
  assert.equal(member.value, .375);
  const stack = member.propertyControls!.value.stack!;
  assert.ok(stack.modifiers);
  stack.modifiers.push({ id: 'double', kind: 'number', operation: 'multiply', value: 2 },
    { id: 'ignored', kind: 'number', operation: 'subtract', value: .25, enabled: false });
  const hud = prepareStoryHud(projectSchema.parse(project));
  assert.deepEqual(hud.warnings, []);
  assert.equal(storyHudProgress(hud.items[0], { ratio: .375 }), .75);
  assert.equal(storyHudProgress(hud.items[0], { ratio: .75 }), 1);
  member.propertyControls = { value: { mode: 'follow', parameterId: ratio.id } };
  assert.deepEqual(parameterProgressPlacement(project, ratio.id), bar);
  assert.equal(storyHudProgress(prepareStoryHud(project).items[0], { ratio: .375 }), .375);
  member.propertyControls.value.parameterId = 'missing';
  const unavailable = prepareStoryHud(project);
  assert.equal(unavailable.items.length, 0);
  assert.equal(unavailable.warnings[0].ui?.componentId, bar.memberId);
});

test('原地修改范围保留位置、样式、文字和参数，撤销重做及重开后按新范围换算', () => {
  const project = fixture();
  const { page, member: caption } = display(project, 'score');
  const original = { min: 0, max: 10 }, edited = { min: -2, max: 2 };
  const bar = createParameterProgress(project, 'score', original);
  const member = page.components.find(item => item.id === bar.memberId)!;
  const root = page.components.find(item => item.id === bar.rootId)!;
  root.x = .4;
  member.style!.selectedBackground = '#123456';
  member.propertyControls!.value.stack!.modifiers![1].enabled = true;
  const before = structuredClone(project);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('修改进度条范围', draft => updateParameterProgress(draft, 'score', bar.memberId, original, edited), { separate: true });
  const after = structuredClone(history.project);
  history.undo();
  assert.deepEqual(history.project, before);
  history.redo();
  assert.deepEqual(history.project, after);
  const saved = parseProject(JSON.parse(JSON.stringify(history.project))).project;
  assert.deepEqual(parameterProgressPlacement(saved, 'score'), bar);
  assert.deepEqual(saved.variables, before.variables);
  const components = gameRuntimeVisualPage(saved)!.components;
  assert.deepEqual(components.find(item => item.id === caption.id), caption);
  assert.deepEqual(components.find(item => item.id === root.id), root);
  const changed = components.find(item => item.id === bar.memberId)!;
  assert.deepEqual(changed.style, member.style);
  assert.deepEqual(editableProgressRange(changed), edited);
  assert.equal(changed.propertyControls!.value.stack!.modifiers![1].enabled, true);
  assert.equal(changed.value, .75);
  const { book, diagnostics } = compileGodotStory(saved, { variables: { score: -1 } }, 'test');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.hud!.layers.find(item => item.id === bar.memberId)?.bindings?.value?.initial, .25);
  assert.equal(book.hud!.layers.find(item => item.id === caption.id)?.bindings?.text?.initial, '名望　-1点');
});

test('过期范围、已更换的组件和无效输入均不会留下部分写入', () => {
  const project = fixture();
  const range = { min: 0, max: 10 }, edited = { min: 1, max: 5 };
  const { memberId } = createParameterProgress(project, 'score', range);
  const before = structuredClone(project);
  updateParameterProgress(project, 'score', memberId, range, range);
  assert.throws(() => updateParameterProgress(project, 'score', memberId, range, { min: 6, max: 5 }), /最大值/);
  assert.throws(() => updateParameterProgress(project, 'score', memberId, edited, range), /已变化/);
  assert.throws(() => updateParameterProgress(project, 'score', 'removed', range, edited), /已变化/);
  assert.throws(() => updateParameterProgress(project, 'ratio', memberId, range, edited), /已变化/);
  assert.deepEqual(project, before);
});

test('直接关联和自定义换算只允许定位，不能从参数面板覆盖公式', () => {
  const source = fixture();
  const range = { min: 0, max: 10 };
  const bar = createParameterProgress(source, 'score', range);
  for (const variant of ['direct', 'extra', 'disabled', 'renamed', 'offset', 'divisor', 'mixed']) {
    const project = structuredClone(source);
    const member = gameRuntimeVisualPage(project)!.components.find(item => item.id === bar.memberId)!;
    const rows = member.propertyControls!.value.stack!.modifiers!;
    if (variant === 'direct') member.propertyControls!.value = { mode: 'follow', parameterId: 'score' };
    if (variant === 'extra') rows.push({ id: 'bonus', kind: 'number', operation: 'add', value: .1 });
    if (variant === 'disabled') rows[0].enabled = false;
    if (variant === 'renamed') rows[1].id = 'custom';
    if (variant === 'offset' && rows[1].kind === 'number') rows[1].value = 1;
    if (variant === 'divisor' && rows[2].kind === 'number') rows[2].value = 20;
    if (variant === 'mixed') member.propertyControls!.value.preferenceCharacterId = 'actor';
    const before = structuredClone(project);
    assert.deepEqual(parameterProgressPlacement(project, 'score'), bar);
    assert.equal(editableProgressRange(member), undefined, variant);
    assert.throws(() => updateParameterProgress(project, 'score', bar.memberId, range, { min: 2, max: 4 }), /已变化/);
    assert.deepEqual(project, before);
  }
});

test('锁定进度条、所属对象或祖先后仍可定位但不允许改范围', () => {
  const project = fixture();
  const page = ensureGameRuntimeUiPage(project);
  const parent = insertUiObject(project, page.id);
  const range = { min: 0, max: 10 };
  const bar = createParameterProgress(project, 'score', range);
  page.components.find(item => item.id === bar.rootId)!.parentId = parent.id;
  for (const id of [bar.memberId, bar.rootId, parent.id]) {
    const component = page.components.find(item => item.id === id)!;
    component.editor = { locked: true };
    const before = structuredClone(project);
    assert.deepEqual(parameterProgressPlacement(project, 'score'), bar);
    assert.throws(() => updateParameterProgress(project, 'score', bar.memberId, range, { min: 1, max: 4 }), /锁定/);
    assert.deepEqual(project, before);
    delete component.editor;
  }
});

test('文字和进度条使用同一开关的相反状态，读盘、改名、解除与撤销各自独立', () => {
  const project = fixture();
  const caption = createParameterHud(project, 'score');
  const progress = createParameterProgress(project, 'score');
  const text = parameterHudVisibility(project, 'score', 'text').target!;
  const bar = parameterHudVisibility(project, 'score', 'progress').target!;
  setParameterHudVisibility(project, text, { variableId: 'flag', value: false });
  setParameterHudVisibility(project, bar, { variableId: 'flag', value: true });
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'variable', id: 'flag' }, 'lit');
  const saved = parseProject(JSON.parse(JSON.stringify(renamed))).project;
  assert.deepEqual(validateProject(saved).filter(item => item.severity === 'error'), []);
  const { book, warnings } = compileGodotStory(saved, {}, 'test');
  assert.deepEqual(warnings, []);
  assert.equal(book.hud?.layers.length, 2);
  for (const lit of [true, false]) {
    const compiled = compileGodotStory(saved, { variables: { lit } }, 'hud-visibility');
    const visible = compiled.book.hud!.layers.filter(item => item.gates?.every(gate => gate.initial === true));
    assert.deepEqual(visible.map(item => item.id), [lit ? progress.memberId : caption.memberId]);
    assert.deepEqual(visible[0].gates?.[0].parameters, ['lit']);
    assert.deepEqual(prepareStoryHud(saved).items.filter(item => storyHudVisible(item, { lit })).map(item => item.id), [visible[0].id]);
  }
  const gated = parameterHudVisibility(saved, 'score', 'progress').target!;
  assert.deepEqual(gated.gate, { variableId: 'lit', value: true });
  const history = new ProjectEditHistory(saved, { allow: () => true, reset() {} }, () => {});
  history.commit('解除进度条显示条件', draft => setParameterHudVisibility(draft, gated), { separate: true });
  assert.equal(parameterHudVisibility(history.project, 'score', 'progress').target?.gate, undefined);
  assert.deepEqual(parameterHudVisibility(history.project, 'score', 'text').target?.gate, { variableId: 'lit', value: false });
  history.undo();
  assert.deepEqual(history.project, saved);
});

test('显示条件只接受当前作品的普通剧情开关，旧面板不会覆盖后来的修改', () => {
  const project = fixture();
  project.variables.push({ id: 'local', name: '本机', type: 'boolean', initial: true, persistent: true });
  createParameterHud(project, 'score');
  const target = parameterHudVisibility(project, 'score', 'text').target!;
  const before = structuredClone(project);
  for (const variableId of ['local', 'route', 'score', 'missing']) {
    assert.throws(() => setParameterHudVisibility(project, target, { variableId, value: true }), /剧情开关/);
  }
  assert.deepEqual(project, before);
  setParameterHudVisibility(project, target, { variableId: 'flag', value: true });
  const after = structuredClone(project);
  const current = parameterHudVisibility(project, 'score', 'text').target!;
  for (const stale of [target, { ...current, projectId: 'other' }, { ...current, memberId: 'missing' }, { ...current, rootId: 'other' }]) {
    assert.throws(() => setParameterHudVisibility(project, stale), /变化/);
  }
  assert.deepEqual(project, after);
});

test('不覆盖画布上已有的显隐来源、组合条件和锁定状态，保留父级显示约束', () => {
  const project = fixture();
  const { member, root } = display(project, 'score');
  const target = parameterHudVisibility(project, 'score', 'text').target!;
  const reject = () => {
    const before = structuredClone(project);
    assert.equal(parameterHudVisibility(project, 'score', 'text').target, undefined);
    assert.throws(() => setParameterHudVisibility(project, target, { variableId: 'flag', value: true }), /锁定|画布/);
    assert.deepEqual(project, before);
  };
  root.editor = { locked: true };
  reject();
  delete root.editor;
  member.visible = false;
  reject();
  delete member.visible;
  member.propertyControls!.visible = { mode: 'follow', parameterId: 'flag' };
  reject();
  delete member.propertyControls!.visible;
  member.visibleWhen = { kind: 'not', condition: { kind: 'compare', variableId: 'flag', operator: 'eq', value: false } };
  reject();
  delete member.visibleWhen;
  root.visibleWhen = { kind: 'compare', variableId: 'score', operator: 'gt', value: 2 };
  setParameterHudVisibility(project, target, { variableId: 'flag', value: true });
  const item = prepareStoryHud(project).items[0];
  assert.equal(storyHudVisible(item, { score: 1, flag: true }), false);
  assert.equal(storyHudVisible(item, { score: 3, flag: false }), false);
  assert.equal(storyHudVisible(item, { score: 3, flag: true }), true);
});

test('常驻图层同时检查同一组件的显隐接线和显示条件', () => {
  const project = fixture();
  const page = ensureGameRuntimeUiPage(project);
  const root = insertUiObject(project, page.id, 'image', { imageMode: 'color' });
  const [member] = uiObjectMembers(page.components, root.id);
  member.propertyControls = { visible: { mode: 'follow', parameterId: 'flag' } };
  member.visibleWhen = { kind: 'compare', variableId: 'score', operator: 'gt', value: 2 };
  for (const flag of [false, true]) {
    for (const score of [1, 3]) {
      const { book, diagnostics, warnings } = compileGodotStory(project, { variables: { flag, score } }, 'hud-two-gates');
      assert.deepEqual(diagnostics, []);
      assert.deepEqual(warnings, []);
      const gates = book.hud?.layers.find(layer => layer.id === member.id)?.gates;
      assert.deepEqual(gates?.map(gate => gate.parameters), [['flag'], ['score']]);
      assert.equal(gates?.every(gate => gate.initial === true), flag && score > 2);
    }
  }
  member.visibleWhen = { kind: 'compare', variableId: 'missing', operator: 'eq', value: true };
  const { book, warnings } = compileGodotStory(project, { variables: { flag: true } }, 'hud-bad-condition');
  assert.ok(warnings.some(issue => issue.ui?.componentId === member.id && /条件引用无效/.test(issue.message)));
  assert.deepEqual(book.hud?.layers.find(layer => layer.id === member.id)?.gates?.map(gate => gate.initial), [true, false]);
});

test('常驻画布的条件和属性都参与自动排列，错误的启用来源保持停用', () => {
  const project = fixture();
  const page = ensureGameRuntimeUiPage(project);
  const parent = insertUiObject(project, page.id, undefined, { layout: { version: 1, flow: 'vertical' } });
  const first = insertUiObject(project, page.id, 'image', { imageMode: 'color', parentId: parent.id });
  const second = insertUiObject(project, page.id, 'button', { action: 'preferences', text: '设置', parentId: parent.id });
  first.visibleWhen = { kind: 'compare', variableId: 'score', operator: 'gt', value: 2 };
  const [button] = uiObjectMembers(page.components, second.id);
  button.enabledWhen = { kind: 'compare', variableId: 'score', operator: 'gt', value: 0 };
  const initial = compileGodotStory(project, {}, 'hud-flow');
  assert.deepEqual(initial.warnings, []);
  assert.equal(initial.book.hud?.layers.find(layer => layer.id === button.id)?.frame.layoutId, page.id + '/' + button.id);
  const firstId = page.id + '/' + first.id;
  assert.equal(initial.book.hud?.layout?.nodes.find(node => node.id === firstId)?.bindings?.visibleWhen.initial, false);
  first.propertyControls = { visible: { mode: 'follow', parameterId: 'flag' } };
  button.propertyControls = { enabled: { mode: 'follow', parameterId: 'gone' } };
  const { book, warnings } = compileGodotStory(project, { variables: { score: 3 } }, 'hud-flow-gated');
  const bindings = book.hud?.layout?.nodes.find(node => node.id === firstId)?.bindings;
  assert.equal(bindings?.visible.initial, false);
  assert.equal(bindings?.visibleWhen.initial, true);
  assert.equal(book.hud?.layers.find(layer => layer.id === button.id)?.bindings?.enabled?.initial, false);
  assert.ok(warnings.some(issue => issue.ui?.componentId === button.id && issue.message.includes('停用按钮')));
});

test('无效范围和非数值参数不会创建画布或遗留对象', () => {
  const project = fixture();
  const original = structuredClone(project);
  for (const [min, max] of [[3, 3], [2, 1], [NaN, 1], [0, Infinity], [-Number.MAX_VALUE, Number.MAX_VALUE]]) {
    assert.throws(() => createParameterProgress(project, 'score', { min, max }), /最大值/);
  }
  for (const id of ['flag', 'route']) assert.throws(() => createParameterProgress(project, id), /数值/);
  assert.deepEqual(project, original);
});

test('页面上限、控件不足、错误参数和丢失画布均无残留变更', () => {
  const project = fixture();
  project.variables.push({ id: 'saved', name: '本机', type: 'number', initial: 0, persistent: true },
    { id: 'image', name: '图', type: 'asset', assetKind: 'image', initial: '', persistent: false });
  const reject = (id: string, reason: RegExp) => {
    const before = structuredClone(project);
    assert.throws(() => createParameterHud(project, id), reason);
    assert.deepEqual(project, before);
  };
  for (const id of ['saved', 'image', 'not_found']) reject(id, /普通剧情|不存在/);
  const page = ensureGameRuntimeUiPage(project);
  const root = insertUiObject(project, page.id);
  while (page.components.length < uiComponentLimit - 1) page.components.push({ ...root, id: `root_${page.components.length}` });
  reject('score', /剩余位置不足/);
  project.ui.customPages = [];
  reject('score', /恢复/);
  delete project.gameRuntime;
  project.ui.customPages = Array.from({ length: 64 }, (_, index) => ({ id: `page_${index}`, name: `页面${index}`, components: [], modal: false }));
  reject('score', /上限/);
});
