import { blueprintCatalog, blueprintInputValue, blueprintScreens } from './blueprint';
import { gameDataEntry, gameListEntry } from './game-data';
import { uiHasSystemRepeat, uiRepeatRow } from './ui-repeat';
import { bindingNames, componentName, uiPageNames } from './ui-names';
import { playerPreferences, preferenceInfo, replacesStandardPreferences, replacesVoiceSlider, type PlayerPreference } from './preferences';
import { uiActionInfo } from './ui-action-authoring';
import { uiActionAvailable } from './ui-availability';
import { uiControlDefinition, uiControlPrimaryProperty } from './ui-control-properties';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiControllerPageInputs, uiControllerPageOutput } from './ui-controller-page-ports';
import { uiControlValueType, uiTextInput } from './ui-control-events';
import { uiEventInActiveInstance, uiGraphOnPage, uiPageComponents, uiPageGraphs } from './ui-logic';
import { builtinUiPageId, builtinUiPages, uiMainButtons, uiMenuButtons, uiPauseWidgetButtons, uiQuickButtons, type BuiltinUiPage } from './ui-page-catalog';
import { replacesMainButton } from './ui-native-main';
import { uiPageInterface, uiPageInterfaceKnown, uiPageNodeContractId, uiPageParameterDefault } from './ui-page-interface';
import { uiProperties, type UiProperty } from './ui-properties';
import { uiPropertyControlFor } from './ui-property-control';
import { collectReferences, componentShape } from './project-references';
import { projectGraphs } from './project-resources';
import { pageSystemRoles } from './ui-system-presenters';
import { declaredUiComponents, effectiveUiTheme, type Asset, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent, type UiPageInterface, type UiPageParameter, type UiPageSettings } from './model';

const services = {
  work: ['作品信息', '标题与版本来自作品设置。'],
  speaker: ['本句发言人', '来自当前这次对白；旁白没有发言人。'],
  dialogue: ['本句台词', '带本句的逐字显示与文字样式。'],
  stage: ['演出区域', '指定背景、角色和演出的显示范围；只有一份主舞台，不是图片变量。'],
  choices: ['本次剧情选项', '由剧本提供当前可选项的文字与选择操作，可以使用专用选项列表或按数据重复的普通控件。'],
  history: ['台词记录', '当前周目的发言人、台词；有配音的记录另有语音操作。'],
  slots: ['存档槽与当前用途', '存档和读档共用此页，当前用途由打开方决定。'],
  preferences: ['玩家设置', '来自作品启用的玩家选项。'],
  confirmation: ['确认提示', '由本次询问提供提示文字和确定、取消两条处理路线。'],
  gallery: ['图鉴条目与解锁状态', '图片与分组取自当前作品。'],
  music: ['音乐曲目', '曲目取自当前作品。'],
  voices: ['语音条目与收藏状态', '来自剧情配音和玩家的收藏。'],
  flow: ['剧情目录与进度', '条目来自当前作品的剧情图。'],
  chapters: ['章节目录与进度', '条目来自作品中的章节入口。'],
  volume: ['角色与配音音量', '来自角色列表和玩家设置。'],
  keyboard: ['输入提示', '由本次文字输入请求提供。'],
  chapterTitle: ['章节标题与演出信息', '含标题、副标题、标题图及旧版章节演出的效果与时长。'],
  minigame: ['小游戏标题、提示与状态', '仅由小游戏打开时提供。'],
} as const;
type Service = keyof typeof services;
const nativeHosts: Record<BuiltinUiPage, { data: Service[]; actions: string[] }> = {
  main: { data: ['work'], actions: [] },
  say: { data: ['speaker', 'dialogue', 'stage'], actions: ['推进当前对白'] },
  choice: { data: ['choices'], actions: ['选择一项，由剧情决定下一步'] },
  save: { data: ['slots'], actions: ['选择槽位保存或读取、翻页、删除可删除的存档'] },
  preferences: { data: ['preferences'], actions: ['调整启用的玩家设置'] },
  history: { data: ['history'], actions: ['重播或收藏有配音的记录'] },
  messageBox: { data: ['confirmation'], actions: ['确定或取消本次询问'] },
  gallery: { data: ['gallery'], actions: ['浏览可看的图片'] },
  musicRoom: { data: ['music'], actions: ['播放曲目、切歌及切换播放方式'] },
  voiceCollection: { data: ['voices'], actions: ['重播语音、更改收藏'] },
  flowchart: { data: ['flow'], actions: ['从允许进入的剧情位置开始'] },
  pause: { data: [], actions: ['继续游戏或进入已启用的菜单'] },
  chapterSelect: { data: ['chapters'], actions: ['从允许进入的章节开始'] },
  voiceSettings: { data: ['volume'], actions: ['调整角色音量'] },
  staff: { data: [], actions: [] },
  keyboard: { data: ['keyboard'], actions: ['提交本次输入的文字'] },
  gameOver: { data: [], actions: ['重新开始或返回标题'] },
  chapterTitle: { data: ['chapterTitle'], actions: ['按演出设置结束或跳过章节标题'] },
};
const widgetServices: Partial<Record<UiComponent['kind'], Service>> = {
  choiceList: 'choices', saveSlots: 'slots', historyList: 'history', galleryGrid: 'gallery', musicTrackList: 'music', voiceCollection: 'voices',
  flowchart: 'flow', chapterList: 'chapters', chapterTitle: 'chapterTitle',
};
const widgetActions: Partial<Record<UiComponent['kind'], string>> = {
  choiceList: '选择剧情选项', historyList: '重播或收藏记录中的语音', galleryGrid: '查看已解锁的图片', musicTrackList: '选择并播放曲目',
  voiceCollection: '播放语音、更改收藏', flowchart: '进入选定的剧情位置', chapterList: '进入选定的章节', keyboard: '输入字符或退格',
};

