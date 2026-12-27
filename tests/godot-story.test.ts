import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance, performanceFromText } from '../src/core/blueprint-authoring';
import { defaultShowCharacter } from '../src/core/character-presets';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createAuthoringProject, newNode, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { prepareStoryForPlayback, projectToText } from '../src/core/text-script';
import { createVisualObject } from '../src/core/visual-object';
import { createGodotSession, godotQuickSave } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';

function setup() {
  const project = createAuthoringProject('工作中的草稿');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.variables.push({ id: 'score', initial: 0, type: 'number', persistent: false, name: '分数' });
  project.assets.push({ id: 'room', name: '窗边', kind: 'image', path: 'art/room.png' },
    { id: 'unused', kind: 'script', name: '脚本', path: 'author/code.rpy' });
  project.characters.push({ id: 'friend', name: '小满', color: '#123456', expressions: [{ id: 'smile', name: '微笑', assetId: 'room' }] });
  passage.lines = [{ id: 'first', text: '看窗外。', speakerId: 'friend', actions: [defaultShowCharacter()] },
    { id: 'next', text: '雨停了。', actions: [], textPresentation: { speed: 'duration', duration: 2 }, textPauses: [{ at: 1, seconds: .5 }] }];
  return { project, passage };
}

function append(graph: BlueprintGraph, step: BlueprintNode) {
  const previous = graph.nodes.at(-1)!;
  graph.nodes.push(step);
  assert.equal(connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', step.id, 'exec_in'), undefined);
}

test('场景入场、剧本和角色功能中的工程效果保留界面显隐与等待顺序', () => {
  const { project, passage } = setup();
  project.scenes[0].entryActions = [{ kind: 'hideInterface' }];
  passage.lines[0].actions = performanceFromText(project, '@隐藏界面\n@等待：0.25\n@显示界面');
  project.effects.push({ id: 'restore', name: '恢复对白', commands: [], actions: [{ kind: 'showInterface' }] });
  project.characters[0].features = [{ id: 'resume', name: '继续对话', actions: [{ kind: 'hideInterface' }, { kind: 'effect', effectId: 'restore' }] }];
  passage.lines[1].actions = [{ kind: 'characterFeature', characterId: 'friend', featureId: 'resume' }];
  const { book, diagnostics, media } = compileGodotStory(project, {}, 'interface');
  assert.deepEqual(diagnostics, []);
  assert.equal(media.size, 0);
  assert.deepEqual(book.scenes[passage.sceneId], [{ kind: 'hideInterface' }]);
  assert.deepEqual(book.nodes[passage.id]?.lines?.map(line => line.actions), [
    [{ kind: 'hideInterface' }, { kind: 'pause', seconds: .25 }, { kind: 'showInterface' }],
    [{ kind: 'hideInterface' }, { kind: 'showInterface' }],
  ]);
});

test('剧情蓝图只编译固定的界面显隐中文指令，保留节点来源并拒绝动态指令', () => {
  const { project, passage } = setup();
  const graph = createBlueprintGraph('function', '收起并恢复对白');
  for (const command of ['@隐藏界面', '@显示界面']) append(graph, { ...blueprintNodeDefaults('sceneAction'), properties: { command } });
  project.blueprints.push(graph);
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: graph.id }];
  const compile = () => compileGodotStory(project, {}, 'interface-commands');
  const before = structuredClone(graph);
  const { book, diagnostics } = compile();
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(graph, before);
  assert.deepEqual(Object.values(book.stageActions).flat().map(binding => binding.action), [{ kind: 'hideInterface' }, { kind: 'showInterface' }]);
  const program = book.programs[graph.id];
  for (const node of graph.nodes.slice(1)) assert.equal(program.originMap.byInstruction[`origin:${node.id}`].authoringNodeType, 'sceneAction');
  assert.doesNotMatch(JSON.stringify(program), /@隐藏界面|@显示界面/);
  graph.nodes[1].properties.command = '@开始台词演出';
  assert.ok(compile().diagnostics.some(issue => issue.lineId === 'first' && issue.message.includes('sceneAction')));
  graph.nodes[1].properties.command = '@隐藏界面';
  graph.nodes[1].pins.push(blueprintPin('command', '指令', 'input', 'string'));
  project.variables.push({ id: 'directive', name: '演出指令', type: 'string', initial: '@显示界面', persistent: false });
  const read = blueprintNodeDefaults('getVariable');
  read.properties.variableId = 'directive';
  read.pins[0].dataType = 'string';
  graph.nodes.push(read);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', graph.nodes[1].id, 'command'), undefined);
  const rejected = compile();
  assert.ok(rejected.diagnostics.some(issue => issue.lineId === 'first' && issue.message.includes('sceneAction')));
  assert.deepEqual(rejected.book.stageActions, {});
});

