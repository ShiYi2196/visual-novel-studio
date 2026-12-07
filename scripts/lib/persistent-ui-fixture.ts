import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { GameRuntimeComponent } from '../../src/core/game-runtime-schema';
import { ensureGameRuntimeUiPage } from '../../src/core/game-runtime-ui';
import { createProject, type BlueprintGraph } from '../../src/core/model';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiObject, addUiObjectComponent } from '../../src/core/ui-objects';
import { uiFixturePng } from './ui-fixture-image';

export const persistentStoryText = ['常驻界面第一句。', '常驻界面第二句。', '换章后的第三句。'];

export function persistentUiFixture() {
  const project = createProject('常驻界面验收');
  project.width = 960; project.height = 540;
  project.ui.confirmation = { routes: { mainMenu: { enabled: false } } };
  project.gameRuntime = { id: 'game_runtime', version: 1, name: '游戏运行时常驻对象', objects: [] };
  const page = ensureGameRuntimeUiPage(project);
  project.assets.push({ id: 'runtime_paint', kind: 'image', name: '常驻图片', path: 'assets/persistent.png' });
  project.variables.push({ id: 'paint_taps', name: '常驻点击', type: 'number', initial: 0, persistent: true }, { id: 'overlay_taps', name: '普通点击', type: 'number', initial: 0, persistent: false }, { id: 'runtime_exits', name: '退出次数', type: 'number', initial: 0, persistent: true }, { id: 'linked_music', name: '关联音量', type: 'number', initial: .58, persistent: false });
  const visual = insertUiObject(project, page.id, undefined, { name: '常驻画面', x: .08, y: .065, width: .235, height: .19 });
  const image = addUiObjectComponent(project, page.id, visual.id, 'image', { assetId: 'runtime_paint' });
  const label = addUiObjectComponent(project, page.id, visual.id, 'text', { text: '常驻状态' });

  const interaction = insertUiObject(project, page.id, undefined, { name: '常驻点击', x: .09, y: .09, width: .21, height: .14 });
  const button = addUiObjectComponent(project, page.id, interaction.id, 'button', { text: '', action: undefined });
  const inactive = insertUiObject(project, page.id, undefined, { name: '停用对象', x: .72, y: .09, width: .21, height: .14 });
  const disabled = addUiObjectComponent(project, page.id, inactive.id, 'button', { text: '', action: undefined });
  for (const child of [button, disabled]) child.skin = { hideText: true };
  project.gameRuntime.objects.push({ id: 'click_host', name: '常驻点击', uiObjectId: interaction.id, components: [] }, { id: 'disabled_host', name: '停用对象', uiObjectId: inactive.id, enabled: false, components: [] });
  const source = `function start(taps: string, exits: string): void { setState("starts", getStateNumber("starts") + 1); }
function tick(): void { setState("ticks", getStateNumber("ticks") + 1); }
function tap(taps: string): void { setState("clicks", getStateNumber("clicks") + 1); setVariable("taps", getVariableNumber("taps") + 1); }
function hide(exits: string): void { setVariable("exits", getVariableNumber("exits") + 1); }`;
  const graph: BlueprintGraph = { id: 'persistent_counter', name: '计时与点击', kind: 'function', nodes: [], links: [], script: { version: 2, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 2 })) };
  graph.componentDefinition = { version: 2,
    fields: { taps: { type: 'variable', variableType: 'number', access: 'readWrite' }, exits: { type: 'variable', variableType: 'number', access: 'readWrite' } },
    state: ['starts', 'clicks', 'ticks'].map(id => ({ id, name: id, type: 'number', initial: 0 })),
    events: [{ id: 'start', event: 'show', scriptFunction: 'start' }, { id: 'tick', event: 'timer', intervalSeconds: .35, scriptFunction: 'tick' }, { id: 'tap', event: 'click', scriptFunction: 'tap' }, { id: 'hide', event: 'hide', scriptFunction: 'hide' }],
    capabilities: { variables: [{ fieldId: 'taps', access: 'readWrite' }, { fieldId: 'exits', access: 'readWrite' }] },
  };
  project.blueprints.push(graph);
  interaction.scriptBehaviors = [{ id: 'counter_mount', version: 2, definition: true, graphId: graph.id, event: 'show', eventSources: { tap: button.id }, inputs: { taps: { source: 'variable', variableId: 'paint_taps', access: 'readWrite' }, exits: { source: 'variable', variableId: 'runtime_exits', access: 'readWrite' } } }];
  inactive.scriptBehaviors = [{ ...interaction.scriptBehaviors[0], id: 'disabled_mount', eventSources: { tap: disabled.id } }];
  const legacySource = `function start(publish: boolean): void { setState("starts", getStateNumber("starts") + 1); }
function tick(publish: boolean): void { setState("ticks", getStateNumber("ticks") + 1); if (publish) { emitMessage("heartbeat"); } }
function receive(): void { setState("messages", getStateNumber("messages") + 1); }`;
  const legacy: BlueprintGraph = { id: 'legacy_timer', name: '旧宿主计时', kind: 'function', nodes: [], links: [], script: { version: 2, language: 'vns-ts', source: legacySource }, ...behaviorScriptPins(compileBehaviorScript(legacySource, { version: 2 })) };
  legacy.componentDefinition = { version: 2,
    fields: { publish: { type: 'boolean' } },
    state: ['starts', 'ticks', 'messages'].map(id => ({ id, name: id, type: 'number', initial: 0 })),
    events: [{ id: 'start', event: 'show', scriptFunction: 'start' }, { id: 'tick', event: 'timer', intervalSeconds: .35, scriptFunction: 'tick' }, { id: 'receive', event: 'message', message: 'heartbeat', scriptFunction: 'receive' }],
    messages: [{ name: 'heartbeat' }], capabilities: { emits: ['heartbeat'], receives: ['heartbeat'] },
  };
  project.blueprints.push(legacy);
  const legacyMount = (id: string, publish: boolean): GameRuntimeComponent => ({ id, behavior: { id, version: 2, definition: true, graphId: legacy.id, event: 'show', inputs: { publish: { source: 'constant', value: publish } } } });
  project.gameRuntime.objects[0].components.push(legacyMount('legacy_linked', false), { id: 'linked_mixer', builtin: { type: 'audioSettings', version: 1, fields: { musicVolume: { source: 'parameter', parameterId: 'linked_music' } } } });
  project.gameRuntime.objects.push({ id: 'unlinked_host', name: '独立旧对象', components: [legacyMount('legacy_unlinked', true)] });

  const overlay = { id: 'ordinary_overlay', name: '普通覆盖界面', modal: false, components: [], opening: { presentation: 'overlay', input: 'controls' } } as const;
  project.ui.customPages.push({ ...overlay, components: [] }, { id: 'ordinary_modal', name: '普通模态窗口', modal: true, components: [], opening: { presentation: 'overlay', input: 'block' } });
  const underneath = insertUiObject(project, overlay.id, 'button', { x: .65, y: .31, width: .27, height: .14, text: '底层可点击' });
  const underButton = project.ui.customPages.find(item => item.id === overlay.id)!.components.find(component => component.objectId === underneath.id)!;
  delete underButton.action;
  const secondPage = insertUiObject(project, overlay.id, 'button', { x: .65, y: .48, width: .27, height: .14, text: '切换至模态窗口' });
  const openButton = project.ui.customPages.find(item => item.id === overlay.id)!.components.find(component => component.objectId === secondPage.id)!;
  delete openButton.action;
  insertUiObject(project, 'ordinary_modal', 'button', { x: .65, y: .48, width: .27, height: .14, text: '关闭模态窗口', action: 'return' });
  const ordinaryGraph = createUiEventGraph(project, overlay.id, overlay.name);
  const underClick = ensureUiClickEvent(project, ordinaryGraph, underButton.id, overlay.id), openClick = ensureUiClickEvent(project, ordinaryGraph, openButton.id, overlay.id);
  const touch = blueprintNodeDefaults('setVariable'); touch.properties = { variableId: 'overlay_taps', value: 1 };
  const open = blueprintNodeDefaults('showUiPage'); open.properties = { pageId: 'ordinary_modal', wait: false };
  ordinaryGraph.nodes.push(touch, open);
  synchronizeBlueprintSignatures(project);
  connectBlueprintPins(ordinaryGraph, underClick.id, 'exec', touch.id, 'exec_in');
  connectBlueprintPins(ordinaryGraph, openClick.id, 'exec', open.id, 'exec_in');

  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const firstScene = project.scenes[0], finish = project.nodes.find(node => node.kind === 'end')!;
  project.chapters.push({ id: 'persistent_chapter', name: '后续章节' });
  project.scenes.push({ ...firstScene, id: 'persistent_second_scene', chapterId: 'persistent_chapter', name: '后续小章节' });
  passage.lines = persistentStoryText.slice(0, 2).map((text, index) => ({ id: 'persistent_line_' + index, text, actions: [] }));
  passage.next = 'persistent_next_passage';
  project.nodes.push({ ...passage, id: passage.next, sceneId: 'persistent_second_scene', name: '跨章段落', lines: [{ id: 'persistent_line_2', text: persistentStoryText[2], actions: [] }], next: finish.id });
  return { project, page, visual, interaction, inactive, image, label, button, disabled, underButton, openButton, overlay, png: uiFixturePng() };
}
