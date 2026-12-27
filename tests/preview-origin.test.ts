import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, newNode } from '../src/core/model';
import { createCustomUiPage } from '../src/core/game-flow';
import { interactionReferencePassage } from '../src/core/interaction-entrances';
import { gamePreviewOrigin, pagePreviewOrigin, previewInteractionProblem, previewInteractionStart, previewLocation, previewRunOptions } from '../src/core/preview-origin';

test('试玩点击互动只还原唯一直接前段，多入口不替作者选择分支，复跑前重验连线', () => {
  const project = createProject(), passage = project.nodes.find(node => node.kind === 'passage')!;
  const interaction = newNode('interaction', passage.sceneId);
  assert.ok(interaction.kind === 'interaction');
  interaction.hotspots[0].target = passage.next;
  project.nodes.push(interaction);
  passage.next = interaction.id;
  const origin = previewInteractionStart(project, interaction.id)!;
  assert.equal(origin.start.entryId, passage.id);
  assert.equal(previewInteractionStart(project, passage.id), undefined);
  assert.equal(previewLocation(project, { nodeId: interaction.id })?.text, interaction.prompt);
  const options = previewRunOptions({ engine: 'godot', lineId: passage.lines[0].id }, origin.start);
  assert.equal(options.lineId, undefined);
  assert.equal(options.interactionId, interaction.id);
  assert.equal(previewInteractionProblem(project, options), undefined);
  assert.equal(gamePreviewOrigin(project, options).storyEntry, interaction.name);
  assert.ok(gamePreviewOrigin(project, options).detail.includes(passage.name));
  const restart = previewRunOptions({ mode: 'window' }, options);
  assert.equal(restart.entryId, passage.id);
  assert.equal(restart.interactionId, interaction.id);
  assert.equal(restart.mode, 'window');
  assert.equal(Object.hasOwn(previewRunOptions(restart, { entryId: passage.id }), 'interactionId'), false);
  interaction.cancel = interaction.id;
  assert.ok(previewInteractionProblem(project, options));
  assert.equal(previewInteractionStart(project, interaction.id)?.start.entryId, interaction.id);
});

test('切换窗口复跑保留本句，重新选择段落清除临时行和过期标题起点', () => {
  const project = createProject(), passage = project.nodes.find(node => node.kind === 'passage')!;
  const start = { entryId: passage.id, lineId: passage.lines[0].id };
  const options = previewRunOptions({ engine: 'godot', mode: 'embedded', flowStart: 'title' }, start);
  assert.equal(options.mode, 'embedded');
  assert.equal(options.flowStart, undefined);
  assert.equal(options.lineId, start.lineId);
  assert.equal(gamePreviewOrigin(project, options).storyEntry, `${passage.name} · 第 1 行`);
  const restart = previewRunOptions({ mode: 'window', flowStart: 'title' }, options);
  assert.equal(restart.lineId, start.lineId);
  assert.equal(restart.flowStart, undefined);
  const segment = previewRunOptions(restart, { entryId: passage.id });
  assert.equal(Object.hasOwn(segment, 'lineId'), false);
  assert.equal(segment.entryId, passage.id);
});