test('剧情和封装蓝图都能解锁素材，单独解锁不加载媒体，引用失效可定位到原句', () => {
  const { project, passage } = setup();
  const unlock = { kind: 'unlock' as const, assetId: 'room' };
  const graph = blueprintFromPerformance(project, [unlock], '解锁结局');
  project.blueprints.push(graph);
  passage.lines[0].actions = [unlock];
  passage.lines[1].actions = [{ kind: 'blueprint', blueprintId: graph.id }];
  const compile = () => compileGodotStory(project, { entryId: passage.id }, randomUUID());
  const { book, diagnostics, media } = compile();
  assert.deepEqual(diagnostics, []);
  assert.equal(media.has('room'), false);
  assert.deepEqual(book.nodes[passage.id]?.lines?.[0].actions, [unlock]);
  assert.deepEqual(Object.values(book.stageActions).flat().map(binding => binding.action), [unlock]);
  passage.lines[0].actions = [{ kind: 'unlock', assetId: 'removed' }];
  const issue = compile().diagnostics.find(item => item.assetId === 'removed');
  assert.ok(issue && issue.nodeId === passage.id && issue.lineId === 'first');
  assert.match(issue.message, /解锁的素材已不存在/);
});

function interactiveStory() {
  const { project, passage } = setup();
  const inspect = newNode('interaction', 'indoors');
  assert.ok(inspect.kind === 'interaction');
  project.scenes.push({ id: inspect.sceneId, name: '室内', chapterId: project.scenes[0].chapterId, entryActions: [
    defaultShowCharacter({ characterId: 'friend', expressionId: 'smile', instanceId: 'left', lifetime: 'persistent' }),
  ] });
  const area = inspect.hotspots[0];
  area.target = passage.next;
  area.characterId = 'friend';
  area.condition = { kind: 'compare', variableId: 'score', operator: 'gt', value: 1 };
  passage.next = inspect.id;
  project.nodes.push(inspect);
  return { project, passage, inspect, area };
}

test('互动编译保留场景、实例角色、条件与真实出口，忽略停用的超时分支和空出口过渡', () => {
  const { project, passage, inspect, area } = interactiveStory();
  const unused = newNode('minigame', inspect.sceneId);
  project.nodes.push(unused);
  inspect.timeout = unused.id;
  const color = { mode: 'color' as const, color: '#122133', outDuration: .2, hold: .3, inDuration: .4 };
  inspect.transitions = { [area.id]: color, timeout: { mode: 'dissolve', duration: .2 }, cancel: color };
  passage.transitions = { next: { mode: 'none' } };
  const original = structuredClone(project);
  const { book, diagnostics } = compileGodotStory(project, { interactionId: inspect.id, entryId: passage.id }, randomUUID());
  assert.deepEqual(diagnostics, []);
  assert.equal(book.interactionId, inspect.id);
  assert.deepEqual(book.nodes[inspect.id]?.hotspots, inspect.hotspots);
  assert.equal(book.nodes[inspect.id]?.timeout, undefined);
  assert.ok(!Object.hasOwn(book.nodes, unused.id));
  assert.deepEqual(book.transitions, { [passage.id]: { next: { mode: 'none' } }, [inspect.id]: { [area.id]: color } });
  assert.equal(book.scenes[inspect.sceneId][0]?.kind, 'show');
  assert.match(JSON.stringify(book.scenes[inspect.sceneId]), /"characterId":"friend"/);
  assert.deepEqual(project, original);
});

