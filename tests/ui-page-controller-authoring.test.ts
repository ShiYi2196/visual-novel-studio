import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, effectiveUiComponents, projectSchema, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { replacesVoiceSlider } from '../src/core/preferences';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { establishUiPageController, takeOverRemainingUiPageController, uiPageControllerTakeoverPreview } from '../src/core/ui-page-controller-authoring';

function component(id: string, page: UiComponent['page'], kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent {
  return { id, page, kind, text: '', x: .1, y: .2, width: .7, height: .6, ...patch };
}

function controller(id: string, page: UiComponent['page'], config: Partial<NonNullable<UiComponent['controller']>> = {}): UiComponent {
  return component(id, page, 'panel', { objectRoot: true, controller: { version: 1, routes: [], ...config } });
}

test('an explicit transaction takes over a legacy list in place and can reassign it without duplicating the widget', () => {
  const original = createProject();
  const root = component('frame', 'history', 'panel', { objectRoot: true });
  const list = component('history', 'history', 'historyList', {
    objectId: root.id, x: 0, y: 0, width: 1, height: 1,
    name: '回看记录', style: { opacity: .7 }, list: { historyLayout: 'columns', historyNameWidth: 180 },
  });
  const otherPanel = component('new_area', 'history', 'panel');
  const unrelated = component('decor', 'history', 'text', { text: '静态装饰', parentId: root.id });
  original.schemaVersion = 13;
  original.ui.components.push(root, list, unrelated, otherPanel);
  const plan = uiPageControllerTakeoverPreview(original, 'ui:history');
  assert.deepEqual(plan.entries.map(entry => entry.route), [{ kind: 'view', view: 'historyList', targetId: list.id }]);
  const next = mutateProject(original, draft => { establishUiPageController(draft, 'ui:history'); });
  assert.equal(original.ui.components[1].kind, 'historyList');
  assert.equal(next.schemaVersion, 14);
  assert.equal(next.ui.components[1].kind, 'panel');
  assert.deepEqual(next.ui.components[1], { ...list, kind: 'panel' });
  assert.equal(next.ui.components[2], unrelated);
  assert.equal(next.ui.pages, undefined);
  const owner = next.ui.components.find(item => item.controller)!;
  assert.match(owner.name!, /对话历史控制器/);
  assert.ok(owner.objectRoot);
  assert.equal(owner.parentId, undefined);
  const overview = resolveUiControllerPage(next, next.ui.components);
  assert.deepEqual(overview.problems, []);
  assert.deepEqual(overview.components[1], list);
  assert.equal(establishUiPageController(next, 'ui:history').id, owner.id);
  assert.equal(next.ui.components.filter(item => item.controller).length, 1);
  assert.equal(projectSchema.parse(next).ui.components.find(item => item.id === owner.id)?.controller?.routes[0].targetId, list.id);

  owner.controller!.routes[0].targetId = otherPanel.id;
  const moved = resolveUiControllerPage(next, next.ui.components);
  assert.deepEqual(moved.problems, []);
  assert.deepEqual(moved.components.filter(item => item.kind === 'historyList').map(item => item.id), [otherPanel.id]);
  assert.equal(moved.components.find(item => item.id === list.id)?.kind, 'panel');
  assert.equal(next.ui.components.find(item => item.id === list.id)?.objectId, root.id);
});

test('custom pages take over equivalent actions, writable input, and plain display while preserving complex and locked fields', () => {
  const project = createProject();
  const customId = 'custom_panel';
  const title = component('custom_text', 'custom', 'text', { text: '旧文字', propertyControls: { text: { mode: 'follow', parameterId: 'title_var' } } });
  const formatted = component('formatted_text', 'custom', 'text', { text: '旧格式', propertyControls: { text: { mode: 'follow', parameterId: 'title_var', format: { version: 1, prefix: '§' } } } });
  const photo = component('photo', 'custom', 'image', { assetParameterId: 'photo_var' });
  const meter = component('meter', 'custom', 'progress', { propertyControls: { value: { mode: 'follow', parameterId: 'score_var' } } });
  const inputRoot = component('input_root', 'custom', 'panel', { objectRoot: true });
  const input = component('input', 'custom', 'preferenceChoice', { objectId: inputRoot.id, x: 0, y: 0, width: 1, height: 1, parameterId: 'title_var', input: { placeholder: '请输入', maxLength: 30 } });
  const button = component('button', 'custom', 'button', { action: 'return', parentId: inputRoot.id });
  const locked = component('locked', 'custom', 'button', { action: 'history', editor: { locked: true } });
  const graphButton = component('graph_button', 'custom', 'button', { action: 'blueprint', blueprintId: 'script' });
  project.variables.push(
    { id: 'title_var', type: 'string', name: '标题', initial: '正文', persistent: false },
    { id: 'photo_var', type: 'asset', assetKind: 'image', name: '照片', initial: '', persistent: false },
    { id: 'score_var', type: 'number', name: '分数', initial: .5, persistent: false },
  );
  project.ui.customPages.push({ id: customId, name: '记录页', modal: true, components: [title, formatted, photo, meter, inputRoot, input, button, locked, graphButton] });
  const preview = uiPageControllerTakeoverPreview(project, customId);
  assert.deepEqual(preview.entries.map(entry => entry.route.kind), ['display', 'display', 'display', 'input', 'action']);
  assert.equal(preview.preserved.length, 3);
  const owner = establishUiPageController(project, customId);
  const saved = project.ui.customPages[0].components;
  const projected = resolveUiControllerPage(project, saved);
  assert.deepEqual(projected.problems, []);
  assert.equal(saved.find(item => item.id === title.id)?.propertyControls, undefined);
  assert.equal(saved.find(item => item.id === title.id)?.text, title.text);
  assert.equal(saved.find(item => item.id === photo.id)?.assetParameterId, undefined);
  assert.equal(saved.find(item => item.id === input.id)?.parameterId, undefined);
  assert.equal(saved.find(item => item.id === button.id)?.action, undefined);
  assert.equal(saved.find(item => item.id === button.id)?.parentId, inputRoot.id);
  assert.equal(saved.find(item => item.id === formatted.id), formatted);
  assert.equal(saved.find(item => item.id === locked.id), locked);
  assert.equal(saved.find(item => item.id === graphButton.id), graphButton);
  assert.equal(projected.components.find(item => item.id === input.id)?.parameterId, 'title_var');
  assert.deepEqual(projected.components.find(item => item.id === input.id)?.input, input.input);
  assert.equal(projected.components.find(item => item.id === photo.id)?.assetParameterId, 'photo_var');
  assert.equal(projected.components.find(item => item.id === button.id)?.action, 'return');
  assert.equal(owner.controller?.routes.length, 5);
});

test('legacy button takeover owns blueprint and fixed setting parameters without overriding click events', () => {
  const project = createProject();
  const graph = createBlueprintGraph('function', '旧按钮蓝图');
  const event = createBlueprintGraph('ui', '额外点击事件');
  project.blueprints.push(graph, event);
  project.characters.push({ id: 'hero', name: '主角', color: '#ffffff', expressions: [] });
  const play = component('play', 'main', 'button', { action: 'blueprint', blueprintId: graph.id, events: { beforeClick: event.id }, clickMode: 'append' });
  const volume = component('volume', 'main', 'button', { action: 'setPlayerPreference', preference: 'characterVolume', preferenceValue: 0, preferenceCharacterId: 'hero' });
  const fullscreen = component('fullscreen', 'main', 'button', { action: 'setPlayerPreference', preference: 'fullscreen', preferenceValue: false });
  const nextPlay = component('next_play', 'main', 'button');
  const nextVolume = component('next_volume', 'main', 'button');
  const mixed = component('mixed', 'main', 'button', { action: 'blueprint', blueprintId: graph.id, preference: 'fullscreen', preferenceValue: true });
  const unknown = component('unknown', 'main', 'button', { action: 'setPlayerPreference', preference: 'characterVolume', preferenceValue: .42, preferenceCharacterId: 'missing' });
  project.ui.components.push(play, volume, fullscreen, nextPlay, nextVolume, mixed, unknown);

  const preview = uiPageControllerTakeoverPreview(project, 'ui:main');
  assert.deepEqual(preview.entries.map(entry => entry.route), [
    { kind: 'action', targetId: play.id, action: 'blueprint', blueprintId: graph.id },
    { kind: 'action', targetId: volume.id, action: 'setPlayerPreference', preference: 'characterVolume', preferenceValue: 0, characterId: 'hero' },
    { kind: 'action', targetId: fullscreen.id, action: 'setPlayerPreference', preference: 'fullscreen', preferenceValue: false },
  ]);
  assert.equal(preview.preserved.length, 2);
  const owner = establishUiPageController(project, 'ui:main');
  assert.deepEqual(owner.controller?.routes, preview.entries.map(entry => entry.route));
  const authored = project.ui.components;
  assert.deepEqual(authored[0], { ...component(play.id, 'main', 'button'), events: play.events, clickMode: play.clickMode });
  assert.deepEqual(authored[1], component(volume.id, 'main', 'button'));
  assert.deepEqual(authored[2], component(fullscreen.id, 'main', 'button'));
  assert.equal(authored[5], mixed);
  assert.equal(authored[6], unknown);
  const resolved = resolveUiControllerPage(project, authored);
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(resolved.components.slice(0, 3), [play, volume, fullscreen]);

  owner.controller!.routes[0].targetId = nextPlay.id;
  owner.controller!.routes[1].targetId = nextVolume.id;
  const moved = resolveUiControllerPage(project, authored);
  assert.deepEqual(moved.problems, []);
  assert.equal(moved.components[0].action, undefined);
  assert.equal(moved.components[0].events?.beforeClick, event.id);
  assert.equal(moved.components[1].action, undefined);
  assert.equal(moved.components[3].blueprintId, graph.id);
  assert.equal(moved.components[4].preferenceValue, 0);
  assert.equal(moved.components[4].preferenceCharacterId, 'hero');
});

test('voice setting takeover preserves the character, input range, and native row replacement', () => {
  const project = createProject();
  project.characters.push({ id: 'hero', name: '角色', color: '#ffffff', expressions: [] });
  const root = component('voice_root', 'voiceSettings', 'panel', { objectRoot: true });
  const slider = component('voice_slider', 'voiceSettings', 'preference', {
    objectId: root.id, x: 0, y: 0, width: 1, height: 1, preference: 'characterVolume', preferenceCharacterId: 'hero',
    controlRange: { min: .1, max: .9, step: .1 }, slider: { showPercentage: true },
  });
  project.ui.components.push(root, slider);
  const owner = establishUiPageController(project, 'ui:voiceSettings');
  assert.deepEqual(owner.controller?.routes, [{ kind: 'preference', targetId: slider.id, preference: 'characterVolume', characterId: 'hero' }]);
  const authored = project.ui.components[1];
  assert.equal(authored.preferenceCharacterId, undefined);
  assert.deepEqual(authored.controlRange, slider.controlRange);
  const resolved = resolveUiControllerPage(project, project.ui.components);
  assert.deepEqual(resolved.problems, []);
  assert.ok(replacesVoiceSlider(resolved.components[1], 'hero'));
  assert.deepEqual(resolved.components[1].slider, slider.slider);
  assert.deepEqual(resolved.components[1].controlRange, slider.controlRange);
});

test('stage takeover leaves the last numeric area and fit as fallback, without altering an inherited source', () => {
  const project = createProject();
  const stage = component('stage', 'say', 'panel', { objectRoot: true });
  project.ui.components.push(stage);
  project.ui.pages = { say: { stageViewport: { x: .2, y: .3, width: .5, height: .4, fit: 'cover', objectId: stage.id } } };
  const owner = establishUiPageController(project, 'ui:say');
  assert.deepEqual(owner.controller?.routes, [{ kind: 'stage', targetId: stage.id }]);
  assert.equal(project.ui.pages.say?.stageViewport?.objectId, undefined);
  assert.equal(project.ui.pages.say?.stageViewport?.fit, 'cover');
  assert.ok(Math.abs((project.ui.pages.say?.stageViewport?.x ?? -1) - stage.x) < 1e-8);
  assert.equal(resolveUiControllerPage(project, project.ui.components).stageObjectId, stage.id);

  const inherited = createProject();
  inherited.ui.components.push(stage);
  inherited.ui.pages = { say: { stageViewport: { x: .2, y: .3, width: .5, height: .4, fit: 'contain', objectId: stage.id } } };
  inherited.ui.instances = [{ id: 'derived', name: '派生', components: [] }];
  inherited.ui.activeInstanceId = 'derived';
  const local = establishUiPageController(inherited, 'ui:say');
  assert.equal(inherited.ui.pages.say?.stageViewport?.objectId, stage.id);
  assert.equal(inherited.ui.instances[0].pages, undefined);
  assert.equal(inherited.ui.instances[0].components[0], local);
});

test('pure templates and protected or ambiguous candidates stay as they are', () => {
  const project = createProject();
  const first = component('first', 'main', 'button', { action: 'start' });
  const second = component('second', 'main', 'button', { action: 'start' });
  const title = component('title', 'main', 'text', { binding: 'title' });
  project.ui.components.push(first, second, title);
  project.ui.instances = [{ id: 'derived', name: '派生', components: [{ ...title, style: { fontSize: 20 } }] }];
  const preview = uiPageControllerTakeoverPreview(project, 'ui:main');
  assert.deepEqual(preview.entries, []);
  assert.equal(preview.preserved.length, 3);
  assert.equal(uiPageControllerTakeoverPreview(project, 'ui:gallery').entries.length, 0);
  const owner = establishUiPageController(project, 'ui:gallery', false);
  assert.deepEqual(owner.controller?.routes, []);
  assert.deepEqual(project.ui.components.slice(0, 3), [first, second, title]);
  assert.equal(project.ui.pages, undefined);
  project.ui.activeInstanceId = 'derived';
  const before = effectiveUiComponents(project.ui);
  assert.equal(uiPageControllerTakeoverPreview(project, 'ui:main').entries.length, 0);
  assert.deepEqual(effectiveUiComponents(project.ui), before);
});

test('remaining takeover appends only to the chosen controller without consuming reserved or existing slots', () => {
  const project = createProject();
  project.schemaVersion = 14;
  const first = controller('first', 'main', { routes: [
    { kind: 'action', action: 'preferences', targetId: 'settings' }, { kind: 'action', action: 'start', targetId: 'start_game' },
  ], openSlots: [{ kind: 'action', action: 'rollback' }, { kind: 'action', action: 'history' }] });
  const second = controller('second', 'main', { routes: [{ kind: 'action', action: 'load', targetId: 'load_game' }] });
  const play = component('start_game', 'main', 'button');
  const settings = component('settings', 'main', 'button');
  const load = component('load_game', 'main', 'button');
  const duplicate = component('old_load', 'main', 'button', { action: 'load' });
  const reserved = component('old_history', 'main', 'button', { action: 'history' });
  const eligible = component('old_quit', 'main', 'button', { action: 'quit' });
  project.ui.components.push(first, second, play, settings, load, duplicate, reserved, eligible);
  const before = structuredClone(project);
  const preview = uiPageControllerTakeoverPreview(project, 'ui:main', true, first.id);
  assert.deepEqual(preview.controllers.map(item => [item.owner.id, item.problem]), [[first.id, undefined], [second.id, undefined]]);
  const entries = preview.entries.map(item => item.route);
  assert.deepEqual(entries, [{ kind: 'action', action: 'quit', targetId: eligible.id }]);
  assert.match(preview.preserved.find(item => item.targetId === duplicate.id)?.reason ?? '', /已有控制器槽位/);
  assert.match(preview.preserved.find(item => item.targetId === reserved.id)?.reason ?? '', /待接/);
  assert.deepEqual(project, before);

  const next = mutateProject(project, draft => assert.equal(takeOverRemainingUiPageController(draft, 'ui:main', first.id, entries), 1));
  assert.deepEqual(project, before);
  assert.deepEqual(next.ui.components[0].controller, { ...first.controller, routes: [...first.controller!.routes, ...entries] });
  assert.equal(next.ui.components[1], second);
  assert.equal(next.ui.components[5], duplicate);
  assert.equal(next.ui.components[6], reserved);
  assert.equal(next.ui.components[7].action, undefined);
  assert.equal(next.schemaVersion, before.schemaVersion);
  const projected = resolveUiControllerPage(next, next.ui.components);
  assert.deepEqual(projected.problems, []);
  assert.equal(projected.components[7].action, 'quit');
  const after = structuredClone(next);
  assert.equal(takeOverRemainingUiPageController(next, 'ui:main', first.id), 0);
  assert.deepEqual(next, after);
});

test('existing takeover reviews owner and target protection, and never overwrites stale or unreviewed work', () => {
  const project = createProject();
  const base = controller('base_control', 'history');
  const inherited = component('inherited', 'history', 'button', { action: 'return' });
  const active = controller('active_control', 'history');
  const locked = { ...controller('locked_control', 'history'), editor: { locked: true } };
  const protectedTarget = component('blocked', 'history', 'button', { action: 'mainMenu', parentId: locked.id });
  const conditionTarget = component('condition', 'history', 'text', { propertyControls: { text: { mode: 'follow', parameterId: 'caption', format: { version: 1, prefix: '§' } } } });
  const duplicateFirst = component('first_start', 'history', 'button', { action: 'start' });
  const duplicateSecond = component('second_start', 'history', 'button', { action: 'start', editor: { locked: true } });
  const exit = component('exit', 'history', 'button', { action: 'quit' });
  project.variables.push({ id: 'caption', type: 'string', name: '标题', initial: '正文', persistent: false });
  project.ui.components.push(base, inherited);
  project.ui.activeInstanceId = 'derived';
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [active, locked, protectedTarget, conditionTarget, duplicateFirst, duplicateSecond, exit] }];
  const preview = uiPageControllerTakeoverPreview(project, 'ui:history', true, active.id);
  assert.deepEqual(preview.entries.map(item => item.route), [{ kind: 'action', action: 'quit', targetId: exit.id }]);
  for (const [targetId, reason] of [[inherited.id, /继承/], [protectedTarget.id, /解锁/], [conditionTarget.id, /格式/], [duplicateFirst.id, /多个用途/]] as const) {
    assert.match(preview.preserved.find(item => item.targetId === targetId)?.reason ?? '', reason);
  }
  assert.match(preview.controllers.find(item => item.owner.id === base.id)?.problem ?? '', /继承/);
  assert.match(preview.controllers.find(item => item.owner.id === locked.id)?.problem ?? '', /解锁/);
  assert.throws(() => takeOverRemainingUiPageController(project, 'ui:history', base.id), /继承/);
  assert.throws(() => takeOverRemainingUiPageController(project, 'ui:history', locked.id), /解锁/);
  assert.throws(() => takeOverRemainingUiPageController(project, 'ui:save', active.id), /当前页面/);

  exit.action = 'return';
  const stale = structuredClone(project);
  assert.throws(() => takeOverRemainingUiPageController(project, 'ui:history', active.id, preview.entries.map(item => item.route)), /重新核对/);
  assert.deepEqual(project, stale);
});