test('从互动起播排除本区域独占的蓝图和回应回路，保留来自其他分支的真实入口', () => {
  const project = createProject();
  const setup = project.nodes.find(node => node.kind === 'passage')!;
  const interaction = newNode('interaction', setup.sceneId);
  const reply = newNode('passage', setup.sceneId);
  const call = newNode('passage', setup.sceneId);
  const external = newNode('passage', setup.sceneId);
  assert.ok(interaction.kind === 'interaction' && reply.kind === 'passage' && call.kind === 'passage' && external.kind === 'passage');
  project.nodes.push(interaction, reply, call, external);
  setup.next = interaction.id;
  interaction.hotspots[0].target = call.id;
  call.next = reply.id;
  reply.next = interaction.id;
  const original = previewInteractionStart(project, interaction.id)!.start;
  assert.equal(original.entryId, setup.id);
  interaction.hotspots.push({ ...interaction.hotspots[0], id: 'also_read', target: reply.id });
  interaction.hotspots.push({ ...interaction.hotspots[0], id: 'stay', target: interaction.id });
  project.nodes.reverse();
  assert.equal(previewInteractionStart(project, interaction.id)?.start.entryId, setup.id);
  assert.equal(interactionReferencePassage(project, interaction)?.id, setup.id);
  interaction.timeout = reply.id;
  assert.equal(previewInteractionStart(project, interaction.id)?.start.entryId, interaction.id);
  delete interaction.timeout;
  external.next = reply.id;
  assert.equal(previewInteractionStart(project, interaction.id)?.start.entryId, interaction.id);
  assert.ok(previewInteractionProblem(project, original));
  delete external.next;
  interaction.cancel = call.id;
  assert.equal(previewInteractionStart(project, interaction.id)?.start.entryId, interaction.id);
  delete interaction.cancel;
  project.entryId = interaction.id;
  assert.equal(previewInteractionStart(project, interaction.id)?.start.entryId, interaction.id);
});

test('默认启动展示新游戏的剧情入口，指定剧情时直接进入该段', () => {
  const project = createProject(), passage = project.nodes.find(node => node.kind === 'passage')!;
  const origin = gamePreviewOrigin(project);
  assert.equal(origin.kind, 'launch');
  assert.equal(origin.label, '从启动预览');
  assert.equal(origin.storyEntry, project.nodes.find(node => node.id === project.entryId)!.name);
  assert.deepEqual(gamePreviewOrigin(project, { flowStart: 'launch' }), origin);
  const direct = gamePreviewOrigin(project, { entryId: passage.id });
  assert.equal(direct.kind, 'story');
  assert.equal(direct.storyEntry, passage.name);
});

test('从新游戏跳过标题与片头，重跑保留起点，切换剧情后不残留本次选项', () => {
  const project = createProject();
  const preferences = { entryId: project.entryId, lineId: 'previous', mode: 'window' as const };
  const run = previewRunOptions(preferences, { flowStart: 'newGame', variables: {} });
  const origin = gamePreviewOrigin(project, run);
  assert.equal(origin.kind, 'newGame');
  assert.equal(origin.label, '从新游戏预览');
  assert.match(origin.detail, /跳过片头和标题.*单独保存/);
  assert.equal(origin.storyEntry, project.nodes.find(node => node.id === project.entryId)!.name);
  assert.equal(run.entryId, undefined);
  assert.equal(run.lineId, undefined);
  assert.deepEqual(previewRunOptions(preferences, run), run);
  assert.equal(previewRunOptions(run, preferences).flowStart, undefined);
  assert.equal(previewRunOptions(run, { flowStart: 'title' }).flowStart, 'title');
  assert.equal(previewRunOptions(preferences).lineId, 'previous');
});

test('从标题预览只影响本次起点，失效的剧情入口保留提示', () => {
  const project = createProject();
  const preferences = { entryId: project.entryId };
  const origin = gamePreviewOrigin(project, previewRunOptions(preferences, { flowStart: 'title' }));
  assert.equal(origin.label, '从标题预览');
  assert.match(origin.detail, /本次直接显示标题/);
  assert.equal(gamePreviewOrigin(project, previewRunOptions(preferences)).kind, 'story');
  assert.equal(gamePreviewOrigin(project, { entryId: 'deleted' }).storyEntry, '剧情起点已不存在');
});