test('互动编译保留具体角色实例与原图可见像素范围，报告失效的对象绑定', () => {
  const { project, inspect, area } = interactiveStory();
  const bounds = { x: 20, y: 10, width: 170, height: 290 };
  Object.assign(project.assets[0], { width: 220, height: 340, visibleBounds: bounds });
  area.objectTarget = { kind: 'actor', characterId: 'friend', instanceId: 'left' };
  const original = structuredClone(project);
  const { book, diagnostics } = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.nodes[inspect.id]?.hotspots, [{ ...area, objectId: 'stage:actor:instance:left' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(book.scenes[inspect.sceneId]))[0].actor.bounds, bounds);
  assert.deepEqual(project, original);
  area.objectTarget = { kind: 'visual', instanceId: 'removed' };
  const lost = compileGodotStory(project, {}, randomUUID());
  assert.ok(lost.diagnostics.some(issue => issue.nodeId === inspect.id && issue.message.includes(area.name) && issue.message.includes('对象已不存在')));
});

test('互动编译保留超时叠化，阻止无效条件、悬空目标、冲突出口和非法时长，定位到互动本身', () => {
  const { project, passage, inspect, area } = interactiveStory();
  const check = (pattern: RegExp) => assert.ok(compileGodotStory(project, {}, randomUUID()).diagnostics.some(issue =>
    issue.nodeId === inspect.id && !issue.lineId && pattern.test(issue.message)), String(pattern));
  inspect.timeoutSeconds = 2;
  check(/超时出口/);
  inspect.timeout = area.target;
  inspect.timeoutSeconds = Infinity;
  check(/超时秒数/);
  inspect.timeoutSeconds = 2;
  inspect.transitions = { timeout: { mode: 'dissolve', duration: 1 } };
  const actual = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(actual.diagnostics, []);
  assert.deepEqual(actual.book.transitions[inspect.id], inspect.transitions);
  inspect.transitions = { timeout: { mode: 'dissolve', duration: -1 } };
  check(/连线过渡设置/);
  inspect.transitions = { timeout: { mode: 'color', color: 'bad', outDuration: .1, hold: 0, inDuration: .5 } };
  check(/连线过渡设置/);
  area.condition = { kind: 'not', condition: { kind: 'compare', variableId: 'unknown', value: 1, operator: 'eq' } };
  area.characterId = 'unknown';
  area.target = undefined;
  area.id = 'cancel';
  area.x = -1;
  for (const pattern of [/有效的后续剧情/, /判断条件/, /角色已不存在/, /标识重复/, /边界/]) check(pattern);
  assert.ok(compileGodotStory(project, { entryId: passage.id, interactionId: passage.id }, randomUUID()).diagnostics.some(issue => /重新选择/.test(issue.message)));
});

