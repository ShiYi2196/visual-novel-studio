import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from '../../src/core/model';
import { gameFlowSchema } from '../../src/core/game-flow-schema';
import { withAuthorWorkflowFormat } from '../../src/core/project-format';
import { setStoryEntryTarget } from '../../src/core/story-entry';

export const storyEntryStartIds = { initializer: 'qa_initializer', defaultInitializer: 'qa_default_initializer', titleGraph: 'qa_title_entry', startNode: 'qa_begin_game', entryGraph: 'qa_enter_story', entryNode: 'qa_enter_node' } as const;

export function storyEntryStartFixture(name = '剧情入口与新游戏验收'): Project {
  const project = createProject(name);
  project.id = 'qa_story_entry_start';
  project.chapters = [{ id: 'main_chapter', name: '主线' }, { id: 'side_chapter', name: '番外' }, { id: 'cross_chapter', name: '跨章尾声' }, { id: 'legacy_chapter', name: '旧版兼容' }];
  project.scenes = [
    { id: 'main_scene', chapterId: 'main_chapter', name: '主线开场' }, { id: 'side_scene', chapterId: 'side_chapter', name: '番外开场' },
    { id: 'cross_scene', chapterId: 'cross_chapter', name: '跨章结尾' }, { id: 'legacy_scene', chapterId: 'legacy_chapter', name: '旧调用' },
  ];
  const position = { x: 120, y: 120 };
  const line = (id: string, text: string) => ({ id, text, actions: [] });
  project.entryId = 'main_begin';
  project.nodes = [
    { ...position, id: 'main_begin', name: '主线入口', kind: 'start', sceneId: 'main_scene', next: 'main_passage' },
    { ...position, id: 'main_passage', name: '主线正文', kind: 'passage', sceneId: 'main_scene', lines: [line('main_one', '主线第一句。'), line('main_two', '主线第二句。')], next: 'main_end' },
    { ...position, id: 'main_end', name: '主线结束', kind: 'end', sceneId: 'main_scene' },
    { ...position, id: 'side_begin', name: '番外入口', kind: 'start', sceneId: 'side_scene', next: 'side_passage' },
    { ...position, id: 'side_passage', name: '番外正文', kind: 'passage', sceneId: 'side_scene', lines: [line('side_one', '番外第一句。'), line('side_two', '番外第二句。')], next: 'cross_passage' },
    { ...position, id: 'cross_passage', name: '跨章正文', kind: 'passage', sceneId: 'cross_scene', lines: [line('cross_one', '跨章后仍在调用中。')], next: 'cross_end' },
    { ...position, id: 'cross_end', name: '整段剧情结束', kind: 'end', sceneId: 'cross_scene' },
    { ...position, id: 'legacy_passage', name: '旧调用正文', kind: 'passage', sceneId: 'legacy_scene', lines: [line('legacy_one', '旧调用明确返回。')], next: 'legacy_return' },
    { ...position, id: 'legacy_return', name: '旧返回', kind: 'return', sceneId: 'legacy_scene' },
  ];
  project.variables = [
    { id: 'coins', name: '本局金币', type: 'number', initial: 7, persistent: false },
    { id: 'reset_observed', name: '初始化前金币', type: 'number', initial: -1, persistent: false },
    { id: 'player_name', name: '玩家名', type: 'string', initial: '设计初值', persistent: false },
    { id: 'hard_mode', name: '困难模式', type: 'boolean', initial: false, persistent: false },
    { id: 'after_call', name: '返回后标记', type: 'number', initial: 0, persistent: false },
    { id: 'old_stack', name: '旧标题栈标记', type: 'number', initial: 0, persistent: false },
    { id: 'default_count', name: '本机默认初始化次数', type: 'number', initial: 0, persistent: true },
    { id: 'custom_count', name: '本机自定义初始化次数', type: 'number', initial: 0, persistent: true },
  ];
  const graph = (id: string, name: string) => { const value = createBlueprintGraph('function', name); value.id = id; project.blueprints.push(value); return value; };
  const node = (owner: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}, id?: string) => {
    const value = blueprintNodeDefaults(type); Object.assign(value.properties, properties); if (id) value.id = id;
    value.x = 80 + owner.nodes.length * 340; value.y = 120; owner.nodes.push(value); return value;
  };
  const wire = (owner: BlueprintGraph, from: BlueprintNode, to: BlueprintNode, output = from.type === 'event' ? 'exec' : 'exec_out', input = 'exec_in') => {
    synchronizeBlueprintSignatures(project);
    const error = connectBlueprintPins(owner, from.id, output, to.id, input); if (error) throw new Error(error);
    return to;
  };
  const count = (owner: BlueprintGraph, previous: BlueprintNode, id: string) => {
    const read = node(owner, 'getVariable', { variableId: id }), add = node(owner, 'math', { operation: 'add', b: 1 }), write = node(owner, 'setVariable', { variableId: id });
    wire(owner, read, add, 'value', 'a'); wire(owner, add, write, 'result', 'value'); return wire(owner, previous, write);
  };
  const defaultInit = graph(storyEntryStartIds.defaultInitializer, '作品默认初始化');
  count(defaultInit, defaultInit.nodes[0], 'default_count');
  project.gameFlow = gameFlowSchema.parse({ schemaVersion: 1, beforeTitle: {}, beforeNewGame: [{ id: 'default_setup', kind: 'blueprint', graphId: defaultInit.id }] });
  const init = graph(storyEntryStartIds.initializer, '本局初始化');
  init.exposedInputs = [blueprintPin('seed', '初始金币', 'input', 'number', 42), blueprintPin('nickname', '玩家名', 'input', 'string', '主线'), blueprintPin('hard', '困难模式', 'input', 'boolean', true)];
  const readReset = node(init, 'getVariable', { variableId: 'coins' }), observed = node(init, 'setVariable', { variableId: 'reset_observed' });
  wire(init, readReset, observed, 'value', 'value'); wire(init, init.nodes[0], observed);
  let previous = observed;
  for (const [inputId, variableId] of [['seed', 'coins'], ['nickname', 'player_name'], ['hard', 'hard_mode']]) {
    const input = node(init, 'getInput', { inputId }), write = node(init, 'setVariable', { variableId });
    wire(init, input, write, 'value', 'value'); previous = wire(init, previous, write);
  }
  count(init, previous, 'custom_count');
  const title = graph(storyEntryStartIds.titleGraph, '标题蓝图开始新游戏');
  const dirty = node(title, 'setVariable', { variableId: 'coins', value: 99 }), read = node(title, 'getVariable', { variableId: 'coins' });
  const start = node(title, 'startGame', { graphId: init.id, arg_nickname: '蓝图入口', arg_hard: false }, storyEntryStartIds.startNode);
  setStoryEntryTarget(start, { kind: 'chapter', id: 'side_chapter' });
  wire(title, title.nodes[0], dirty); wire(title, dirty, start); wire(title, read, start, 'value', 'arg_seed');
  const entry = graph(storyEntryStartIds.entryGraph, '标题统一进入剧情');
  const enter = node(entry, 'playStory', { targetKind: 'chapter', chapterId: 'main_chapter', mode: 'jump' }, storyEntryStartIds.entryNode);
  wire(entry, entry.nodes[0], enter);
  const call = graph('qa_call_story', '调用番外后继续');
  const play = node(call, 'playStory', { targetKind: 'scene', sceneId: 'side_scene', mode: 'call' });
  const returned = node(call, 'setVariable', { variableId: 'after_call', value: 1 });
  wire(call, call.nodes[0], play); wire(call, play, returned);
  const jump = graph('qa_jump_story', '直接进入番外');
  wire(jump, jump.nodes[0], node(jump, 'playStory', { targetKind: 'scene', sceneId: 'side_scene', mode: 'jump' }));
  const legacy = graph('qa_legacy_call', '兼容旧播放剧情');
  const oldPlay = node(legacy, 'playStory', { nodeId: 'legacy_passage', mode: 'call' });
  delete oldPlay.properties.targetKind;
  oldPlay.pins.push(blueprintPin('exec_out', '剧情返回后', 'output', 'exec'));
  const oldReturned = node(legacy, 'setVariable', { variableId: 'after_call', value: 2 });
  wire(legacy, legacy.nodes[0], oldPlay); wire(legacy, oldPlay, oldReturned);
  const legacySwitch = graph('qa_legacy_switch', '兼容旧切换场景');
  wire(legacySwitch, legacySwitch.nodes[0], node(legacySwitch, 'switchScene', { sceneId: 'side_scene', mode: 'none' }));
  const late = graph('qa_old_stack', '旧标题事件不应继续');
  wire(late, late.nodes[0], node(late, 'setVariable', { variableId: 'old_stack', value: 1 }));
  const button = (id: string, text: string, page: 'main' | 'say', x: number, y: number, action: UiComponent['action'], extra: Partial<UiComponent> = {}): UiComponent => ({
    id, name: text, page, kind: 'button', text, x, y, width: page === 'main' ? .25 : .19, height: .08, action,
    style: { background: '#254353', hoverBackground: '#426879', textColor: '#ffffff', fontSize: 22 }, ...extra,
  });
  project.ui.pages = { main: { layout: 'custom' } };
  project.ui.components.push(
    { id: 'qa_title', kind: 'text', page: 'main', text: '剧情入口与新游戏', x: .16, y: .1, width: .7, height: .12, style: { textColor: '#ffffff', fontSize: 42 } },
    button('title_default', '默认开始', 'main', .16, .3, 'start'),
    button('title_main', '主线 · 指定初始化', 'main', .16, .42, 'start', { newGame: { graphId: init.id, inputs: { seed: 42, nickname: '主线入口', hard: true }, target: { kind: 'chapter', id: 'main_chapter' }, transition: { mode: 'dissolve', duration: .2, color: '#000000' } }, events: { onClick: late.id } }),
    button('title_side', '番外 · 指定初始化', 'main', .16, .54, 'start', { newGame: { graphId: init.id, inputs: { seed: 88, nickname: '番外入口', hard: false }, target: { kind: 'scene', id: 'side_scene' } } }),
    button('title_blueprint', '蓝图开始', 'main', .52, .3, 'blueprint', { blueprintId: title.id }),
    button('title_enter', '进入剧情', 'main', .52, .42, 'blueprint', { blueprintId: entry.id }),
    button('title_load', '读取已有存档', 'main', .52, .54, 'load'),
    button('call_side', '调用番外', 'say', .02, .03, 'blueprint', { blueprintId: call.id }),
    button('jump_side', '跳转番外', 'say', .23, .03, 'blueprint', { blueprintId: jump.id }),
    button('legacy_call', '旧调用', 'say', .44, .03, 'blueprint', { blueprintId: legacy.id }),
    button('legacy_switch', '旧切换', 'say', .65, .03, 'blueprint', { blueprintId: legacySwitch.id }),
    button('restart_main', '重新开始主线', 'say', .02, .14, 'start', { newGame: { graphId: init.id, inputs: { seed: 51, nickname: '重开入口', hard: true }, target: { kind: 'passage', id: 'main_passage' } } }),
  );
  synchronizeBlueprintSignatures(project);
  return withAuthorWorkflowFormat(project);
}