export interface UiPageCapability { id: string; name: string; detail: string; sources: string[] }
export type UiPageCapabilityContent = {
  components: readonly UiComponent[]; settings?: UiPageSettings; pageInterface?: UiPageInterface; logic?: { graphs: readonly BlueprintGraph[] };
};
function inventory() {
  const items = new Map<string, UiPageCapability>();
  return { items, add(id: string, name: string, detail: string, source: string) {
    const item = items.get(id) ?? { id, name, detail, sources: [] };
    if (!item.sources.includes(source)) item.sources.push(source);
    items.set(id, item);
  } };
}

function pageValueName(project: Project, address: string) {
  if (Object.hasOwn(blueprintScreens, address)) return blueprintScreens[address];
  const builtin = builtinUiPageId(address)?.slice(3) as BuiltinUiPage | undefined;
  return builtin && Object.hasOwn(builtinUiPages, builtin) ? uiPageNames[builtin] : project.ui.customPages.find(page => page.id === address)?.name;
}

function systemActions(project: Project, kind: BuiltinUiPage, content: UiPageCapabilityContent) {
  const custom = content.settings?.layout === 'custom', components = content.components;
  const names = (entries: typeof uiMainButtons) => entries.filter(([key]) => uiActionAvailable(project.ui, key)).map(([, name]) => name);
  if (kind === 'main') return custom ? [] : names(uiMainButtons.filter(([key]) => !components.some(component => replacesMainButton(component, key))));
  if (kind === 'say') return [...nativeHosts.say.actions, ...(content.settings?.showQuickMenu === false ? [] : ['底部快捷菜单：' + names(uiQuickButtons).join('、')])];
  if (kind === 'choice') return components.some(component => component.kind === 'choiceList' || component.repeat?.source === 'choices') ? [] : [...nativeHosts.choice.actions];
  if (kind === 'messageBox') return custom ? ['按返回键取消本次询问'] : [...nativeHosts.messageBox.actions];
  if (kind === 'gameOver') return custom || components.some(component => component.kind === 'gameOver') ? ['按返回键离开结束页'] : components.length ? [...nativeHosts.gameOver.actions] : [];
  if (!builtinUiPages[kind].menu) return [...nativeHosts[kind].actions];
  const navigation = ['按 Esc 或鼠标右键返回'];
  if (custom) return navigation;
  const menu = names(uiMenuButtons); if (menu.length) navigation.unshift('系统菜单：' + menu.join('、'));
  const replaced = components.some(component => ['galleryGrid', 'musicTrackList', 'voiceCollection', 'chapterList', 'historyList', 'flowchart', 'pauseMenu', 'staffRoll'].includes(component.kind))
    || kind === 'save' && (components.some(component => component.kind === 'saveSlots') || uiHasSystemRepeat(components, 'saveSlots', 'save') && uiHasSystemRepeat(components, 'saveSlots', 'load'))
    || kind === 'gallery' && uiHasSystemRepeat(components, 'galleryEntries')
    || kind === 'preferences' && replacesStandardPreferences(components, project)
    || kind === 'voiceSettings' && [...project.characters.map(character => character.id), undefined].every(id => components.some(component => replacesVoiceSlider(component, id, project)));
  return replaced ? navigation : [...nativeHosts[kind].actions, ...navigation];
}