test('Godot 保留显式连线、独立演出和场景跳转各自的过渡，按真实出口在播放器中决定优先级', () => {
  const { project, passage } = setup();
  const jump = newNode('jump', passage.sceneId), chapter = newNode('chapterTitle', passage.sceneId);
  assert.ok(jump.kind === 'jump' && chapter.kind === 'chapterTitle');
  const color = { mode: 'color' as const, color: '#1a1b33', outDuration: .3, hold: .1, inDuration: .6 };
  const line = passage.lines[0];
  line.silent = true;
  line.playback = { clickSkip: false, transition: { ...color, mode: 'dissolve' } };
  passage.lines[1].playback = { transition: color };
  chapter.playback = { clickSkip: true, transition: color };
  chapter.next = passage.next;
  jump.target = chapter.id;
  jump.sceneTransition = { mode: 'fade', color: '#00ffee', duration: .25, parameters: { original: 7 } };
  jump.transitions = { target: { mode: 'none' } };
  passage.next = jump.id;
  passage.transitions = { next: { mode: 'dissolve', duration: 0 } };
  project.nodes.push(jump, chapter);
  const before = structuredClone(project);
  const { diagnostics, book } = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(diagnostics, []);
  const [performance, dialogue] = book.nodes[passage.id]!.lines!;
  assert.deepEqual(performance.endTransition, { mode: 'dissolve', duration: .3 });
  assert.equal(performance.clickSkip, false);
  assert.equal(dialogue.endTransition, undefined);
  assert.deepEqual(book.transitions[passage.id], passage.transitions);
  assert.deepEqual(book.transitions[jump.id], jump.transitions);
  assert.deepEqual(book.nodes[jump.id]?.transition, { mode: 'color', color: '#00ffee', outDuration: .125, hold: 0, inDuration: .125 });
  assert.deepEqual(book.nodes[chapter.id]?.endTransition, color);
  assert.equal(book.nodes[chapter.id]?.clickSkip, true);
  assert.deepEqual(project, before);
});

test('独立演出过渡取用蓝图默认值，台词可取消；非法总时长和场景叠化各自定位', () => {
  const { project, passage } = setup();
  const graph = createBlueprintGraph('function', '入夜');
  append(graph, { ...blueprintNodeDefaults('showBackground'), properties: { assetId: 'room', transition: 'none' } });
  const color = { mode: 'color' as const, color: '#233763', outDuration: .2, hold: .5, inDuration: .7 };
  graph.playback = { transition: color };
  project.blueprints.push(graph);
  for (const line of passage.lines) {
    line.silent = true;
    line.actions = [{ kind: 'blueprint', blueprintId: graph.id }];
  }
  passage.lines[1].playback = { transition: { ...color, mode: 'none' } };
  const compile = () => compileGodotStory(project, {}, randomUUID());
  const { diagnostics, book } = compile();
  assert.deepEqual(diagnostics, []);
  const [inherited, cancelled] = book.nodes[passage.id]!.lines!;
  assert.deepEqual(inherited.endTransition, color);
  assert.equal(cancelled.endTransition, undefined);
  graph.playback = { transition: { ...color, outDuration: Number.MAX_VALUE, hold: Number.MAX_VALUE } };
  const jump = newNode('jump', passage.sceneId);
  assert.ok(jump.kind === 'jump');
  jump.target = passage.next;
  jump.sceneTransition = { mode: 'dissolve', color: '#000000', duration: Infinity };
  passage.next = jump.id;
  project.nodes.push(jump);
  const issues = compile().diagnostics;
  assert.equal(issues.length, 2);
  assert.ok(issues.some(issue => issue.nodeId === passage.id && issue.lineId === 'first' && /结束过渡/.test(issue.message)));
  assert.ok(issues.some(issue => issue.nodeId === jump.id && !issue.lineId && /场景跳转过渡/.test(issue.message)));
});

test('新建作品只编译可达剧情和实际引用的媒体，支持指定本句且不改原稿', () => {
  const { project, passage } = setup();
  project.nodes.push(newNode('minigame', passage.sceneId));
  const before = structuredClone(project);
  const result = compileGodotStory(project, { entryId: passage.id, lineId: 'next', variables: { score: 12 } }, randomUUID());
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual([...result.media.keys()], ['room']);
  assert.deepEqual(Object.keys(result.book.nodes), [passage.id, passage.next]);
  const lines = result.book.nodes[passage.id]!.lines!;
  assert.equal(lines[0].speaker, '小满');
  assert.equal(lines[1].duration, 2);
  assert.equal(lines[1].revealTimes.length, 4);
  assert.equal(result.book.variables.score, 12);
  assert.doesNotMatch(JSON.stringify(result.book), /room\.png|code\.rpy|author\/|customPages/);
  assert.deepEqual(project, before);
});