test('page previews name the actual built-in or custom page and distinguish partial simulation', () => {
  const p = createProject(), page = createCustomUiPage(p, '提示页面');
  const snapshot = structuredClone(p);
  const origin = pagePreviewOrigin(p, page.id);
  assert.equal(origin.kind, 'page');
  assert.equal(origin.label, '从当前页面预览：提示页面');
  assert.match(origin.detail, /不执行完整的启动、新游戏和剧情流程/);
  assert.equal(pagePreviewOrigin(p, 'ui:main').pageName, '标题');
  assert.deepEqual(p, snapshot);
  page.name = '新名称';
  assert.equal(pagePreviewOrigin(p, page.id).pageName, '新名称');
});

test('missing page references are not silently presented as the current title or another page', () => {
  const p = createProject();
  assert.equal(pagePreviewOrigin(p, 'missing').pageName, '页面已不存在');
  assert.equal(pagePreviewOrigin(p, 'ui:missing').pageName, '页面已不存在');
});

test('指定 Godot 和省略引擎采用相同的启动、标题和剧情起点', () => {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  assert.equal(gamePreviewOrigin(project, { engine: 'godot' }).kind, 'launch');
  assert.equal(gamePreviewOrigin(project, { engine: 'godot', flowStart: 'title' }).kind, 'title');
  const origin = gamePreviewOrigin(project, { engine: 'godot', entryId: passage.id });
  assert.equal(origin.kind, 'story');
  assert.equal(origin.label, '从指定剧情开始');
  assert.equal(origin.storyEntry, passage.name);
  assert.deepEqual(gamePreviewOrigin(project, { entryId: passage.id }), origin);
  assert.deepEqual(gamePreviewOrigin(project, { engine: 'godot' }), gamePreviewOrigin(project));
  assert.deepEqual(gamePreviewOrigin(project, { engine: 'godot', flowStart: 'title' }), gamePreviewOrigin(project, { flowStart: 'title' }));
});

test('试玩本段与 F5 只复用本次起点，调试和显示方式使用最新的本机偏好', () => {
  const preferences = { engine: 'godot', mode: 'window', entryId: 'usual', variables: { score: 5 }, blueprintDebug: false } as const;
  const passage = previewRunOptions(preferences, { entryId: 'temporary', variables: {} });
  const retry = previewRunOptions({ ...preferences, mode: 'embedded', blueprintDebug: true }, passage);
  assert.equal(passage.mode, 'window');
  assert.equal(retry.engine, 'godot');
  assert.equal(retry.mode, 'embedded');
  assert.equal(retry.blueprintDebug, true);
  assert.equal(retry.entryId, 'temporary');
  assert.deepEqual(retry.variables, {});
  const title = previewRunOptions(preferences, { flowStart: 'title', variables: {} });
  assert.equal(previewRunOptions(preferences, title).entryId, undefined);
  assert.equal(previewRunOptions(preferences, title).flowStart, 'title');
  const fresh = previewRunOptions(preferences);
  assert.equal(fresh.entryId, 'usual');
  assert.deepEqual(fresh.variables, { score: 5 });
  assert.equal(fresh.flowStart, undefined);
});

test('按运行时标识定位台词，不把未知行、标题或无对白演出显示成错误台词', () => {
  const project = createProject(), passage = project.nodes.find(node => node.kind === 'passage')!;
  project.characters.push({ id: 'hero', name: '阿宁', color: '#ffffff', expressions: [] });
  passage.lines.push({ id: 'spoken', text: '回家吧。', speakerId: 'hero', actions: [] }, { id: 'silent', text: '不应显示', silent: true, actions: [] });
  assert.equal(previewLocation(project, {}), undefined);
  const spoken = previewLocation(project, { nodeId: passage.id, lineId: 'spoken' });
  assert.equal(spoken?.label, `${passage.name} · 第 2 行`);
  assert.equal(spoken?.speaker, '阿宁');
  assert.equal(spoken?.text, '回家吧。');
  assert.equal(previewLocation(project, { nodeId: passage.id, lineId: 'silent' })?.text, undefined);
  assert.equal(previewLocation(project, { nodeId: passage.id, lineId: 'old-id' })?.label, passage.name);
});