function configuredNodes(graph: BlueprintGraph, roots: BlueprintNode[]) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node])), next = new Map<string, string[]>(), dependencies = new Map<string, string[]>();
  for (const link of graph.links) {
    const output = nodes.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId && pin.direction === 'output');
    if (!output) continue;
    const routes = output.dataType === 'exec' ? next : dependencies;
    const [from, to] = routes === next ? [link.fromNodeId, link.toNodeId] : [link.toNodeId, link.fromNodeId];
    const adjacent = routes.get(from) ?? []; adjacent.push(to); routes.set(from, adjacent);
  }
  const execution = new Set(roots.map(node => node.id));
  for (const id of execution) for (const child of next.get(id) ?? []) execution.add(child);
  const all = new Set(execution);
  for (const id of all) for (const child of dependencies.get(id) ?? []) {
    if (!all.has(child) && !nodes.get(child)?.pins.some(pin => pin.dataType === 'exec')) all.add(child);
  }
  return graph.nodes.filter(node => all.has(node.id));
}

function inspectPage(project: Project, pageId: string, content: UiPageCapabilityContent, relatedGraphs: readonly BlueprintGraph[], live: boolean, assets: readonly Pick<Asset, 'id' | 'name'>[]) {
  const authored = content.components, definition = uiPageInterfaceKnown(content.pageInterface) ? content.pageInterface : undefined;
  const projectionProject = live ? project : { ...project, ui: { ...project.ui, pageInterfaces: content.pageInterface ? { [pageId]: content.pageInterface } : {} } };
  const resolved = resolveUiControllerPage(projectionProject, authored, pageId);
  content = { ...content, components: resolved.components };
  const kind = pageId.startsWith('ui:') && Object.hasOwn(builtinUiPages, pageId.slice(3)) ? pageId.slice(3) as BuiltinUiPage : undefined;
  const minigame = !kind && project.minigames.some(game => game.uiPageId === pageId);
  const host = kind ? nativeHosts[kind] : { data: minigame ? ['minigame' as const] : [], actions: minigame ? ['把成功、失败或取消交还小游戏'] : [] };
  const hostData = host.data.map(id => ({ id, name: services[id][0], detail: services[id][1] }));
  const hostActions = kind ? systemActions(project, kind, content) : [...host.actions];
  const data = inventory(), actions = inventory(), notes = new Set<string>();
  if (!kind && live) {
    const roles = pageSystemRoles(project, pageId), known = new Set<Service>(hostData.map(item => item.id));
    for (const role of roles) for (const id of nativeHosts[role].data) {
      if (known.has(id)) continue;
      known.add(id);
      hostData.push({ id, name: services[id][0], detail: services[id][1] });
    }
    if (roles.some(role => ['say', 'choice', 'save', 'keyboard', 'messageBox', 'chapterTitle'].includes(role))) notes.add('对白、选项、存读档、输入和确认等数据由对应的系统请求提供；普通打开本页不会发起这些请求。');
  }
  const portAddress = (parameterId: string, direction: 'inputs' | 'outputs') => `${definition?.[direction].find(parameter => parameter.id === parameterId)?.name ?? parameterId}（页面 ${pageId}）`;
  for (const problem of resolved.problems) {
    const owner = authored.find(component => component.id === problem.ownerId);
    const route = problem.routeIndex === undefined ? undefined : owner?.controller?.routes[problem.routeIndex];
    const portPage = route?.kind === 'pageInput' || route?.kind === 'pageOutput' ? `（接口页面 ${route.pageId}）` : '';
    notes.add(`未生效的控制器联动 · ${owner ? componentName(owner) : problem.ownerId}${portPage}：${problem.message}`);
  }
  for (const owner of authored) for (const slot of owner.controller?.openSlots ?? []) {
    if (slot.kind !== 'pageInput' && slot.kind !== 'pageOutput') continue;
    const input = slot.kind === 'pageInput';
    const direction = input ? 'inputs' : 'outputs';
    const address = slot.pageId === pageId ? portAddress(slot.parameterId, direction) : `${slot.parameterId}（页面 ${slot.pageId}，不是当前页 ${pageId}）`;
    const missing = slot.pageId === pageId && !definition?.[direction].some(parameter => parameter.id === slot.parameterId) ? '接口字段不存在或不可用；请重新选择。' : '';
    notes.add(`未接目标 · 控制器“${componentName(owner)}”：${input ? `页面输入 ${address} → 尚未选择目标` : `尚未选择组件 → 页面结果 ${address}`}。${missing}`);
  }
  const vars = new Map(project.variables.map(variable => [variable.id, variable]));
  const controls = new Map(content.components.map(component => [component.id, component]));
  const called = new Set<string>(), graphs = new Map(relatedGraphs.map(graph => [graph.id, graph]));
  for (const graph of content.logic?.graphs ?? []) graphs.set(graph.id, graph);
  const addService = (id: Service, source: string) => data.add('host:' + id, services[id][0], services[id][1], source);
  const readVariable = (id: string, source: string) => {
    const variable = vars.get(id);
    if (variable?.source) {
      const entry = gameDataEntry(variable.source);
      data.add('game:' + entry.key, entry.name, entry.list ? `游戏数据 · ${gameListEntry(entry.list).name}的每一行` : '游戏数据 · 只读', source);
    } else data.add('variable:' + id, variable?.name ?? `未找到变量：${id}`, variable?.persistent ? '作品变量 · 保存在本机' : '作品变量', source);
  };
  const writeVariable = (id: string, source: string) => {
    const variable = vars.get(id);
    if (variable?.source) { notes.add(`「${gameDataEntry(variable.source).name}」是只读游戏数据，不能写入。`); return; }
    actions.add('variable:' + id, '写入' + (variable?.name ?? `未找到的变量：${id}`), '作品变量', source);
  };
  const action = (key: NonNullable<UiComponent['action']>, source: string) => {
    const info = uiActionInfo[key]; actions.add('action:' + key, info.name, info.description, uiActionAvailable(project.ui, key) ? source : source + '（目标页已停用）');
  };
  const preference = (key: PlayerPreference, characterId?: string) => ({ id: 'preference:' + key + (key === 'characterVolume' && characterId ? ':' + characterId : ''),
    name: key === 'characterVolume' ? (project.characters.find(character => character.id === characterId)?.name ?? (characterId ? '未找到角色' : '默认角色')) + ' · ' + preferenceInfo(project, key).name : preferenceInfo(project, key).name });
  const hook = (id?: string) => { if (id) called.add(id); };
  if (live) hook(kind ? project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId)?.blueprintId : project.ui.customPages.find(page => page.id === pageId)?.onShowBlueprintId);
  if (kind === 'say' && resolved.stageObjectId) addService('stage', `页面控制器 → ${componentName(controls.get(resolved.stageObjectId)!)}`);
  else if (kind === 'say' && content.settings?.stageViewport !== undefined) addService('stage', content.settings.stageViewport ? '本方案 · 自定范围' : '本方案 · 全屏');
  for (const component of content.components) {
    const source = componentName(component), clickSource = source + (component.disabled ? '（默认禁用）' : component.visibleWhen || component.enabledWhen ? '（有条件）' : '');
    hook(component.events?.onShow);
    if (component.kind === 'text' && component.binding && !component.propertyControls?.text) {
      if (component.binding === 'speaker' || component.binding === 'dialogue' || component.binding === 'confirmation') addService(component.binding, source);
      else data.add('binding:' + component.binding, bindingNames[component.binding], '文字绑定', source);
    }
    if (component.repeat) {
      const entry = gameListEntry(component.repeat.source); data.add('list:' + entry.key, entry.name, '按数据重复 · 每条记录一行', source);
    }
    if (component.recordAction === 'activate') {
      const list = uiRepeatRow(content.components, component)?.repeat?.source;
      const operation = list && gameListEntry(list).action;
      actions.add('list:activate', operation ? operation.name : '选择本行记录', '重复列表提供的操作', clickSource);
    }
    const control = uiControlDefinition(project, component), controlLink = control && uiPropertyControlFor(project, component, uiControlPrimaryProperty(control));
    for (const [property, binding] of Object.entries(uiControllerPageInputs(component) ?? {})) if (binding?.pageId === pageId) {
      const name = portAddress(binding.parameterId, 'inputs');
      data.add(`controller:pageInput:${pageId}:${binding.parameterId}`, `页面输入 ${name}`, '读取打开本次页面时传入的值，不读取作品变量。', `${name} → ${source} · ${uiProperties[property as UiProperty].name}`);
    }
    const output = uiControllerPageOutput(component);
    if (output?.pageId === pageId) {
      const name = portAddress(output.parameterId, 'outputs');
      actions.add(`controller:pageOutput:${pageId}:${output.parameterId}`, `页面结果 ${name}`, `玩家操作暂存到本次页面；正常完成时才返回。${component.readOnly ? '此组件默认只读。' : ''}`, `${source} → ${name}`);
    }
    for (const use of collectReferences(component, componentShape)) if (use.kind === 'variable' && use.role === 'use') {
      if (use.path[0] === 'controller' || use.path[0] === 'parameterId' && (!control || controlLink)) continue;
      const key = use.path[0] === 'propertyControls' ? String(use.path[1]) : '';
      const field = key && Object.hasOwn(uiProperties, key) ? uiProperties[key as UiProperty].name : ({ visibleWhen: '显示条件', enabledWhen: '启用条件', selectedWhen: '选中条件' } as Record<string, string>)[String(use.path[0])];
      const usage = source + (field ? ' · ' + field : '');
      readVariable(use.id, usage);
      if (use.writes && !(component.readOnly && (use.path[0] === 'parameterId' || control && key === uiControlPrimaryProperty(control)))) writeVariable(use.id, usage);
    }
    if (control?.preference && !controlLink) {
      const { id, name } = preference(control.preference, control.characterId); data.add(id, name, '玩家设置', source);
      if (!component.readOnly) actions.add(id, '调整' + name, '玩家设置', clickSource);
    }
    const service = widgetServices[component.kind], operation = widgetActions[component.kind];
    if (service) addService(service, source);
    if (operation) actions.add('widget:' + component.kind, operation, '控件内置操作', clickSource);
    if (component.kind === 'saveSlots') {
      actions.add('slots:' + (component.saveMode ?? 'both'), component.saveMode === 'save' ? '选择槽位保存' : component.saveMode === 'load' ? '选择槽位读取' : '按打开用途保存或读取槽位', '存读档控件', clickSource);
      if (component.list?.showDelete !== false) actions.add('slots:delete', '删除可删除的存档', '存读档控件', clickSource);
    }
    if (component.kind === 'pauseMenu') for (const [key] of uiPauseWidgetButtons) { if (uiActionAvailable(project.ui, key)) action(key, clickSource); }
    if (component.kind === 'gameOver') { action('start', clickSource); action('mainMenu', clickSource); }
    if (component.kind !== 'button') continue;
    if (component.action === 'return' && kind === 'voiceSettings' && uiActionAvailable(project.ui, 'preferences')) {
      actions.add('action:return', '返回设置', '角色音量页的返回按钮打开设置页。', clickSource);
    } else if (component.action === 'return' && !kind) {
      actions.add('action:return', '请求关闭当前页面', '若打开方正在等待，本页完成关闭后才继续。', clickSource);
    } else if (component.action === 'setPlayerPreference' && component.preference) {
      const { id, name } = preference(component.preference, component.preferenceCharacterId);
      actions.add(id, '调整' + name, '玩家设置', clickSource);
    } else if (component.action !== 'blueprint' && component.action) action(component.action, clickSource);
    if (component.action && !uiActionAvailable(project.ui, component.action)) continue;
    hook(component.events?.beforeClick);
    if (component.clickMode !== 'replace') hook(component.events?.onClick);
    if (component.action === 'blueprint') {
      hook(component.blueprintId);
      actions.add('call:' + (component.blueprintId ?? ''), '执行蓝图：' + (graphs.get(component.blueprintId ?? '')?.name ?? '未找到蓝图'), '按钮主操作', clickSource);
    }
  }

  const pageGraphs = new Map((content.logic?.graphs ?? []).map(graph => [graph.id, graph]));
  for (const id of called) { const graph = graphs.get(id); if (graph) pageGraphs.set(id, graph); }
  for (const graph of pageGraphs.values()) {
    const inScope = live ? uiGraphOnPage(project, graph, pageId) : !graph.uiPageId || graph.uiPageId === pageId;
    const entry = graph.nodes.find(node => node.type === 'event');
    const roots = graph.nodes.filter(node => {
      if (node.type === 'event') return (called.has(graph.id) || inScope && graph.uiPageId === pageId) && node === entry;
      if (!inScope || live && !uiEventInActiveInstance(project, node)) return false;
      if (node.type === 'eventPage') return (node.properties.pageId || graph.uiPageId) === pageId;
      if (node.type === 'eventTimer' || node.type === 'eventKey') return node.properties.pageId === pageId;
      const control = controls.get(String(node.properties.componentId));
      if (!control) return false;
      if (node.type === 'eventClick') return control.kind === 'button' && control.clickMode !== 'replace' && (!control.action || uiActionAvailable(project.ui, control.action));
      if (node.type === 'eventButton') return control.kind === 'button';
      if (node.type === 'eventValueChanged') return !!uiControlValueType(project, control);
      if (node.type === 'eventTextCommitted') return uiTextInput(project, control);
      return node.type === 'eventImage' && control.kind === 'image' || node.type === 'eventVideo' && control.kind === 'video' || node.type === 'eventSpine' && control.kind === 'spine';
    });
    if (!roots.length) continue;
    for (const node of configuredNodes(graph, roots)) {
      const source = '蓝图 · ' + graph.name, type = node.type, variable = String(node.properties.variableId ?? '');
      if (type === 'getVariable' || type === 'setVariable' || type === 'branch') {
        if (variable && !['call', 'page'].includes(String(node.properties.scope)) && !(type === 'branch' && graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'condition'))) {
          if (type === 'setVariable') writeVariable(variable, source); else readVariable(variable, source);
        }
      } else if (type === 'getPageInput' || type === 'getPageOutput' || type === 'setPageOutput') {
        const contractId = uiPageNodeContractId(graph, node) || pageId;
        const definition = contractId === pageId ? content.pageInterface : live ? uiPageInterface(project, contractId) : undefined;
        const id = String(node.properties.parameterId ?? ''), input = type === 'getPageInput';
        const parameter = uiPageInterfaceKnown(definition) && definition?.[input ? 'inputs' : 'outputs'].find(item => item.id === id);
        const name = parameter ? parameter.name : node.pins.find(pin => pin.id === 'value')?.name ?? '未指定';
        (type === 'setPageOutput' ? actions : data).add(`${type}:${contractId}:${id}`, (type === 'setPageOutput' ? '暂存结果：' : '') + name, input ? '打开时传入的参数' : type === 'setPageOutput' ? '只写入页面实例；正常完成时才返回给等待者。' : '页面实例的结果', source);
      } else if (type === 'showUiPage' || type === 'uiAction' || type === 'closeUiPage') {
        const pin = type === 'uiAction' ? 'screen' : 'pageId', dynamic = graph.links.some(link => link.toNodeId === node.id && link.toPinId === pin);
        const raw = String(blueprintInputValue(node, pin) || (type === 'closeUiPage' ? pageId : '')), target = builtinUiPageId(raw) ?? raw;
        const saveMode = !dynamic && type === 'showUiPage' && target === 'ui:save' ? graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'saveMode') ? '?' : blueprintInputValue(node, 'saveMode') === 'save' ? 'save' : 'load' : undefined;
        const name = dynamic ? '运行时决定' : saveMode ? saveMode === '?' ? '存读档（用途运行时决定）' : blueprintScreens[saveMode] : pageValueName(project, raw) ?? (raw || '未指定');
        actions.add(`${type}:${dynamic ? '?' : raw}${saveMode ? ':' + saveMode : ''}`, (type === 'closeUiPage' ? '请求关闭：' : '打开页面：') + name, '页面蓝图操作', source);
        if (dynamic) notes.add('已接线的目标不采用默认值，具体页面在运行时决定。');
      } else if (['callFunction', 'callMacro', 'startTask', 'debounce'].includes(type)) {
        const id = String(node.properties.graphId ?? ''); actions.add('call:' + id, '调用蓝图：' + (graphs.get(id)?.name ?? '未找到蓝图'), blueprintCatalog[type].name, source);
        notes.add('这里检查直接绑定的蓝图；遇到调用节点时，不展开被调用蓝图内部的读写与操作。');
      } else if (type === 'getPlayerPreference' || type === 'setPlayerPreference') {
        const key = String(node.properties.preference), details = Object.hasOwn(playerPreferences, key) ? preference(key as PlayerPreference, String(blueprintInputValue(node, 'characterId') ?? '')) : { id: 'preference:?', name: '未指定玩家设置' };
        (type === 'getPlayerPreference' ? data : actions).add(details.id, (type === 'getPlayerPreference' ? '' : '调整') + details.name, '玩家设置', source);
      } else if (!type.startsWith('event') && (['界面与动画', '常用演出'].includes(blueprintCatalog[type].category) || type === 'finishMinigame') && node.pins.some(pin => pin.direction === 'input' && pin.dataType === 'exec')) {
        actions.add('node:' + type, blueprintCatalog[type].name, '页面蓝图操作', source);
      }
    }
  }
  const parameters = (items: readonly UiPageParameter[] = []) => items.map(parameter => {
    const value = uiPageParameterDefault(parameter);
    let defaultText = typeof value === 'boolean' ? value ? '开' : '关' : String(value);
    if (parameter.required && parameter.defaultValue === undefined) defaultText = '无默认值';
    else if (parameter.dataType === 'string') defaultText = value === '' ? '空文字' : `“${value}”`;
    else if (typeof value === 'string') {
      const resource = parameter.dataType === 'asset' ? assets.find(item => item.id === value) : parameter.dataType === 'character' ? project.characters.find(item => item.id === value)
        : parameter.dataType === 'scene' ? project.scenes.find(item => item.id === value) : undefined;
      const component = parameter.dataType === 'component' && value && (controls.get(value) ?? (live ? declaredUiComponents(project).find(item => item.id === value) : undefined));
      const page = parameter.dataType === 'ui' && pageValueName(project, value);
      defaultText = value === '' ? '未指定' : resource?.name || (component ? componentName(component) : '') || page || `未找到：${value}`;
    }
    return { ...parameter, defaultText };
  });
  return { hostData, hostActions, data: [...data.items.values()], actions: [...actions.items.values()], notes: [...notes],
    interfaceKnown: uiPageInterfaceKnown(content.pageInterface), inputs: parameters(definition?.inputs), outputs: parameters(definition?.outputs) };
}

export type UiPageCapabilities = ReturnType<typeof inspectPage>;

export function describeUiPageCapabilities(project: Project, pageId: string, content: UiPageCapabilityContent, relatedGraphs: readonly BlueprintGraph[] = projectGraphs(project), assets: readonly Pick<Asset, 'id' | 'name'>[] = project.assets): UiPageCapabilities {
  return inspectPage(project, pageId, content, relatedGraphs, false, assets);
}

export function uiPageCapabilities(project: Project, pageId: string, schemeId = project.ui.activeInstanceId): UiPageCapabilities {
  const scheme = schemeId === 'base' ? undefined : schemeId;
  const scoped = scheme === project.ui.activeInstanceId ? project : { ...project, ui: { ...project.ui, activeInstanceId: scheme } };
  const graphs = projectGraphs(scoped);
  return inspectPage(scoped, pageId, { components: uiPageComponents(scoped, pageId), logic: { graphs: uiPageGraphs(scoped, pageId, graphs) },
    settings: pageId.startsWith('ui:') ? effectiveUiTheme(scoped.ui).pages?.[pageId.slice(3) as BuiltinUiPage] : undefined, pageInterface: uiPageInterface(scoped, pageId) }, graphs, true, scoped.assets);
}