test('递归收集剧情调用的蓝图和场景依赖，淡黑换景使用编译器的一秒默认值', () => {
  const { project, passage } = setup();
  const parent = createBlueprintGraph('function', '入场'), child = createBlueprintGraph('function', '换景');
  append(child, { ...blueprintNodeDefaults('showBackground'), properties: { assetId: 'room', transition: 'fade' } });
  append(parent, { ...blueprintNodeDefaults('callFunction'), properties: { graphId: child.id }, pins: callablePins(child) });
  project.blueprints.push(parent, child, createBlueprintGraph('function', '无关的页面事件'));
  project.scenes[0].blueprintId = parent.id;
  passage.lines[0].actions = [];
  const result = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(Object.keys(result.book.programs).sort(), [parent.id, child.id].sort());
  const command = result.book.programs[child.id].blocks.flatMap(block => block.statements).find(item => item.kind === 'effect');
  assert.equal(command?.effectId, 'showBackground');
  assert.equal(command?.args[1].kind === 'const' && command.args[1].value, 1);
  assert.equal(result.media.size, 1);
});

test('报告不可用能力的剧情位置，原始命令、脚本路径和未声明的初值不进入运行数据', () => {
  const { project, passage } = setup();
  project.effects.push({ id: 'effect', name: '自定义演出', commands: ['author_instruction()'] });
  passage.lines[1].actions.push({ kind: 'effect', effectId: 'effect' });
  const result = compileGodotStory(project, { variables: { score: '错误类型', unknown: 3 } }, randomUUID());
  assert.equal(result.diagnostics.filter(issue => issue.message.includes('试玩初始参数')).length, 2);
  assert.ok(result.diagnostics.some(issue => issue.lineId === 'next' && issue.nodeId === passage.id && /Godot/.test(issue.message)));
  assert.doesNotMatch(JSON.stringify(result.book), /author_instruction|错误类型|code\.rpy/);
  assert.equal(result.book.variables.score, 0);
});

test('场景、工程效果和连续台词原序派发章节标题，不插入等待或跨句清除指令', () => {
  const { project, passage } = setup();
  project.assets.push({ id: 'title', name: '题图', kind: 'image', path: 'art/title.webp' },
    { id: 'bell', name: '钟声', kind: 'audio', path: 'audio/bell.ogg' });
  const intro = { kind: 'chapter', title: '序章', subtitle: '春雨', duration: 4, wait: false, effect: 'ink',
    backgroundId: 'room', titleImageId: 'title', soundId: 'bell', layer: 2 } as const;
  const replace = { kind: 'chapter', title: '第一章', subtitle: '', duration: 1, wait: false } as const;
  const blocking = { kind: 'chapter', title: '第二章', subtitle: '', duration: 2 } as const;
  project.scenes[0].entryActions = [replace];
  project.effects.push({ id: 'intro', name: '开场', commands: [], actions: [intro, { kind: 'showInterface' }] });
  passage.lines[0].actions = [{ kind: 'effect', effectId: 'intro' }, { kind: 'startDialogue' }];
  passage.lines[1].actions = [replace, { ...blocking, wait: true }, blocking];
  const { book, diagnostics, media } = compileGodotStory(project, {}, 'chapters');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.scenes[passage.sceneId], [replace]);
  assert.deepEqual(book.nodes[passage.id]?.lines?.map(line => line.actions), [
    [intro, { kind: 'showInterface' }, { kind: 'startDialogue' }], [replace, { ...blocking, wait: true }, blocking],
  ]);
  assert.deepEqual([...media.keys()].sort(), ['bell', 'room', 'title']);
  for (const item of media.values()) assert.deepEqual(item.location, { nodeId: passage.id, lineId: 'first' });
});

