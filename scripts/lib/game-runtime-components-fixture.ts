import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintGraph, type Project, type UiComponent } from '../../src/core/model';

export const gameRuntimeLines = ['常驻组件检查第一句。', '常驻组件检查第二句。', '常驻组件检查第三句。'];

export function gameRuntimeComponentsFixture(): Project {
  const project = createProject('游戏运行组件验收');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = gameRuntimeLines.map((text, index) => ({ id: `runtime_line_${index}`, text, actions: [] }));
  project.gameFlow = undefined;
  project.schemaVersion = 38;
  project.characters = [{ id: 'guest', name: '访客', color: '#ffffff', expressions: [] }];
  project.variables = [
    { id: 'kept_music', name: '音乐', type: 'number', initial: .66, persistent: true, resetWithSettings: true },
    { id: 'story_sound', name: '音效', type: 'number', initial: .45, persistent: false, resetWithSettings: false },
    { id: 'guest_level', name: '访客声音', type: 'number', initial: .73, persistent: true, resetWithSettings: false },
    { id: 'window_size', name: '窗口尺寸', type: 'string', initial: '960x540', persistent: true, resetWithSettings: true },
    { id: 'window_full', name: '全屏', type: 'boolean', initial: false, persistent: true, resetWithSettings: true },
    { id: 'exit_count', name: '退出次数', type: 'number', initial: 0, persistent: true, resetWithSettings: false },
    { id: 'launch_count', name: '启动次数', type: 'number', initial: 0, persistent: true, resetWithSettings: false },
  ];
  const source = 'function start(exits: string, launches: string): void { setState("starts", getStateNumber("starts") + 1); setVariable("launches", getVariableNumber("launches") + 1); emitMessage("ready"); }\nfunction tick(exits: string, launches: string): void { setState("ticks", getStateNumber("ticks") + 1); }\nfunction finish(exits: string, launches: string): void { setVariable("exits", getVariableNumber("exits") + 1); }';
  const script: BlueprintGraph = { ...createBlueprintGraph('function', '常驻计时'), id: 'game_counter', nodes: [], links: [], script: { version: 2, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 2 })) };
  script.componentDefinition = { version: 2, fields: { exits: { type: 'variable', variableType: 'number', access: 'readWrite' }, launches: { type: 'variable', variableType: 'number', access: 'readWrite' } }, state: [{ id: 'starts', name: '启动次数', type: 'number', initial: 0 }, { id: 'ticks', name: '次数', type: 'number', initial: 0 }], events: [{ event: 'show', id: 'start', scriptFunction: 'start' }, { event: 'timer', id: 'tick', scriptFunction: 'tick', intervalSeconds: .5 }, { event: 'hide', id: 'finish', scriptFunction: 'finish' }], messages: [{ name: 'ready' }], capabilities: { variables: [{ fieldId: 'exits', access: 'readWrite' }, { fieldId: 'launches', access: 'readWrite' }], emits: ['ready'] } };
  const listener = createBlueprintGraph('function', '常驻消息接收');
  listener.id = 'game_listener';
  const entry = listener.nodes.find(node => node.type === 'event')!;
  listener.componentDefinition = { version: 2, events: [{ event: 'message', id: 'receive', message: 'ready', entryNodeId: entry.id }], state: [{ id: 'received', name: '已收到', type: 'boolean', initial: false }], messages: [{ name: 'ready' }], capabilities: { receives: ['ready'] } };
  const mark = blueprintNodeDefaults('setComponentState');
  mark.properties = { stateId: 'received', value: true };
  listener.nodes.push(mark);
  project.blueprints = [script, listener];
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '游戏运行', objects: [
    { id: 'system_audio', name: '声音', components: [
      { id: 'mix', builtin: { type: 'audioSettings', version: 1, fields: { musicVolume: { source: 'parameter', parameterId: 'kept_music', inheritPlayerValue: true }, soundVolume: { source: 'parameter', parameterId: 'story_sound' }, voiceVolume: { source: 'constant', value: .28 } } } },
      { id: 'guest_voice', builtin: { type: 'characterVolume', version: 1, characterId: 'guest', fields: { characterVolume: { source: 'parameter', parameterId: 'guest_level' } } } },
    ] },
    { id: 'system_window', name: '显示', components: [{ id: 'screen_size', builtin: { type: 'windowSettings', version: 1, fields: { windowSize: { source: 'parameter', parameterId: 'window_size' }, fullscreen: { source: 'parameter', parameterId: 'window_full' } } } }] },
    { id: 'system_session', name: '会话', components: [
      { id: 'counter', behavior: { id: 'counter', version: 2, definition: true, graphId: script.id, event: 'show', inputs: { exits: { source: 'variable', variableId: 'exit_count', access: 'readWrite' }, launches: { source: 'variable', variableId: 'launch_count', access: 'readWrite' } } } },
      { id: 'listener', behavior: { id: 'listener', version: 2, definition: true, graphId: listener.id, event: 'message', inputs: {} } },
    ] },
  ] };
  const button = (id: string, action: UiComponent['action'], y: number): UiComponent => ({ id, page: 'custom', kind: 'button', action, text: id, x: .1, y, width: .45, height: .1 });
  project.ui.customPages = [{ id: 'local_panel', name: '测试页', modal: true, components: [
    { ...button('legacy_music', 'setPlayerPreference', .1), preference: 'musicVolume', preferenceValue: .31 }, button('reset_all', 'resetPreferences', .25), button('leave', 'return', .4), button('end_game', 'quit', .55),
  ] }];
  project.ui.confirmation = { routes: { resetPreferences: { enabled: false }, quit: { enabled: false } } };
  synchronizeBlueprintSignatures(project);
  connectBlueprintPins(listener, entry.id, 'exec', mark.id, 'exec_in');
  return project;
}
