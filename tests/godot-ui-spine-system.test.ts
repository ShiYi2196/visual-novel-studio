import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import type { LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import type { BlueprintGraph, Project, UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiSpineEvent, uiPageComponents } from '../src/core/ui-logic';
import { insertUiAuthoringObject } from '../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { assignSystemPage } from '../src/core/ui-system-page-settings';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { validateProject } from '../src/core/validate';
import { parseProject, serializeProjectForSave } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';
import type { GodotUiLayer } from '../src/runtime/godot-ui-page';
import { spineGamePage } from './fixtures/godot-ui-spine';
import { spineSystemControls } from './fixtures/godot-ui-spine-system';

function savedProject(project: Project) {
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = parseProject(JSON.parse(serializeProjectForSave(project))).project;
  const errors = validateProject(parsed).filter(issue => issue.severity === 'error');
  assert.deepEqual(errors, []);
  return parsed;
}

function buttonFields(entries: readonly LoweredBlueprintGraph[], layers: readonly GodotUiLayer[], pageId: string, buttonId: string) {
  const button = layers.find(layer => layer.id === buttonId)?.button;
  assert.ok(button && !button.disabled && button.action === 'blueprint');
  assert.ok(button.events && button.events.length === 1);
  const program = entries[button.events[0]];
  const effects = program.blocks.flatMap(block => block.statements).filter(statement => statement.kind === 'effect');
  assert.equal(effects.length, 1);
  const [write] = effects;
  assert.equal(write.effectId, 'writeUiProperties');
  assert.deepEqual(write.args[0], { kind: 'const', dataType: 'ui', value: pageId });
  const record = write.args[1];
  assert.ok(record.kind === 'makeRecord');
  return Object.fromEntries(Object.entries(record.fields).map(([key, input]) => {
    if (input.kind === 'const') return [key, input.value];
    assert.ok(input.kind === 'readState');
    return [key, { scope: input.scope, key: input.key }];
  }));
}

function addPageSpine(project: Project, pageId: string, source: UiComponent) {
  insertUiAuthoringObject(project, pageId, 'button', { text: '开始游戏', action: 'start', y: .82 });
  const owner = insertUiObject(project, pageId, undefined, { name: '主图', x: .25, y: .1, width: .5, height: .5 });
  return addUiObjectComponent(project, pageId, owner.id, 'spine', { assetId: source.assetId, spine: { ...source.spine, loop: false } });
}

function bindPlayback(project: Project, pageId: string, target: UiComponent) {
  const owner = insertUiAuthoringObject(project, pageId, 'button', { text: '播放动画', action: undefined, y: .65 });
  const button = uiPageComponents(project, pageId).find(item => item.kind === 'button' && item.objectId === owner.id);
  assert.ok(button && target.objectId && target.spine?.animation);
  const graph = createUiEventGraph(project, pageId, '主图播放');
  const click = ensureUiClickEvent(project, graph, button.id, pageId);
  const play = blueprintNodeDefaults('playSpine');
  play.properties = { animation: target.spine.animation, loop: false, restart: true };
  const root = blueprintNodeDefaults('getUiObject');
  root.properties = { pageId, objectId: target.objectId };
  const member = blueprintNodeDefaults('getUiObjectComponent');
  member.properties = { pageId, memberId: target.id, memberKind: 'spine' };
  graph.nodes.push(root, member, play);
  const objectLink = connectBlueprintPins(graph, root.id, 'object', member.id, 'object');
  const targetLink = connectBlueprintPins(graph, member.id, 'component', play.id, 'componentId');
  const clickLink = connectBlueprintPins(graph, click.id, 'exec', play.id, 'exec_in');
  assert.deepEqual([objectLink, targetLink, clickLink], [undefined, undefined, undefined]);
  return { graph, click, button, root, play };
}

function bindCallbacks(project: Project, pageId: string, graph: BlueprintGraph, target: UiComponent) {
  return (['completed', 'failed'] as const).map(trigger => {
    const entry = ensureUiSpineEvent(project, graph, target.id, pageId, trigger);
    const finish = blueprintNodeDefaults('return');
    graph.nodes.push(finish);
    const problem = connectBlueprintPins(graph, entry.id, 'exec', finish.id, 'exec_in');
    assert.equal(problem, undefined);
    return { trigger, nodeId: entry.id, graphId: graph.id };
  });
}

test('标题和常驻画布的真实按钮按页写入骨骼命令，初始停播时预备所有接线动作', async () => {
  const { project, plan, asset } = await spineSystemControls();
  asset.spine!.animations.push({ name: '备用动作', duration: 1 });
  const animations = asset.spine!.animations.map(animation => animation.name).sort();
  for (const source of [plan.title, plan.hud]) {
    const target = uiPageComponents(project, source.pageId).find(component => component.id === source.componentId)!;
    target.spine = { ...target.spine, autoplay: false, speed: 0 };
  }
  const owner = insertUiObject(project, plan.title.pageId, undefined, { name: '展示主图', x: .05, y: .4, width: .2, height: .2 });
  const display = addUiObjectComponent(project, plan.title.pageId, owner.id, 'spine', {
    assetId: asset.id, spine: { animation: plan.animation, autoplay: true, loop: true, speed: 2 },
  });
  const parsed = savedProject(project);
  const original = structuredClone(parsed);
  const { book, diagnostics, warnings } = compileGodotStory(parsed, { flowStart: 'title' }, 'system-spine-controls');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(parsed, original);
  assert.ok(book.title && book.hud && book.uiEvents && book.pageSpines);
  const image = book.title.items.find(item => item.id === display.id);
  assert.ok(image && image.kind === 'spine');
  assert.equal(image.assetId, asset.id);
  assert.deepEqual(image.spine, display.spine);
  assert.equal(image.spineIndex, undefined);
  assert.equal(image.spineVariants, undefined);
  assert.equal(image.spineEvents, undefined);
  assert.ok(book.pageSpines.every(sample => sample.spine?.speed !== 2));
  const entries = book.uiEvents.entries;
  for (const [source, page, layers] of [[plan.title, book.title, book.title.items], [plan.hud, book.hud, book.hud.layers]] as const) {
    const { pageId, componentId, buttons } = source;
    assert.equal(page.pageId, pageId);
    const play = 'playSpine:' + componentId;
    const pause = 'pauseSpine:' + componentId;
    const speed = 'setSpineSpeed:' + componentId;
    const controls = page.spineControls;
    assert.ok(controls);
    assert.deepEqual(Object.keys(controls).sort(), [pause, play, speed]);
    assert.deepEqual(controls[pause], { componentId, operation: 'pauseSpine' });
    assert.deepEqual(controls[speed], { componentId, operation: 'setSpineSpeed' });
    assert.deepEqual(controls[play].animations?.slice().sort(), animations);
    assert.equal(controls[play].componentId, componentId);
    assert.equal(controls[play].operation, 'playSpine');
    const command = (key: string) => buttonFields(entries, layers, pageId, buttons[key]);
    assert.deepEqual(command('play'), { [play]: plan.animation, loop: false, restart: true });
    assert.deepEqual(command('pause'), { [pause]: true });
    assert.deepEqual(command('resume'), { [pause]: false });
    assert.deepEqual(command('zero'), { [speed]: 0 });
    assert.deepEqual(command('speed'), { [speed]: 4 });
    assert.deepEqual(command('invalid'), { [play]: { scope: 'project', key: 'spine_invalid' }, loop: false, restart: true });
    const layer = layers.find(item => item.id === componentId);
    assert.ok(layer?.spineIndex !== undefined && layer.spineVariants);
    assert.equal(layer.spine?.autoplay, false);
    assert.equal(layer.spine?.speed, 0);
    assert.deepEqual(layer.spineVariants.map(variant => variant.name).sort(), animations);
    assert.equal(layer.spineVariants.find(variant => variant.name === plan.animation)?.index, layer.spineIndex);
    for (const variant of layer.spineVariants) {
      const sample: Pick<GodotUiLayer, 'assetId' | 'spine'> = book.pageSpines[variant.index];
      assert.equal(sample.assetId, asset.id);
      assert.equal(sample.spine?.animation, variant.name);
      assert.equal(sample.spine?.autoplay, true);
      assert.equal(sample.spine?.speed, 1);
    }
    assert.equal(layer.spineEvents?.completed?.length, 1);
    assert.equal(layer.spineEvents?.failed?.length, 1);
  }
});

test('接管标题的自定义页保留纯展示主图，接入本页对象组件后才用页面采样', async () => {
  const { project, hud } = await spineGamePage();
  const pageId = 'opening_canvas';
  project.ui.customPages.push({ id: pageId, name: '序幕', modal: false, components: [] });
  const presenter = insertUiObject(project, pageId, undefined, { name: '标题呈现' });
  addUiSystemPresenter(project, pageId, presenter.id, 'main', false);
  assignSystemPage(project, 'main', pageId);
  const target = addPageSpine(project, pageId, hud);
  const preview = () => compileGodotStory(savedProject(project), { flowStart: 'title' }, 'custom-spine-title');
  const display = preview();
  assert.deepEqual([...display.diagnostics, ...display.warnings], []);
  assert.equal(display.book.title?.pageId, pageId);
  assert.equal(display.book.title?.spineControls, undefined);
  const image = display.book.title?.items.find(item => item.id === target.id);
  assert.ok(image && image.kind === 'spine');
  assert.equal(image.spineIndex, undefined);
  assert.equal(display.book.pageSpines?.length, 1);

  const { graph, button, root, play } = bindPlayback(project, pageId, target);
  const { book, diagnostics, warnings } = preview();
  assert.deepEqual([...diagnostics, ...warnings], []);
  const layer = book.title?.items.find(item => item.id === target.id);
  assert.ok(layer?.spineIndex !== undefined);
  assert.equal(book.pageSpines?.[layer.spineIndex].assetId, target.assetId);
  assert.equal(layer.spineEvents, undefined);
  const key = 'playSpine:' + target.id;
  assert.deepEqual(book.title?.spineControls?.[key]?.animations, [target.spine!.animation]);
  const fields = buttonFields(book.uiEvents!.entries, book.title!.items, pageId, button.id);
  assert.deepEqual(fields, { [key]: target.spine!.animation, loop: false, restart: true });

  bindCallbacks(project, pageId, graph, target);
  root.properties.pageId = project.gameRuntime!.pageId!;
  play.properties.componentId = target.id;
  const broken = compileGodotStory(project, { flowStart: 'title' }, 'wrong-spine-owner');
  assert.ok(broken.warnings.some(issue => issue.ui?.componentId === button.id && issue.message.includes('骨骼')));
  assert.equal(broken.book.title?.spineControls, undefined);
  assert.equal(broken.book.title?.items.find(item => item.id === button.id)?.button?.events, undefined);
  assert.equal(broken.book.title?.items.find(item => item.id === target.id)?.spineEvents?.completed?.length, 1);
});

test('结束页支持骨骼播放和两种回调，保留正常的重新开始按钮', async () => {
  const { project, hud } = await spineGamePage();
  const pageId = 'ui:gameOver';
  project.ui.pages = { ...project.ui.pages, gameOver: { layout: 'custom' } };
  const target = addPageSpine(project, pageId, hud);
  const { graph, click, button } = bindPlayback(project, pageId, target);
  const events = bindCallbacks(project, pageId, graph, target);
  const parsed = savedProject(project);
  const { book, diagnostics, warnings } = compileGodotStory(parsed, { flowStart: 'title' }, 'ending-spine');
  assert.deepEqual(diagnostics, []);
  const ending = book.title?.ending;
  assert.ok(ending);
  assert.ok(ending.items.some(item => item.button?.action === 'start'));
  assert.deepEqual(warnings.filter(issue => [target.id, button.id].includes(issue.ui?.componentId ?? '')), []);
  const layer = ending.items.find(item => item.id === target.id);
  assert.ok(layer && layer.spineIndex !== undefined && book.uiEvents);
  assert.equal(book.pageSpines?.[layer.spineIndex].assetId, target.assetId);
  const key = 'playSpine:' + target.id;
  assert.equal(ending.spineControls?.[key]?.componentId, target.id);
  assert.equal(buttonFields(book.uiEvents.entries, ending.items, pageId, button.id)[key], target.spine?.animation);
  for (const event of events) {
    const indices: number[] | undefined = layer.spineEvents?.[event.trigger];
    assert.ok(indices && indices.length === 1);
    assert.equal(book.uiEvents.entries[indices[0]].entries[0].id, 'entry:' + event.nodeId);
  }
  parsed.ui.disabledPages = ['gameOver'];
  const disabled = godotUiEvents(parsed);
  assert.throws(() => disabled.bind(pageId, [{ graphId: graph.id, nodeId: click.id }], 'click'), /骨骼播放操作|已停用/);
  for (const event of events) assert.throws(() => disabled.bind(pageId, [event], event.trigger), /骨骼动画事件|已停用/);
  assert.equal(disabled.data(), undefined);
});

test('标题和常驻画布拒绝跨页骨骼和错误类型，保留同图有效命令与回调', async () => {
  const fixture = await spineSystemControls();
  const project = savedProject(fixture.project);
  const { title, hud } = fixture.plan;
  const invalidNodes = new Set<string>();
  for (const [source, other] of [[title, hud], [hud, title]] as const) {
    const graph = project.blueprints.find(item => item.uiPageId === source.pageId)!;
    const pause = graph.nodes.find(node => node.type === 'pauseSpine' && node.properties.paused === true)!;
    const resume = graph.nodes.find(node => node.type === 'pauseSpine' && node.properties.paused === false)!;
    const failed = graph.nodes.find(node => node.type === 'eventSpine' && node.properties.trigger === 'failed')!;
    pause.properties.componentId = other.componentId;
    resume.properties.componentId = source.buttons.play;
    failed.properties.componentId = other.componentId;
    for (const node of [pause, resume, failed]) invalidNodes.add(node.id);
  }
  const errors = validateProject(project).filter(issue => issue.severity === 'error');
  for (const nodeId of invalidNodes) assert.ok(errors.some(issue => issue.nodeId === nodeId));
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'isolated-spines');
  assert.deepEqual(diagnostics, []);
  assert.ok(book.title && book.hud && book.uiEvents);
  for (const [source, page, layers] of [[title, book.title, book.title.items], [hud, book.hud, book.hud.layers]] as const) {
    const { componentId, pageId, buttons } = source;
    const play = 'playSpine:' + componentId;
    assert.deepEqual(Object.keys(page.spineControls!).sort(), [play, 'setSpineSpeed:' + componentId]);
    for (const buttonId of [buttons.pause, buttons.resume]) {
      assert.ok(warnings.some(issue => issue.ui?.componentId === buttonId && issue.message.includes('骨骼')));
      assert.equal(layers.find(item => item.id === buttonId)?.button?.events, undefined);
    }
    const fields = buttonFields(book.uiEvents.entries, layers, pageId, buttons.play);
    assert.deepEqual(fields, { [play]: fixture.plan.animation, loop: false, restart: true });
    const callbacks = layers.find(item => item.id === componentId)?.spineEvents;
    assert.ok(callbacks?.completed && callbacks.completed.length === 1);
    assert.equal(callbacks.failed, undefined);
    const program: LoweredBlueprintGraph = book.uiEvents.entries[callbacks.completed[0]];
    assert.equal(program.graphId, project.blueprints.find(graph => graph.uiPageId === pageId)?.id);
  }
});