test('非阻塞章节在原台词报告背景、题图和音效各自的素材错误', () => {
  const { project, passage } = setup();
  project.assets.push({ id: 'title', name: '题图', kind: 'image', path: 'art/title.bmp' });
  passage.lines[1].actions = [{ kind: 'chapter', title: '错配', subtitle: '', duration: 1, wait: false,
    backgroundId: 'missing', titleImageId: 'title', soundId: 'room' }];
  const { diagnostics } = compileGodotStory(project, {}, 'chapter-media');
  assert.deepEqual(diagnostics.map(issue => issue.assetId).sort(), ['missing', 'room', 'title']);
  assert.ok(diagnostics.every(issue => issue.nodeId === passage.id && issue.lineId === 'next'));
});

test('画面文字中的多个局部动画可直接试玩', () => {
  const { project, passage } = setup();
  passage.lines[1].textPresentation = { placement: 'screen', speed: 'cps', cps: 5 };
  passage.lines[1].textSpans = [{ start: 0, end: 2, style: { entrance: 'fade' } }, { start: 2, end: 3, style: { entrance: 'zoom' } }];
  const compiled = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(compiled.diagnostics, []);
  assert.equal(compiled.book.nodes[passage.id]?.lines?.[1].textMotion?.runs.length, 2);
});

test('本句轨等待完成的章节标题经剧本往返仍等待播放，运行时使用叠加层', () => {
  const { project, passage } = setup();
  const sheet = createLinePerformance();
  putLineCue(sheet, addLineTrack(sheet, 'command').id, 0, { kind: 'chapter', title: '序章', subtitle: '', duration: 1, wait: true });
  passage.lines[1].actions.push(sheet);
  project.scriptText = currentScriptText(projectToText(project));
  const playable = prepareStoryForPlayback(project);
  assert.deepEqual(playable.issues.filter(issue => issue.severity === 'error'), []);
  const { book, diagnostics } = compileGodotStory(playable.project, {}, randomUUID());
  assert.deepEqual(diagnostics, []);
  const result = book.nodes[passage.id]?.lines?.find(line => line.id === 'next')?.actions[0];
  assert.ok(result?.kind === 'linePerformance');
  assert.equal(result.hold, 1);
  assert.deepEqual(result.cues[0], { at: 0, action: { ...sheet.cues[0].action, wait: false } });
});

test('从错误行或错类型素材启动时拒绝构建，错误可定位到原台词', () => {
  const { project, passage } = setup();
  passage.lines[1].voiceId = 'room';
  const { diagnostics } = compileGodotStory(project, { entryId: passage.id, lineId: 'deleted' }, randomUUID());
  assert.ok(diagnostics.some(issue => /起点不匹配/.test(issue.message)));
  assert.ok(diagnostics.some(issue => issue.lineId === 'next' && issue.assetId === 'room'));
});

test('演出编译与播放器使用相同的组合、粒子上限，超限时能定位到台词', () => {
  const { project, passage } = setup();
  const group = createVisualObject('group'), emitter = createVisualObject('particles');
  passage.lines[0].actions = [group];
  const compile = () => compileGodotStory(project, {}, randomUUID());
  const check = (message: RegExp) => assert.ok(compile().diagnostics.some(issue => issue.lineId === 'first' && message.test(issue.message)));
  group.children = [emitter];
  emitter.particles!.count = 4097;
  check(/发射器/);
  emitter.particles!.count = 4096;
  group.children = Array.from({ length: 4 }, () => structuredClone(emitter));
  assert.deepEqual(compile().diagnostics, []);
  group.children.push(emitter);
  check(/16384/);
  group.children = Array.from({ length: 256 }, () => createVisualObject('solid'));
  check(/256/);
  let parent = group;
  for (let depth = 0; depth < 17; depth++) {
    const child = createVisualObject('group');
    parent.children = [child];
    parent = child;
  }
  check(/16 层/);
});

