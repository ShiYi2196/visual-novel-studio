import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import type { PreviewOptions } from '../src/core/bridge';
import { createProject, effectiveCharacter, effectiveScene, effectiveUiComponents, nodeSchema, uiComponentSchema, type Project } from '../src/core/model';
import { musicRoomEntries } from '../src/core/music-preview';
import { uiClickHandlers, uiPageComponents, uiPageShowGraphIds } from '../src/core/ui-logic';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture(): Project {
  return {
    ...createProject('示例作品'), id: 'fixture', entryId: 'start',
    chapters: [{ id: 'chapter', name: '第一章' }], scenes: [{ id: 'scene', name: '开场', chapterId: 'chapter' }],
    assets: [
      { id: 'background', name: '背景', kind: 'image', path: 'assets/background.jpg' },
      { id: 'portrait', name: '立绘', kind: 'image', path: 'assets/portrait.png' },
      { id: 'music', name: '音乐', kind: 'audio', path: 'assets/music.ogg' },
      { id: 'voice', name: '语音', kind: 'audio', path: 'assets/voice.ogg' },
    ],
    characters: [{ id: 'hero', name: '林', color: '#55aa88', expressions: [{ id: 'normal', name: '自然', assetId: 'portrait' }] }],
    variables: [
      { id: 'trust', name: '信任', type: 'number', initial: 0, persistent: false },
      { id: 'unlocked', name: '已完成', type: 'boolean', initial: false, persistent: true },
      { id: 'nickname', name: '名字', type: 'string', initial: '旅人', persistent: false },
    ],
    nodes: [
      { id: 'start', sceneId: 'scene', name: '开始', x: 0, y: 0, kind: 'start', next: 'passage' },
      { id: 'passage', sceneId: 'scene', name: '对话', x: 100, y: 0, kind: 'passage', next: 'choice', lines: [
        { id: 'first', speakerId: 'hero', text: '第一句话。', voiceId: 'voice', actions: [
          { kind: 'background', assetId: 'background', transition: 'fade' },
          { kind: 'show', characterId: 'hero', expressionId: 'normal', x: 0.5, y: 1, scale: 0.8, layer: 3, transition: 'dissolve' },
          { kind: 'music', assetId: 'music', loop: true, fade: 0.5 },
        ] },
        { id: 'second', text: '第二句话。', actions: [
          { kind: 'sound', assetId: 'voice' }, { kind: 'pause', seconds: 0.2 },
          { kind: 'hide', characterId: 'hero', transition: 'move' }, { kind: 'stopMusic', fade: 0.5 },
        ] },
      ] },
      { id: 'choice', sceneId: 'scene', name: '选择', x: 200, y: 0, kind: 'choice', prompt: '如何回应？', choices: [
        { id: 'accept', text: '接受', target: 'increment', condition: { kind: 'compare', variableId: 'trust', operator: 'gte', value: 0 } },
        { id: 'decline', text: '拒绝', target: 'end' },
      ] },
      { id: 'increment', sceneId: 'scene', name: '加分', x: 300, y: 0, kind: 'set', variableId: 'trust', operation: 'add', value: 1, next: 'condition' },
      { id: 'condition', sceneId: 'scene', name: '判断', x: 400, y: 0, kind: 'condition', condition: { kind: 'compare', variableId: 'trust', operator: 'gt', value: 0 }, yes: 'call', no: 'end' },
      { id: 'call', sceneId: 'scene', name: '调用', x: 500, y: 0, kind: 'call', target: 'subroutine', next: 'jump' },
      { id: 'subroutine', sceneId: 'scene', name: '子程序', x: 500, y: 200, kind: 'passage', lines: [{ id: 'child', text: '子程序。', actions: [] }], next: 'return' },
      { id: 'return', sceneId: 'scene', name: '返回', x: 600, y: 200, kind: 'return' },
      { id: 'jump', sceneId: 'scene', name: '跳转', x: 600, y: 0, kind: 'jump', target: 'end' },
      { id: 'end', sceneId: 'scene', name: '结束', x: 700, y: 0, kind: 'end' },
    ],
  };
}

function compileBook(project: Project, options: PreviewOptions = {}) {
  const { book, diagnostics } = compileGodotStory(project, options, 'compiler-test');
  assert.deepEqual(diagnostics, []);
  const serialized: typeof book = JSON.parse(JSON.stringify(book));
  return serialized;
}

function passageLines(book: ReturnType<typeof compileBook>, nodeId = 'passage') {
  const node = book.nodes[nodeId];
  assert.ok(node && 'lines' in node && node.lines, nodeId);
  return node.lines;
}

function compileBlueprint(project: Project, graphId: string) {
  const passage = project.nodes.find(node => node.id === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: graphId });
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  const book = compileBook(project);
  assert.ok(passageLines(book)[0].actions.some(action => action.kind === 'blueprint' && action.blueprintId === graphId));
  return book.programs;
}

