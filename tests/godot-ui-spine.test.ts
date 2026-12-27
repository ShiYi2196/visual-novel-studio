import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { projectSchema } from '../src/core/model';
import { ensureUiSpineEvent, uiEventAuthoringGraph } from '../src/core/ui-logic';
import { compileGodotStory } from '../src/runtime/godot-story';
import { spineGamePage } from './fixtures/godot-ui-spine';
import { spineControls } from './fixtures/godot-ui-spine-controls';

test('普通页面和常驻画布共用相同的骨骼采样，单独保存各自的播放设置', async () => {
  const { project, right, asset } = await spineGamePage();
  const snapshot = structuredClone(project);
  const { book, diagnostics, warnings, media } = compileGodotStory(project, {}, 'page-spine');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(project, snapshot);
  assert.equal(book.pageSpines?.length, 1);
  assert.equal(book.pageSpines?.[0].assetId, asset.id);
  assert.equal(book.hud?.layers.find(layer => layer.kind === 'spine')?.spineIndex, 0);
  const page = Object.values(book.pageCalls!)[0].variants[0].page;
  assert.deepEqual(page.layers.filter(layer => layer.kind === 'spine').map(layer => layer.spineIndex), [0, 0]);
  assert.equal(media.has(asset.id), false);
  right.spine = { ...right.spine, autoplay: false };
  const changed = compileGodotStory(projectSchema.parse(project), {}, 'page-spine');
  assert.deepEqual(changed.book.pageSpines?.map(entry => entry.spine?.autoplay), [true, false]);
});

test('普通页的完成回调只接到目标组件，不可达的页面不采样', async () => {
  const { project, page, left, chapter } = await spineGamePage();
  const graph = uiEventAuthoringGraph(project, page.id, '骨骼反馈');
  const entry = ensureUiSpineEvent(project, graph, left.id, page.id, 'completed');
  const finish = blueprintNodeDefaults('return');
  graph.nodes.push(finish);
  assert.equal(connectBlueprintPins(graph, entry.id, 'exec', finish.id, 'exec_in'), undefined);
  const result = compileGodotStory(project, {}, 'spine-event');
  assert.deepEqual([...result.diagnostics, ...result.warnings], []);
  const layers = Object.values(result.book.pageCalls!)[0].variants[0].page.layers;
  assert.equal(layers.find(layer => layer.id === left.id)?.spineEvents?.completed?.length, 1);
  delete project.gameRuntime;
  chapter.lines[0].actions = [];
  const direct = compileGodotStory(project, {}, 'spine-unused');
  assert.equal(direct.book.pageSpines, undefined);
  assert.deepEqual(direct.warnings, []);
});

test('播放命令只写当前组件，初始停播也准备后续动作，连线名称按素材枚举', async () => {
  const { project, plan, asset } = await spineControls();
  const target = project.ui.customPages.find(item => item.id === plan.pageId)!.components.find(component => component.kind === 'spine')!;
  target.spine = { ...target.spine, speed: 0, autoplay: false };
  asset.spine!.animations.push({ name: '额外动作', duration: 1 });
  const original = structuredClone(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'spine-controls');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(project, original);
  const page = Object.values(book.pageCalls!).flatMap(call => call.variants).find(item => item.page.pageId === plan.pageId)!.page;
  assert.deepEqual(Object.values(page.spineControls!).map(item => item.operation).sort(), ['pauseSpine', 'playSpine', 'setSpineSpeed']);
  assert.ok(Object.values(page.spineControls!).every(item => item.componentId === target.id));
  assert.equal(page.videoControls, undefined);
  const layer = page.layers.find(row => row.id === target.id)!;
  assert.equal(layer.spine?.autoplay, false);
  assert.equal(layer.spine?.speed, 0);
  assert.deepEqual(layer.spineVariants?.map(item => item.name).sort(), asset.spine!.animations.map(item => item.name).sort());
  assert.equal(layer.spineVariants?.find(item => item.name === plan.animation)?.index, layer.spineIndex);
  for (const variant of layer.spineVariants!) {
    const source = book.pageSpines![variant.index];
    assert.equal(source.spine?.animation, variant.name);
    assert.equal(source.spine?.autoplay, true);
    assert.equal(source.spine?.speed, 1);
  }
});

test('固定无效动画和越界速度在编译时给出原因', async () => {
  const { project, plan } = await spineControls();
  const graph = project.blueprints!.find(item => item.uiPageId === plan.pageId)!;
  const play = graph.nodes.find(item => item.type === 'playSpine' && !graph.links.some(link => link.toNodeId === item.id && link.toPinId === 'animation'))!;
  play.properties.animation = plan.invalid;
  const problems = () => {
    const result = compileGodotStory(project, {}, 'spine-invalid');
    return [...result.diagnostics, ...result.warnings].map(item => item.message).join(' ');
  };
  assert.match(problems(), /没有所选动画/);
  play.properties.animation = plan.animation;
  graph.nodes.find(item => item.type === 'setSpineSpeed')!.properties.speed = 33;
  assert.match(problems(), /骨骼播放速度/);
});