test('本机快存按工程目录、作品和入口隔离，窗口、当前句及调试变化不影响读取', () => {
  const { project, passage } = setup();
  const profile = path.resolve('profile'), location = path.resolve('work');
  const start = compileGodotStory(project, { entryId: passage.id }, randomUUID()).book;
  const save = godotQuickSave(profile, location, project.id, start, 'media');
  const retry = compileGodotStory(project, { entryId: passage.id, lineId: 'next', mode: 'embedded', blueprintDebug: false }, randomUUID()).book;
  assert.deepEqual(godotQuickSave(profile, location, project.id, retry, 'media'), save);
  assert.notEqual(godotQuickSave(profile, location + '-copy', project.id, start, 'media').file, save.file);
  assert.notEqual(godotQuickSave(profile, location, 'copy', start, 'media').file, save.file);
  assert.notEqual(godotQuickSave(profile, location, project.id, { ...start, entryId: 'other' }, 'media').file, save.file);
  const isolated = godotQuickSave(profile, location, '../../copy', start, 'media');
  assert.equal(path.dirname(path.resolve(isolated.file)), path.join(profile, 'godot-preview-saves'));
  assert.match(path.basename(isolated.file), /^[a-f0-9]{64}\.vnsq$/);
});

test('试玩与发布使用文本草稿，切换窗口保持签名且不改原来的流程图', () => {
  const { project, passage } = setup();
  delete project.scriptText;
  assert.equal(prepareStoryForPlayback(project).project, project);
  project.scriptText = currentScriptText(projectToText(project).replace('停了。', '还没停。'));
  const prepare = (mode: 'window' | 'embedded') => {
    const playable = prepareStoryForPlayback(project);
    assert.deepEqual(playable.issues.filter(issue => issue.severity === 'error'), []);
    const book = compileGodotStory(playable.project, { mode }, randomUUID()).book;
    assert.equal(book.nodes[passage.id]?.lines?.[1]?.text, '雨还没停。');
    return godotQuickSave('profile', 'work', project.id, book, 'media');
  };
  const saved = prepare('window');
  assert.deepEqual(prepare('embedded'), saved);
  assert.equal(passage.lines[1].text, '雨停了。');
  const original = compileGodotStory(project, {}, randomUUID()).book;
  assert.notEqual(godotQuickSave('profile', 'work', project.id, original, 'media').signature, saved.signature);
});

test('剧情、初始参数或媒体变化只拒绝不兼容进度，不创建新的快存槽', () => {
  const { project, passage } = setup();
  const config = (media: string, score = 0) => godotQuickSave('profile', 'work', project.id,
    compileGodotStory(project, { variables: { score } }, randomUUID()).book, media);
  const original = config('media');
  const variants = [config('edited'), config('media', 4)];
  passage.lines[0].text = '已修改';
  variants.push(config('media'));
  for (const variant of variants) {
    assert.equal(variant.file, original.file);
    assert.notEqual(variant.signature, original.signature);
  }
});

test('临时运行目录只写入可信脚本和已检查媒体，清理不会改动作品', async () => {
  const { project } = setup();
  const session = await createGodotSession();
  try {
    const directory = path.join(session.root, 'author');
    await fs.mkdir(path.join(directory, 'art'), { recursive: true });
    await fs.writeFile(path.join(directory, 'art', 'room.png'), 'untrusted file');
    await fs.writeFile(path.join(directory, 'main.gd'), 'author code');
    const issues = await session.prepare(path.resolve('resources'), project, directory, compileGodotStory(project, {}, randomUUID()), new AbortController().signal);
    assert.equal(issues[0].assetId, 'room');
    assert.equal(issues[0].lineId, 'first');
    await assert.rejects(fs.stat(session.book), { code: 'ENOENT' });
    assert.equal((await fs.readdir(session.player)).includes('main.gd'), false);
    assert.equal(await fs.readFile(path.join(directory, 'main.gd'), 'utf8'), 'author code');
  } finally { await session.dispose(); }
  await assert.rejects(fs.stat(session.root), { code: 'ENOENT' });
});