test('工程校验和 Godot 编译保留原始数据，选项、赋值和条件分支使用实际目标', () => {
  const project = fixture();
  const original = structuredClone(project);
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  const book = compileBook(project);
  assert.equal(book.entryId, 'start');
  assert.deepEqual(book.nodes.start, { kind: 'start', next: 'passage' });
  assert.deepEqual(book.nodes.choice, { kind: 'choice', prompt: '如何回应？', choices: [
    { id: 'accept', text: '接受', target: 'increment', condition: { kind: 'compare', variableId: 'trust', operator: 'gte', value: 0 } },
    { id: 'decline', text: '拒绝', target: 'end' },
  ] });
  assert.deepEqual(book.nodes.increment, { kind: 'set', variableId: 'trust', operation: 'add', value: 1, next: 'condition' });
  assert.deepEqual(book.nodes.condition, { kind: 'condition', condition: { kind: 'compare', variableId: 'trust', operator: 'gt', value: 0 }, yes: 'call', no: 'end' });
  assert.deepEqual(project, original);
});

test('Godot 展开继承角色的立绘和能力，并将跨场景淡入淡出拆为两个阶段', () => {
  const project = fixture();
  project.scenes.push({ id: 'scene_next', name: '下一幕', chapterId: 'chapter', baseSceneId: 'scene', parameters: { 天气: '雨' } });
  project.characters.push({
    id: 'child_character', name: '继承角色', color: '#aa6688', baseCharacterId: 'hero',
    expressions: [],
    features: [{ id: 'feature_glow', name: '发光', actions: [{ kind: 'shake', direction: 'horizontal' }] }],
  });
  const jump = project.nodes.find(node => node.id === 'jump');
  assert.ok(jump?.kind === 'jump');
  project.nodes.push(
    { id: 'next_start', sceneId: 'scene_next', name: '下一幕入口', x: 800, y: 0, kind: 'start', next: 'next_end' },
    { id: 'next_end', sceneId: 'scene_next', name: '下一幕结束', x: 900, y: 0, kind: 'end' },
  );
  jump.target = 'next_start';
  jump.sceneTransition = { mode: 'fade', duration: 0.8, color: '#112233', fromSceneId: 'scene', toSceneId: 'scene_next', parameters: { 曲线: 'ease' } };
  const passage = project.nodes.find(node => node.id === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].actions.push({ kind: 'show', characterId: 'child_character', expressionId: 'normal', x: 0.4, y: 1, scale: 1, layer: 2, transition: 'none' });
  passage.lines[1].actions.push({ kind: 'characterFeature', characterId: 'child_character', featureId: 'feature_glow' });
  assert.equal(effectiveCharacter(project, 'child_character')?.expressions.some(item => item.id === 'normal'), true);
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  const book = compileBook(project);
  assert.deepEqual(book.nodes.jump, { kind: 'jump', target: 'next_start', transition: {
    mode: 'color', outDuration: .4, hold: 0, inDuration: .4, color: '#112233',
  } });
  const [first, second] = passageLines(book);
  const show = first.actions.at(-1), shake = second.actions.at(-1);
  assert.ok(show?.kind === 'show');
  assert.equal(show.actor.characterId, 'child_character');
  assert.equal(show.actor.assetId, 'portrait');
  assert.ok(shake?.kind === 'shake');
  assert.equal(shake.direction, 'horizontal');
});

test('Godot 标题页包含当前界面方案继承的文字组件', () => {
  const project = fixture();
  const base = { id: 'ui_base', name: '基础界面', components: [{ id: 'ui_text', page: 'main' as const, kind: 'text' as const, text: '标题', x: 0.1, y: 0.1, width: 0.5, height: 0.1 }] };
  project.ui.instances = [base, { id: 'ui_child', name: '作品界面', baseUiId: 'ui_base', components: [], parameters: { 风格: '古典' } }];
  project.ui.activeInstanceId = 'ui_child';
  assert.equal(effectiveUiComponents(project.ui).some(item => item.id === 'ui_text'), true);
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  const { title } = compileBook(project, { flowStart: 'title' });
  assert.equal(title?.items.find(item => item.id === 'ui_text')?.text, '标题');
});

test('UI instance overrides win and hidden inherited components stay hidden', () => {
  const project = fixture();
  const baseComponent = { id: 'ui_text', page: 'main' as const, kind: 'text' as const, text: '基础标题', x: 0.1, y: 0.1, width: 0.5, height: 0.1 };
  project.ui.instances = [
    { id: 'ui_base', name: '基础', components: [baseComponent] },
    { id: 'ui_child', name: '子级', baseUiId: 'ui_base', components: [{ ...baseComponent, text: '覆盖标题' }], hiddenComponentIds: [] },
  ];
  project.ui.activeInstanceId = 'ui_child';
  assert.equal(effectiveUiComponents(project.ui).find(item => item.id === 'ui_text')?.text, '覆盖标题');
  project.ui.instances[1].hiddenComponentIds = ['ui_text'];
  assert.equal(effectiveUiComponents(project.ui).some(item => item.id === 'ui_text'), false);
});