test('shared page takeover cannot disable inherited defaults or remove a legacy action in a derived scheme that hides the owner', () => {
  const project = createProject();
  const owner = controller('owner', 'say');
  const body = component('old_body', 'say', 'text', { binding: 'dialogue' });
  const close = component('close', 'say', 'button', { action: 'hideInterface' });
  project.ui.components.push(owner, body, close);
  project.ui.instances = [{ id: 'derived', name: '独立布局', components: [], hiddenComponentIds: [owner.id] }];
  const before = structuredClone(project);
  const blocked = uiPageControllerTakeoverPreview(project, 'ui:say', true, owner.id);
  assert.deepEqual(blocked.entries, []);
  assert.equal(blocked.preserved.filter(item => /隐藏了选中的控制器/.test(item.reason)).length, 2);
  assert.equal(takeOverRemainingUiPageController(project, 'ui:say', owner.id), 0);
  assert.deepEqual(project, before);
});

test('remaining takeover preserves prefab ownership and legacy confirmation defaults', () => {
  const project = createProject();
  const owner = controller('owner', 'messageBox');
  const prefabOwner = controller('prefab_owner', 'messageBox');
  const prefabTarget = component('prefab_target', 'messageBox', 'button', { action: 'quit', parentId: prefabOwner.id });
  const confirmation = component('legacy_confirmation', 'messageBox', 'text', { binding: 'confirmation' });
  const negative = component('legacy_cancel', 'messageBox', 'button', { action: 'confirmNo' });
  project.ui.components.push(owner, prefabOwner, prefabTarget, confirmation, negative);
  project.ui.prefabInstances = [{ id: 'instance', prefabId: 'prefab', pageId: 'ui:messageBox', rootId: prefabOwner.id,
    ids: { root: prefabOwner.id, target: prefabTarget.id }, bindings: {}, baseline: { version: 1, revision: 1, id: 'prefab', name: '预制体', rootId: 'root',
      components: [{ ...prefabOwner, id: 'root' }, { ...prefabTarget, id: 'target', parentId: 'root' }], graphs: [], animations: [], bindings: [], exposed: [] } }];
  const before = structuredClone(project);
  const preview = uiPageControllerTakeoverPreview(project, 'ui:messageBox', true, owner.id);
  assert.deepEqual(preview.entries, []);
  assert.match(preview.controllers.find(item => item.owner.id === prefabOwner.id)?.problem ?? '', /预制体/);
  assert.match(preview.preserved.find(item => item.targetId === prefabTarget.id)?.reason ?? '', /预制体/);
  assert.match(preview.preserved.find(item => item.targetId === confirmation.id)?.reason ?? '', /系统替代位置/);
  assert.match(preview.preserved.find(item => item.targetId === negative.id)?.reason ?? '', /系统替代位置/);
  assert.equal(takeOverRemainingUiPageController(project, 'ui:messageBox', owner.id), 0);
  assert.deepEqual(project, before);
});