test('场景入口收集复用蓝图，角色、界面显示和按钮主操作引用同一图', () => {
  const project = fixture();
  project.blueprints = [{
    id: 'bp_instance', name: '实例行为', kind: 'ui',
    nodes: [{ id: 'bp_instance_event', type: 'event', name: '事件', x: 0, y: 0, pins: [{ id: 'exec', name: '执行', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false }],
    links: [], exposedInputs: [], exposedOutputs: [],
  }];
  project.scenes[0].blueprintId = 'bp_instance';
  project.characters[0].blueprintId = 'bp_instance';
  project.ui.instances = [{ id: 'ui_instance', name: '实例界面', blueprintId: 'bp_instance', components: [{ id: 'ui_blueprint_button', page: 'main', kind: 'button', text: '执行', action: 'blueprint', blueprintId: 'bp_instance', x: 0.2, y: 0.2, width: 0.3, height: 0.1 }] }];
  project.ui.activeInstanceId = 'ui_instance';
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  const book = compileBook(project);
  assert.deepEqual(book.scenes.scene, [{ kind: 'blueprint', blueprintId: 'bp_instance' }]);
  assert.deepEqual(Object.keys(book.programs), ['bp_instance']);
  assert.equal(effectiveCharacter(project, 'hero')?.blueprintId, 'bp_instance');
  assert.deepEqual(uiPageShowGraphIds(project, 'ui:main'), ['bp_instance']);
  assert.deepEqual(uiClickHandlers(project, 'ui:main', 'ui_blueprint_button'), [{ graphId: 'bp_instance', source: 'action' }]);
});

test('扩展页面通过组件校验，各页只取得所属的组件', () => {
  const project = fixture();
  const pages = [
    ['pause', 'pauseMenu'], ['history', 'historyList'], ['gallery', 'galleryGrid'], ['musicRoom', 'musicTrackList'],
    ['voiceCollection', 'voiceCollection'], ['chapterSelect', 'chapterList'], ['chapterTitle', 'chapterTitle'],
    ['messageBox', 'messageBox'], ['staff', 'staffRoll'], ['keyboard', 'keyboard'],
    ['flowchart', 'flowchart'], ['gameOver', 'gameOver'],
  ] as const;
  project.ui.components = pages.map(([page, kind], index) => ({
    id: `ui_extended_${index}`, page, kind, text: `中文${page}`, x: 0.05, y: 0.05, width: 0.9, height: 0.2,
  }));
  assert.equal(project.ui.components.every(component => uiComponentSchema.safeParse(component).success), true);
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  for (const [page, kind] of pages) {
    assert.deepEqual(uiPageComponents(project, 'ui:' + page).map(component => component.kind), [kind]);
  }
});

test('scene instances merge inherited parameters and text directives round-trip', async () => {
  const project = fixture();
  project.scenes.push({ id: 'scene_base', name: '基础场景', chapterId: 'chapter', parameters: { 时间: '白天', 雨: false } });
  project.scenes.push({ id: 'scene_child', name: '继承场景', chapterId: 'chapter', baseSceneId: 'scene_base', parameters: { 时间: '夜晚' } });
  const effective = effectiveScene(project, 'scene_child');
  assert.deepEqual(effective?.parameters, { 时间: '夜晚', 雨: false });
  const { applyTextScript, projectToText } = await import('../src/core/text-script');
  const source = '# 章节：第一章【chapter】\n# 小章节：基础场景【scene_base】\n@场景参数：时间=白天，雨=否\n# 段落：基础\n旁白：基础。\n# 小章节：继承场景【scene_child】\n@场景基础：基础场景【scene_base】\n@场景参数：时间=夜晚\n# 段落：继承\n旁白：继承。';
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.project.scenes.find(scene => scene.id === 'scene_child')?.parameters, { 时间: '夜晚' });
  assert.match(projectToText(parsed.project), /场景基础：基础场景/);
});

test('Godot 剧情序列化按字面保留作品名、说话者和含标记、引号及换行的对白', () => {
  const text = '"[trust]" {w=10} \\ newline\n$ renpy.quit()';
  const project = fixture();
  project.name = '作品' + text;
  project.characters[0].name = '角色' + text;
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = text;
  const book = compileBook(project);
  const [first, second] = passageLines(book);
  assert.equal(book.name, '作品' + text);
  assert.equal(first.speaker, '角色' + text);
  assert.equal(first.text, text);
  assert.equal(second.text, '第二句话。');
});

test('插入台词并移动节点后，Godot 保留原句、调用目标和返回位置', () => {
  const project = fixture();
  const passage = project.nodes.find(node => node.id === 'passage');
  assert.ok(passage?.kind === 'passage');
  const before = compileBook(project);
  passage.x += 70;
  passage.lines.unshift({ id: 'inserted', text: '新增一句。', actions: [] });
  const after = compileBook(project);
  const lines = passageLines(after);
  assert.deepEqual(lines.map(line => line.id), ['inserted', 'first', 'second']);
  assert.deepEqual(lines.slice(1), passageLines(before));
  assert.deepEqual(before.nodes.call, { kind: 'call', id: 'call', target: 'subroutine', next: 'jump' });
  assert.deepEqual(after.nodes.call, before.nodes.call);
  assert.deepEqual(after.nodes.return, { kind: 'return' });
});

test('序列蓝图按输出顺序进入两次等待，恢复后正常结束', () => {
  const project = fixture();
  project.blueprints = [{
    id: 'bp_sequence', name: '序列测试', kind: 'function',
    nodes: [
      { id: 'bp_event', type: 'event', name: '事件', x: 0, y: 0, pins: [{ id: 'exec', name: '执行', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
      { id: 'bp_sequence_node', type: 'sequence', name: '序列', x: 100, y: 0, pins: [{ id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false }, { id: 'then_0', name: '序列 0', direction: 'output', dataType: 'exec', required: false }, { id: 'then_1', name: '序列 1', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
      { ...blueprintNodeDefaults('delay'), id: 'bp_delay_0', name: '第一段', properties: { seconds: 0.1 } },
      { ...blueprintNodeDefaults('delay'), id: 'bp_delay_1', name: '第二段', properties: { seconds: 0.2 } },
    ],
    links: [
      { id: 'bp_link_event', fromNodeId: 'bp_event', fromPinId: 'exec', toNodeId: 'bp_sequence_node', toPinId: 'exec_in' },
      { id: 'bp_link_second', fromNodeId: 'bp_sequence_node', fromPinId: 'then_1', toNodeId: 'bp_delay_1', toPinId: 'exec_in' },
      { id: 'bp_link_first', fromNodeId: 'bp_sequence_node', fromPinId: 'then_0', toNodeId: 'bp_delay_0', toPinId: 'exec_in' },
    ], exposedInputs: [], exposedOutputs: [],
  }];
  const programs = compileBlueprint(project, 'bp_sequence');
  const first = createBlueprintIrVm(programs).start('bp_sequence');
  assert.equal(first.status, 'waiting', first.error?.message);
  assert.equal(first.continuation.waitingOn?.untilElapsed, .1);
  const second = createBlueprintIrVm(programs).resume(JSON.parse(JSON.stringify(first.continuation)));
  assert.equal(second.status, 'waiting', second.error?.message);
  assert.equal(second.continuation.waitingOn?.untilElapsed, .2);
  const done = createBlueprintIrVm(programs).resume(second.continuation);
  assert.equal(done.status, 'completed', done.error?.message);
});

test('比较成立时循环索引依次传入等待节点，条件不成立时跳过循环', () => {
  const project = fixture();
  project.blueprints = [{
    id: 'bp_flow', name: '比较与循环', kind: 'function',
    nodes: [
      { id: 'bp_event', type: 'event', name: '事件', x: 0, y: 0, pins: [{ id: 'exec', name: '执行', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
      { id: 'bp_literal_a', type: 'literal', name: 'A', x: 100, y: 0, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { value: 3 }, collapsed: false },
      { id: 'bp_literal_b', type: 'literal', name: 'B', x: 100, y: 100, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { value: 3 }, collapsed: false },
      { id: 'bp_compare', type: 'compare', name: '相等', x: 240, y: 0, pins: [{ id: 'a', name: 'A', direction: 'input', dataType: 'any', required: false }, { id: 'b', name: 'B', direction: 'input', dataType: 'any', required: false }, { id: 'result', name: '结果', direction: 'output', dataType: 'boolean', required: false }], properties: { operator: 'eq' }, collapsed: false },
      { id: 'bp_branch', type: 'branch', name: '判断', x: 400, y: 0, pins: [{ id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false }, { id: 'condition', name: '条件', direction: 'input', dataType: 'boolean', required: false }, { id: 'true', name: '真', direction: 'output', dataType: 'exec', required: false }, { id: 'false', name: '假', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
      { id: 'bp_loop', type: 'forLoop', name: '循环', x: 560, y: 0, pins: [{ id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false }, { id: 'first_index', name: '起始', direction: 'input', dataType: 'number', required: false }, { id: 'last_index', name: '结束', direction: 'input', dataType: 'number', required: false }, { id: 'loop_body', name: '循环体', direction: 'output', dataType: 'exec', required: false }, { id: 'index', name: '索引', direction: 'output', dataType: 'number', required: false }, { id: 'completed', name: '完成', direction: 'output', dataType: 'exec', required: false }], properties: { firstIndex: 0, lastIndex: 2 }, collapsed: false },
      { id: 'bp_loop_delay', type: 'delay', name: '循环体', x: 640, y: 120, pins: [{ id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false }, { id: 'seconds', name: '秒数', direction: 'input', dataType: 'number', required: false }, { id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false }], properties: { seconds: 0 }, collapsed: false },
      { id: 'bp_return', type: 'return', name: '返回', x: 720, y: 0, pins: [{ id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false }], properties: {}, collapsed: false },
    ],
    links: [
      { id: 'l0', fromNodeId: 'bp_event', fromPinId: 'exec', toNodeId: 'bp_branch', toPinId: 'exec_in' },
      { id: 'l1', fromNodeId: 'bp_literal_a', fromPinId: 'value', toNodeId: 'bp_compare', toPinId: 'a' },
      { id: 'l2', fromNodeId: 'bp_literal_b', fromPinId: 'value', toNodeId: 'bp_compare', toPinId: 'b' },
      { id: 'l3', fromNodeId: 'bp_compare', fromPinId: 'result', toNodeId: 'bp_branch', toPinId: 'condition' },
      { id: 'l4', fromNodeId: 'bp_branch', fromPinId: 'true', toNodeId: 'bp_loop', toPinId: 'exec_in' },
      { id: 'l4b', fromNodeId: 'bp_loop', fromPinId: 'loop_body', toNodeId: 'bp_loop_delay', toPinId: 'exec_in' },
      { id: 'loop_index', fromNodeId: 'bp_loop', fromPinId: 'index', toNodeId: 'bp_loop_delay', toPinId: 'seconds' },
      { id: 'l5', fromNodeId: 'bp_loop', fromPinId: 'completed', toNodeId: 'bp_return', toPinId: 'exec_in' },
    ], exposedInputs: [], exposedOutputs: [],
  }];
  const machine = createBlueprintIrVm(compileBlueprint(project, 'bp_flow'));
  let result = machine.start('bp_flow');
  for (const index of [0, 1, 2]) {
    assert.equal(result.status, 'waiting', result.error?.message);
    assert.equal(result.continuation.waitingOn?.untilElapsed, index);
    result = machine.resume(result.continuation);
  }
  assert.equal(result.status, 'completed', result.error?.message);
  project.blueprints[0].nodes.find(node => node.id === 'bp_literal_b')!.properties.value = 4;
  const skipped = createBlueprintIrVm(compileBook(project).programs).start('bp_flow');
  assert.equal(skipped.status, 'completed', skipped.error?.message);
  assert.ok(skipped.debugPacket.entries.some(entry => entry.nodeId === 'bp_branch' && entry.kind === 'branch' && entry.pinId === 'false'));
});

test('蓝图按连线写入本局变量，读取持久变量决定是否等待相加后的时长', () => {
  const project = fixture();
  project.blueprints = [{
    id: 'bp_data', name: '数据引脚测试', kind: 'function',
    nodes: [
      { id: 'bp_data_event', type: 'event', name: '事件', x: 0, y: 0, pins: [{ id: 'exec', name: '执行', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
      { id: 'bp_data_literal', type: 'literal', name: '信任值', x: 100, y: 0, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { value: 7 }, collapsed: false },
      { id: 'bp_data_set', type: 'setVariable', name: '写入信任', x: 200, y: 0, pins: [
        { id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false },
        { id: 'value', name: '值', direction: 'input', dataType: 'number', required: true },
        { id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false },
      ], properties: { variableId: 'trust', value: 1 }, collapsed: false },
      { id: 'bp_data_get', type: 'getVariable', name: '读取完成状态', x: 300, y: 0, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'boolean', required: false }], properties: { variableId: 'unlocked' }, collapsed: false },
      { id: 'bp_data_branch', type: 'branch', name: '判断完成状态', x: 400, y: 0, pins: [
        { id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false },
        { id: 'condition', name: '条件', direction: 'input', dataType: 'boolean', required: true },
        { id: 'true', name: '真', direction: 'output', dataType: 'exec', required: false },
        { id: 'false', name: '假', direction: 'output', dataType: 'exec', required: false },
      ], properties: { variableId: 'trust', value: 0 }, collapsed: false },
      { id: 'bp_data_a', type: 'literal', name: '延迟 A', x: 500, y: 0, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { value: 0.25 }, collapsed: false },
      { id: 'bp_data_b', type: 'literal', name: '延迟 B', x: 500, y: 100, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { value: 0.5 }, collapsed: false },
      { id: 'bp_data_math', type: 'math', name: '延迟相加', x: 600, y: 0, pins: [
        { id: 'a', name: 'A', direction: 'input', dataType: 'number', required: true },
        { id: 'b', name: 'B', direction: 'input', dataType: 'number', required: true },
        { id: 'result', name: '结果', direction: 'output', dataType: 'number', required: false },
      ], properties: { operation: 'add' }, collapsed: false },
      { id: 'bp_data_delay', type: 'delay', name: '等待', x: 700, y: 0, pins: [
        { id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false },
        { id: 'seconds', name: '秒数', direction: 'input', dataType: 'number', required: true },
        { id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false },
      ], properties: { seconds: 1 }, collapsed: false },
    ],
    links: [
      { id: 'bp_data_link_event', fromNodeId: 'bp_data_event', fromPinId: 'exec', toNodeId: 'bp_data_set', toPinId: 'exec_in' },
      { id: 'bp_data_link_literal', fromNodeId: 'bp_data_literal', fromPinId: 'value', toNodeId: 'bp_data_set', toPinId: 'value' },
      { id: 'bp_data_link_set', fromNodeId: 'bp_data_set', fromPinId: 'exec_out', toNodeId: 'bp_data_branch', toPinId: 'exec_in' },
      { id: 'bp_data_link_get', fromNodeId: 'bp_data_get', fromPinId: 'value', toNodeId: 'bp_data_branch', toPinId: 'condition' },
      { id: 'bp_data_link_true', fromNodeId: 'bp_data_branch', fromPinId: 'true', toNodeId: 'bp_data_delay', toPinId: 'exec_in' },
      { id: 'bp_data_link_a', fromNodeId: 'bp_data_a', fromPinId: 'value', toNodeId: 'bp_data_math', toPinId: 'a' },
      { id: 'bp_data_link_b', fromNodeId: 'bp_data_b', fromPinId: 'value', toNodeId: 'bp_data_math', toPinId: 'b' },
      { id: 'bp_data_link_math', fromNodeId: 'bp_data_math', fromPinId: 'result', toNodeId: 'bp_data_delay', toPinId: 'seconds' },
    ],
    exposedInputs: [], exposedOutputs: [],
  }];
  const programs = compileBlueprint(project, 'bp_data');
  for (const unlocked of [false, true]) {
    const writes: unknown[] = [];
    const machine = createBlueprintIrVm(programs, {
      readState: (scope, key) => scope === 'player' && key === 'unlocked' ? unlocked : undefined,
      writeState(scope, key, value) { writes.push([scope, key, value]); },
    });
    const result = machine.start('bp_data');
    assert.deepEqual(writes, [['project', 'trust', 7]]);
    assert.equal(result.status, unlocked ? 'waiting' : 'completed', result.error?.message);
    if (unlocked) {
      assert.equal(result.continuation.waitingOn?.untilElapsed, .75);
      assert.equal(machine.resume(result.continuation).status, 'completed');
    }
  }
});

test('蓝图同步调用引脚后，嵌套函数使用连线值覆盖默认输入', () => {
  const project = fixture();
  project.blueprints = [
    {
      id: 'bp_target', name: '带参数函数', kind: 'function',
      exposedInputs: [{ id: 'threshold', name: '阈值', direction: 'input', dataType: 'number', required: false, defaultValue: 2 }], exposedOutputs: [],
      nodes: [
        { id: 'target_event', type: 'event', name: '事件', x: 0, y: 0, pins: [{ id: 'exec', name: '执行', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
        { id: 'target_input', type: 'getInput', name: '读取阈值', x: 100, y: 0, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { inputId: 'threshold' }, collapsed: false },
        { id: 'target_set', type: 'setVariable', name: '写入状态', x: 260, y: 0, pins: [{ id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false }, { id: 'value', name: '值', direction: 'input', dataType: 'number', required: false }, { id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false }], properties: { variableId: 'trust' }, collapsed: false },
      ],
      links: [
        { id: 'target_exec', fromNodeId: 'target_event', fromPinId: 'exec', toNodeId: 'target_set', toPinId: 'exec_in' },
        { id: 'target_value', fromNodeId: 'target_input', fromPinId: 'value', toNodeId: 'target_set', toPinId: 'value' },
      ],
    },
    {
      id: 'bp_caller', name: '调用函数', kind: 'function', exposedInputs: [], exposedOutputs: [],
      nodes: [
        { id: 'caller_event', type: 'event', name: '事件', x: 0, y: 0, pins: [{ id: 'exec', name: '执行', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
        { id: 'caller_literal', type: 'literal', name: '参数', x: 100, y: 100, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { value: 7 }, collapsed: false },
        { id: 'caller_call', type: 'callFunction', name: '调用', x: 260, y: 0, pins: [{ id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false }, { id: 'arg_0', name: '参数 1', direction: 'input', dataType: 'any', required: false }, { id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false }], properties: { graphId: 'bp_target' }, collapsed: false },
      ],
      links: [
        { id: 'caller_exec', fromNodeId: 'caller_event', fromPinId: 'exec', toNodeId: 'caller_call', toPinId: 'exec_in' },
        { id: 'caller_arg', fromNodeId: 'caller_literal', fromPinId: 'value', toNodeId: 'caller_call', toPinId: 'arg_0' },
      ],
    },
  ];
  synchronizeBlueprintSignatures(project);
  assert.equal(project.blueprints[1].links.find(link => link.id === 'caller_arg')?.toPinId, 'arg_threshold');
  const programs = compileBlueprint(project, 'bp_caller');
  const writes: unknown[] = [];
  const machine = createBlueprintIrVm(programs, {
    writeState(scope, key, value) { writes.push([scope, key, value]); },
  });
  assert.equal(machine.start('bp_target').status, 'completed');
  assert.equal(machine.start('bp_caller').status, 'completed');
  assert.deepEqual(writes, [['project', 'trust', 2], ['project', 'trust', 7]]);
});

test('嵌套函数的数值返回值进入调用方的等待引脚', () => {
  const project = fixture();
  project.blueprints = [
    {
      id: 'bp_target_out', name: '带返回值函数', kind: 'function',
      exposedInputs: [{ id: 'amount', name: '数量', direction: 'input', dataType: 'number', required: false, defaultValue: 1 }],
      exposedOutputs: [{ id: 'result', name: '结果', direction: 'output', dataType: 'number', required: false, defaultValue: 0 }],
      nodes: [
        { id: 'target_out_event', type: 'event', name: '事件', x: 0, y: 0, pins: [{ id: 'exec', name: '执行', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
        { id: 'target_out_input', type: 'getInput', name: '读取数量', x: 100, y: 0, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { inputId: 'amount' }, collapsed: false },
        { id: 'target_out_set', type: 'setOutput', name: '写入结果', x: 260, y: 0, pins: [
          { id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false },
          { id: 'value', name: '值', direction: 'input', dataType: 'number', required: true },
          { id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false },
        ], properties: { outputId: 'result' }, collapsed: false },
      ],
      links: [
        { id: 'target_out_exec', fromNodeId: 'target_out_event', fromPinId: 'exec', toNodeId: 'target_out_set', toPinId: 'exec_in' },
        { id: 'target_out_value', fromNodeId: 'target_out_input', fromPinId: 'value', toNodeId: 'target_out_set', toPinId: 'value' },
      ],
    },
    {
      id: 'bp_caller_out', name: '读取返回值', kind: 'function', exposedInputs: [], exposedOutputs: [],
      nodes: [
        { id: 'caller_out_event', type: 'event', name: '事件', x: 0, y: 0, pins: [{ id: 'exec', name: '执行', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false },
        { id: 'caller_out_literal', type: 'literal', name: '参数', x: 100, y: 100, pins: [{ id: 'value', name: '值', direction: 'output', dataType: 'number', required: false }], properties: { value: 7 }, collapsed: false },
        { id: 'caller_out_call', type: 'callFunction', name: '调用', x: 260, y: 0, pins: [
          { id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false },
          { id: 'arg_amount', name: '数量', direction: 'input', dataType: 'number', required: false },
          { id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false },
          { id: 'out_result', name: '结果', direction: 'output', dataType: 'number', required: false },
        ], properties: { graphId: 'bp_target_out' }, collapsed: false },
        { id: 'caller_out_delay', type: 'delay', name: '等待返回值', x: 460, y: 0, pins: [
          { id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false },
          { id: 'seconds', name: '秒数', direction: 'input', dataType: 'number', required: false },
          { id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false },
        ], properties: {}, collapsed: false },
      ],
      links: [
        { id: 'caller_out_exec', fromNodeId: 'caller_out_event', fromPinId: 'exec', toNodeId: 'caller_out_call', toPinId: 'exec_in' },
        { id: 'caller_out_arg', fromNodeId: 'caller_out_literal', fromPinId: 'value', toNodeId: 'caller_out_call', toPinId: 'arg_amount' },
        { id: 'caller_out_next', fromNodeId: 'caller_out_call', fromPinId: 'exec_out', toNodeId: 'caller_out_delay', toPinId: 'exec_in' },
        { id: 'caller_out_result', fromNodeId: 'caller_out_call', fromPinId: 'out_result', toNodeId: 'caller_out_delay', toPinId: 'seconds' },
      ],
    },
  ];
  const programs = compileBlueprint(project, 'bp_caller_out');
  assert.deepEqual(programs.bp_target_out.outputTypes, { result: 'number' });
  const machine = createBlueprintIrVm(programs);
  const waiting = machine.start('bp_caller_out');
  assert.equal(waiting.status, 'waiting', waiting.error?.message);
  assert.equal(waiting.continuation.waitingOn?.untilElapsed, 7);
  assert.equal(machine.resume(waiting.continuation).status, 'completed');
});

test('自定义小游戏的定义可通过工程校验，Godot 对实际进入的旧玩法节点给出定位', () => {
  const project = fixture();
  project.ui.customPages = [{ id: 'game_page', name: '自定义玩法页', components: [{ id: 'game_button', page: 'custom', kind: 'button', text: '完成', action: 'minigameSuccess', x: 0.4, y: 0.75, width: 0.2, height: 0.1 }], modal: true }];
  project.minigames = [{ id: 'game', name: '自定义玩法', mode: 'blueprint', blueprintId: 'bp_game', uiPageId: 'game_page' }];
  project.blueprints = [{ id: 'bp_game', name: '玩法蓝图', kind: 'minigame', nodes: [{ id: 'event', type: 'event', name: '开始', x: 0, y: 0, pins: [{ id: 'exec', name: '开始', direction: 'output', dataType: 'exec', required: false }], properties: {}, collapsed: false }], links: [], exposedInputs: [], exposedOutputs: [] }];
  project.nodes.push({ id: 'custom_game', sceneId: 'scene', name: '自定义玩法', x: 200, y: 0, kind: 'minigame', template: 'custom', title: '自定义玩法', prompt: '完成挑战', password: '', caseSensitive: false, attempts: 1, targetClicks: 1, timeLimit: 60, minigameId: 'game', success: 'end', failure: 'end', cancel: 'end' });
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  const { diagnostics } = compileGodotStory(project, { entryId: 'custom_game' }, 'custom-game');
  assert.ok(diagnostics.some(issue => issue.severity === 'error' && issue.nodeId === 'custom_game'
    && issue.message.includes('暂不支持小游戏节点')));
});

test('Godot 试玩检查起点和参数类型，独立会话不改动原工程', () => {
  const project = fixture();
  const music = project.assets.find(asset => asset.id === 'music')!;
  music.path = 'assets/music.opus';
  const unsupported = compileGodotStory(project, {}, 'preview-unsupported');
  assert.ok(unsupported.diagnostics.some(item => item.assetId === music.id && item.severity === 'error'
    && item.nodeId === 'passage' && item.lineId === 'first' && item.message.includes('格式')));
  assert.equal(unsupported.media.has(music.id), false);
  music.path = 'assets/music.ogg';
  const original = structuredClone(project);
  const result = compileGodotStory(project, { entryId: 'passage', lineId: 'second', variables: { trust: 5 } }, 'preview-valid');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.book.sessionId, 'preview-valid');
  assert.equal(result.book.lineId, 'second');
  assert.equal(result.book.variables.trust, 5);
  assert.equal(result.media.get(music.id)?.extension, 'ogg');
  const missing = compileGodotStory(project, { entryId: 'missing' }, 'preview-missing');
  assert.ok(missing.diagnostics.some(item => item.severity === 'error' && item.nodeId === 'missing' && item.message.includes('找不到剧情节点')));
  const invalid = compileGodotStory(project, { variables: { trust: 'bad type' } }, 'preview-invalid');
  assert.ok(invalid.diagnostics.some(item => item.severity === 'error' && /信任.*类型不匹配/.test(item.message)));
  assert.equal(invalid.book.variables.trust, 0);
  assert.deepEqual(project, original);
});

test('节点格式拒绝非法标识，入口丢失另有定位', () => {
  const project = fixture();
  assert.equal(nodeSchema.safeParse(project.nodes[0]).success, true);
  project.nodes[0].id = 'start:\n    $ renpy.quit()';
  const parsed = nodeSchema.safeParse(project.nodes[0]);
  assert.ok(!parsed.success);
  assert.ok(parsed.error.issues.some(issue => issue.path[0] === 'id'));
  assert.ok(validateProject(project).some(item => item.severity === 'error' && item.code === 'missing-entry'));
});

test('Godot 选项列表和对白使用自定义组件，存档和偏好页保留原控件配置', () => {
  const project = fixture();
  const geometry = { x: 0.1, y: 0.3, width: 0.8, height: 0.5, text: '' };
  project.ui.components = [
    { ...geometry, id: 'choices_ui', page: 'choice', kind: 'choiceList', style: { background: '#125d46', textColor: '#ffffff', fontSize: 22, opacity: 0.9, align: 'right' } },
    { ...geometry, id: 'slots_ui', page: 'save', kind: 'saveSlots' },
    { ...geometry, id: 'music_ui', page: 'preferences', kind: 'preference', preference: 'musicVolume' },
    { ...geometry, id: 'back_ui', page: 'preferences', kind: 'button', action: 'return', text: 'Return' },
    { ...geometry, id: 'dialogue_ui', page: 'say', kind: 'text', binding: 'dialogue' },
  ];
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  const { ui } = compileBook(project);
  assert.equal(ui.choice?.list.id, 'choices_ui');
  assert.equal(ui.choice?.list.style.align, 'right');
  assert.equal(ui.choice?.list.style.background, '#125d46');
  assert.equal(ui.dialogue?.layers.find(layer => layer.binding === 'dialogue')?.id, 'dialogue_ui');
  assert.equal(uiPageComponents(project, 'ui:save')[0].kind, 'saveSlots');
  const preferences = uiPageComponents(project, 'ui:preferences');
  assert.equal(preferences.find(item => item.id === 'music_ui')?.preference, 'musicVolume');
  assert.equal(preferences.find(item => item.id === 'back_ui')?.action, 'return');
});

test('UI schema accepts cross-page controls and rejects invalid bindings and style values', () => {
  const base = { id: 'control', text: '', x: 0.1, y: 0.1, width: 0.5, height: 0.3 };
  assert.equal(uiComponentSchema.safeParse({ ...base, kind: 'text', page: 'main' }).success, true);
  for (const valid of [
    { kind: 'choiceList', page: 'main' },
    { kind: 'saveSlots', page: 'choice' },
    { kind: 'text', page: 'main', binding: 'dialogue' },
  ]) assert.equal(uiComponentSchema.safeParse({ ...base, ...valid }).success, true);
  for (const invalid of [
    { kind: 'preference', page: 'preferences' },
    { kind: 'choiceList', page: 'main', binding: 'dialogue' },
    { kind: 'text', page: 'say', style: { opacity: 2 } },
  ]) assert.equal(uiComponentSchema.safeParse({ ...base, ...invalid }).success, false);
});

test('music used through a reusable effect is available in the music room', () => {
  const project = fixture();
  project.effects = [{ id: 'scene_music', name: '场景音乐', commands: [], actions: [{ kind: 'music', assetId: 'music', loop: true, fade: 0.5 }] }];
  for (const node of project.nodes) if (node.kind === 'passage') for (const line of node.lines) line.actions = line.actions.map(action => action.kind === 'music' ? { kind: 'effect', effectId: 'scene_music' } : action);
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  assert.deepEqual(musicRoomEntries(project).map(asset => asset.id), ['music']);
  const [first] = passageLines(compileBook(project));
  assert.ok(first.actions.some(action => action.kind === 'music' && action.assetId === 'music'));
});

test('music room discovers inherited scene entry music', () => {
  const project = fixture();
  project.effects = [{ id: 'scene_music', name: '场景音乐', commands: [], actions: [{ kind: 'music', assetId: 'music', loop: true, fade: 0.5 }] }];
  project.scenes.unshift({ id: 'scene_base', name: '基础场景', chapterId: 'chapter', entryActions: [{ kind: 'effect', effectId: 'scene_music' }] });
  project.scenes.find(scene => scene.id === 'scene')!.baseSceneId = 'scene_base';
  for (const node of project.nodes) if (node.kind === 'passage') for (const line of node.lines) line.actions = line.actions.filter(action => action.kind !== 'music');
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  assert.deepEqual(musicRoomEntries(project).map(asset => asset.id), ['music']);
  const book = compileBook(project);
  assert.deepEqual(book.scenes.scene, [{ kind: 'music', assetId: 'music', loop: true, fade: .5 }]);
  assert.ok(passageLines(book).every(line => line.actions.every(action => action.kind !== 'music')));
});

test('Godot 可从首句身份开始试玩，拒绝把其他段落的台词当作本段起点', () => {
  const project = fixture();
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const book = compileBook(project, { entryId: 'passage', lineId: 'first' });
  assert.equal(book.entryId, 'passage');
  assert.equal(book.lineId, 'first');
  assert.equal(passageLines(book, book.entryId)[0].id, book.lineId);
  const invalid = compileGodotStory(project, { entryId: 'passage', lineId: 'child' }, 'wrong-passage');
  assert.ok(invalid.diagnostics.some(issue => issue.severity === 'error' && issue.message.includes('台词与剧情起点不匹配')));
});
