import { compileDataTables } from './godot-data-tables';
import type { PreviewOptions } from '../core/bridge';
import { flowTransitionDuration, flowTransitionSchema, performanceFlowTransition, sceneFlowTransition, storyTransition, type FlowTransition } from '../core/flow-transitions';
import { gameFlowPhaseNames } from '../core/game-flow-schema';
import { flowNodeName, flowStepNodeId } from '../core/game-flow-graph';
import { effectiveCharacter, effectiveScene, effectiveUiTheme, targets, variableValueType,
  type Asset, type Condition, type Diagnostic, type PerformancePlayback, type Project, type StageAction, type StoryLine, type StoryNode } from '../core/model';
import { linePerformanceOwnerProblems } from '../core/line-performance';
import { lineStoryCueProblem } from '../core/line-story-cue';
import { previewInteractionProblem } from '../core/preview-origin';
import { expandStageActions } from '../core/stage-action-expansion';
import { entersStoryScene, sceneEntryActions } from '../core/story-scene';
import { resolveSceneObjects, type ResolvedSceneEntity } from '../core/scene-world';
import { explorationProblems } from '../core/scene-exploration';
import { sceneEventChecker, sceneTriggerEvents, type SceneTriggerEvent } from '../core/scene-trigger-blueprints';
import { sceneMovementSchema, type SceneMovement } from '../core/scene-movement';
import { blueprintOutputProblem } from '../core/blueprint-results';
import { blueprintInputBindingProblem, hasBoundBlueprintInputs } from '../core/blueprint-input-bindings';
import { objectEventBlueprintCandidate, storyBlueprintLiteralProblem } from '../core/story-event-blueprint';
import { projectGraphs } from '../core/project-resources';
import { projectStageObjects } from '../core/stage-object-projection';
import { stageObjectId, stageObjectTargetKey } from '../core/stage-object-schema';
import { interactionObjectTargetSchema } from '../core/story-object-schema';
import { sceneInteractionTargetProblem } from '../core/interaction-objects';
import { performancePlayback, standaloneChapter } from '../core/standalone-performance';
import { storyCallMembers, storyCallScopeProblem } from '../core/story-call-scope';
import { retiredScriptDiagnostics } from '../core/validate';
import { godotBlueprintLibrary } from './godot-blueprints';
import { prepareGodotDialogue } from './godot-dialogue';
import { prepareGodotDialoguePage } from './godot-dialogue-page';
import { prepareGodotChoice } from './godot-choice';
import { godotLineTimeline } from './godot-line-performance';
import { prepareGodotSettings } from './godot-settings';
import { prepareGodotPreferencesPage } from './godot-preferences-page';
import { uiMenuShortcut } from '../core/ui-availability';
import { panelRequested, prepareGodotSystemPanels, type PanelSource } from './godot-system-panels';
import { prepareGodotChapterSelect } from './godot-chapter-select';
import { prepareGodotPausePage } from './godot-pause-page';
import { prepareGodotWindowSettings } from './godot-window-settings';
import { finalizeGodotHud, prepareGodotHud } from './godot-hud';
import { prepareGodotStageAction } from './godot-stage-action';
import { godotStartupRoutes, prepareGodotStartup } from './godot-startup';
import { stageTextLibrary } from './godot-text-motion';
import { resolveGallerySource, resolveFlowchartSource } from '../core/ui-menu-content';
import { prepareGodotTitle } from './godot-title';
import { godotUiEvents } from './godot-ui-events';
import { godotDefaultPageEvents, type GodotUiLayer } from './godot-ui-page';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { uiPlaybackSystemPages } from '../core/ui-player-capabilities';
import { godotConfirmations } from './godot-ui-confirmation';
import { prepareGodotRecordPages } from './godot-record-page';
import { godotFlowReplayStarts, prepareGodotFlowchart } from './godot-flowchart';
import { prepareGodotCalledPage, prepareGodotGamePage } from './godot-game-page';
import { godotStoryPages } from './godot-story-page';
import { GodotMediaError, godotMediaFormats as formats, type GodotMediaRequest } from './godot-visuals';

type Location = Pick<Diagnostic, 'nodeId' | 'lineId' | 'gameFlow' | 'ui'>;
export type GodotMedia = { asset: Asset; extension: string; location: Location; galleryOnly?: boolean };

function saveChapterNames(project: Project, scenes: ReadonlyMap<string, unknown>) {
  const chapters = new Map(project.chapters.map(chapter => [chapter.id, chapter.name]));
  return Object.fromEntries(project.scenes.filter(scene => scenes.has(scene.id)).map(scene => [scene.id, chapters.get(scene.chapterId) ?? scene.name]));
}

type RuntimeSceneEntity = Omit<ResolvedSceneEntity, 'worldRotation' | 'worldScale'> & { worldRotation?: number; worldScale?: number };

function runtimeSceneObjects(objects: ResolvedSceneEntity[]): RuntimeSceneEntity[] {
  if (objects.some(object => object.rotation !== undefined || object.scale !== undefined)) return objects;
  return objects.map(({ worldRotation, worldScale, ...legacy }) => legacy);
}

export function compileGodotStory(project: Project, options: PreviewOptions, sessionId: string) {
  const entryId = options.entryId ?? project.entryId;
  const reachable = new Set([entryId]);
  const dialogueOwners = new Map<string, Location>();
  const direct = options.entryId || options.lineId || options.interactionId;
  const flowStart = direct ? undefined : options.flowStart;
  const routes = godotStartupRoutes(project, flowStart);
  const retired = retiredScriptDiagnostics(project).filter(({ gameFlow }) =>
    !gameFlow || routes?.[gameFlow.phase]?.steps.some(step => step.id === gameFlow.stepId));
  const diagnostics = retired.filter(issue => issue.severity === 'error').slice(0, 100), media = new Map<string, GodotMedia>();
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const assets = new Map(project.assets.map(asset => [asset.id, asset]));
  let objectIds: Set<string> | undefined;
  const parameters = new Map(project.variables.map(variable => [variable.id, variable]));
  const variables = Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial]));
  const transitions = new Map<string, Record<string, FlowTransition>>();
  const theme = effectiveUiTheme(project.ui);
  const { background, accent, textColor, fontSize, dialogueHeight, dialogueOpacity, fontAssetId } = theme;
  let location: Location = {};
  const startupProblem = (message: string, assetId?: string): undefined => {
    if (diagnostics.length >= 100) return;
    const flow = location.gameFlow;
    const prefix = flow ? gameFlowPhaseNames[flow.phase] + (flow.stepId ? '「' + flowNodeName(project, flowStepNodeId(flow.stepId)) + '」' : '入口') + '：' : '';
    diagnostics.push({ ...location, ...(assetId ? { assetId } : {}), severity: 'error', code: 'preview.godot.startup', message: prefix + message,
      help: '请检查标题页和启动流程，也可以从具体剧情节点开始试玩。' });
  };
  const problem = (message: string, assetId?: string): undefined => {
    if (location.gameFlow) return startupProblem(message, assetId);
    if (diagnostics.length >= 100) return;
    diagnostics.push({ ...location, ...(assetId ? { assetId } : {}), severity: 'error', code: 'preview.godot.story', message,
      help: '请检查对应的剧情、蓝图或素材，修正后再用 Godot 试玩。' });
  };
  const requireMedia: GodotMediaRequest = (id, kind, ui) => {
    const asset = assets.get(id);
    const label = `${kind === 'video' ? '视频' : ''}素材「${asset?.name || id}」`;
    const invalid = (message: string) => {
      if (ui) {
        if (diagnostics.length < 100) diagnostics.push({ ui, assetId: id, severity: 'error', code: 'preview.godot.media', message,
          help: '请检查这个控件的视频和封面素材。' });
        return;
      }
      if (kind === 'video') throw new GodotMediaError(message, id);
      problem(message, id);
    };
    if (asset?.kind !== kind) return invalid(`${label}不存在或类型不符。`);
    const extension = asset.path.match(/[.]([a-z0-9]+)$/i)?.[1].toLowerCase() ?? '';
    if (!formats[kind].includes(extension)) return invalid(`Godot 暂不支持${label}的格式，请使用 ${formats[kind].join('、')}。`);
    if (!media.has(id)) media.set(id, { asset, extension, location: ui ? { ui } : location });
  };
  for (const [id, value] of Object.entries(options.variables ?? {})) {
    const parameter = parameters.get(id);
    if (!parameter || variableValueType(parameter) !== typeof value || parameter.source) problem(`试玩初始参数「${parameter?.name ?? id}」不可写或类型不匹配。`);
    else variables[id] = value;
  }
  const validateCondition = (condition?: Condition): void => {
    if (!condition) return;
    if (condition.kind === 'compare') {
      const variable = parameters.get(condition.variableId);
      if (!variable || variable.source || typeof condition.value !== variableValueType(variable)) problem('判断条件引用了缺失、只读或类型不匹配的参数。');
    } else if (condition.kind === 'not') validateCondition(condition.condition);
    else condition.conditions.forEach(validateCondition);
  };
  if (fontAssetId) requireMedia(fontAssetId, 'font');
  const { bindPreferences, ...settings } = prepareGodotSettings(project, variables, problem);
  const warnings: Diagnostic[] = [];
  const dataTables = compileDataTables(project, diagnostics, requireMedia);
  const confirmations = godotConfirmations(project, variables, requireMedia);
  const mediaPages = uiPlaybackSystemPages(project);
  const uiEvents = { ...godotUiEvents(project, confirmations.confirm, mediaPages),
    confirm: confirmations.confirm, stageConfirmations: confirmations.stageConfirmations };
  const pageSpines = new Map<string, { index: number; assetId: string; spine?: GodotUiLayer['spine']; frame: { width: number; height: number } }>();
  type GamePage = ReturnType<typeof prepareGodotGamePage>['page'];
  function collectSpines(layers: GodotUiLayer[], controls?: GamePage['spineControls'], options: { keepStaticTitle?: boolean; pageId?: string } = {}) {
    for (const layer of layers) {
      if (layer.kind !== 'spine' || !layer.assetId) continue;
      const { width, height } = layer.frame;
      const assetId = layer.assetId;
      const controlled = controls && Object.values(controls).some(item => item.componentId === layer.id);
      if (options.keepStaticTitle && !controlled && !layer.spineEvents) continue;
      const asset = assets.get(assetId);
      if (options.pageId && (asset?.kind !== 'spine' || !asset.spine)) {
        const page = uiPage(project, options.pageId);
        if (page && warnings.length < 100) warnings.push({ severity: 'warning', code: 'preview.godot.page.spine', assetId,
          message: '页面「' + page.name + '」的骨骼素材「' + (asset?.name || assetId) + '」不存在或类型不符，无法播放。',
          ui: { page: page.kind, componentId: layer.id, ...(!page.template ? { customPageId: page.id } : {}) } });
        continue;
      }
      const settings = controlled ? { ...layer.spine, autoplay: true, speed: 1 } : layer.spine;
      function register(spine: GodotUiLayer['spine']) {
        const source = { assetId, spine, frame: { width, height } };
        const key = JSON.stringify(source);
        const entry = pageSpines.get(key) ?? { ...source, index: pageSpines.size };
        pageSpines.set(key, entry);
        return entry.index;
      }
      layer.spineIndex = register(settings);
      const names = controls?.['playSpine:' + layer.id]?.animations;
      if (names) layer.spineVariants = names.map(name => ({ name, index: register({ ...settings, animation: name }) }));
    }
  }
  function includePage(page: GamePage) {
    collectSpines(page.layers, page.spineControls);
    for (const playback of page.playbacks ?? []) {
      reachable.add(playback.target);
      if (playback.dialoguePageId && !dialogueOwners.has(playback.dialoguePageId)) {
        dialogueOwners.set(playback.dialoguePageId, location);
        mediaPages.add(playback.dialoguePageId);
      }
    }
  }
  const pages = godotStoryPages(project, requireMedia, warnings, variables, uiEvents, includePage);
  const stageText = stageTextLibrary();
  const sources = { requireMedia, stageText };
  const library = godotBlueprintLibrary(project, problem, sources, bindPreferences, pages);
  let chartSource: ReturnType<typeof resolveFlowchartSource> | undefined;
  const flowchartSource = () => chartSource ??= resolveFlowchartSource(project);
  const hasFlowchart = () => !!flowchartSource().graph;
  let flowchart: ReturnType<typeof prepareGodotFlowchart>;
  function includeFlowchart() {
    if (flowchart) return;
    const source = flowchartSource();
    flowchart = prepareGodotFlowchart(project, {
      requireMedia, warnings, values: variables, restartPrompt: confirmations.restartPrompt, events: uiEvents,
    }, source);
    if (!flowchart) return source.problem ?? '剧情流程图没有可显示的内容，请检查剧情节点。';
    if ('page' in flowchart) {
      const { page } = flowchart;
      const layers = page.layers.filter((layer): layer is GodotUiLayer => !('graph' in layer));
      collectSpines(layers, page.spineControls, { pageId: page.pageId });
    }
    for (const start of godotFlowReplayStarts(flowchart)) reachable.add(start);
  }
  let gallery: ReturnType<typeof resolveGallerySource> | undefined;
  const startup = routes && prepareGodotStartup(project, routes, {
    requireMedia, problem: startupProblem,
    menuProblem(menu) {
      if (menu === 'flowchart') return includeFlowchart();
      if (menu === 'gallery') {
        gallery ??= resolveGallerySource(project);
        return gallery.problem;
      }
    },
    preparePage(step, inputs, opening) {
      const previous = diagnostics.length;
      const call = { pageId: step.pageId, inputs, outputs: [], startup: step };
      const { page } = prepareGodotCalledPage(project, flowStepNodeId(step.id), call, requireMedia, warnings, variables, uiEvents, opening);
      if (diagnostics.length !== previous) return;
      includePage(page);
      return { ...page, opening };
    },
    include(graphId, inputs, inputBindings) {
      const previous = diagnostics.length;
      library.include(graphId, inputs, undefined, false, inputBindings);
      return diagnostics.length === previous && library.programs.has(graphId);
    },
    locate(gameFlow) { location = { gameFlow }; },
  });
  location = {};
  function actionData(action: StageAction, speakerId?: string, cue?: { name: string; at: number }, allowPages = false) {
    switch (action.kind) {
      case 'show': case 'hide': case 'animate': case 'playActorMotion': case 'camera': case 'shake':
      case 'visual': case 'hideVisual': case 'background': case 'chapter': case 'unlock': case 'pause':
      case 'hideInterface': case 'showInterface':
      case 'music': case 'sound': case 'stopMusic': case 'musicVolume': case 'audioClip':
        try {
          const step = prepareGodotStageAction(project, action, sources, speakerId);
          return step.kind === 'skip' ? undefined : step;
        } catch (error) {
          if (error instanceof GodotMediaError) {
            const prefix = cue ? `本句演出「${cue.name}」在 ${cue.at} 秒处：` : '';
            return problem(prefix + error.message, error.assetId);
          }
          return problem(error instanceof Error ? error.message : String(error), action.kind === 'unlock' ? action.assetId : undefined);
        }
      case 'startDialogue':
        if (!location.lineId) return problem('开始台词演出只能放在剧情对白中。');
        return action;
      case 'lineText': case 'lineVoice':
        if (!cue) return problem('台词或配音触发点只能放在本句演出中。');
        return action;
      case 'storyCue': {
        if (!cue) return problem('剧情指令只能放在本句演出中。');
        const issue = lineStoryCueProblem(project, action);
        if (issue) return problem(issue);
        if (action.command.operation === 'route') reachable.add(action.command.targetId);
        return action;
      }
      case 'blueprint': {
        const outputs = action.outputs && Object.keys(action.outputs).length ? action.outputs : undefined;
        const inputBindings = hasBoundBlueprintInputs(action) ? action.inputBindings : undefined;
        if (inputBindings || outputs) {
          if (!location.lineId || cue) return problem(inputBindings ? '请在本句主指令中绑定蓝图输入。' : '请在本句主指令中接收蓝图结果。');
          const graph = projectGraphs(project).find(item => item.id === action.blueprintId);
          if (!graph) return problem('调用的蓝图已不存在。');
          const issue = blueprintInputBindingProblem(project, graph, action.inputs, inputBindings) ?? blueprintOutputProblem(project, graph, outputs);
          if (issue) return problem(issue);
        }
        const previous = diagnostics.length;
        library.include(action.blueprintId, action.inputs, speakerId, allowPages, inputBindings);
        if (cue && previous === diagnostics.length) {
          const graph = projectGraphs(project).find(item => item.id === action.blueprintId);
          if (graph) {
            const issue = objectEventBlueprintCandidate(graph) ? storyBlueprintLiteralProblem(project, graph, action.inputs) : '请选择可独立执行的剧情蓝图。';
            if (issue) problem(issue);
          }
        }
        if (cue) for (const issue of diagnostics.slice(previous)) {
          issue.message = `本句演出「${cue.name}」在 ${cue.at} 秒处调用蓝图：${issue.message}`;
        }
        return { kind: action.kind, blueprintId: action.blueprintId, inputs: action.inputs, speakerId, actorTransitions: action.actorTransitions,
          ...(inputBindings && { inputBindings: { ...inputBindings } }), ...(outputs && { outputs: { ...outputs } }) };
      }
      default: return problem('Godot 暂不支持这条演出指令。');
    }
  }
  function actions(items: StageAction[], speakerId?: string) {
    const { nodeId, lineId } = location;
    const events = nodeId && lineId ? new Map<StageAction, number>() : undefined;
    const expanded = expandStageActions(project, items, 'Godot', events && ((call, index) => events.set(call, index)));
    for (const message of expanded.problems) problem(message);
    for (const message of linePerformanceOwnerProblems(expanded.actions)) problem(message);
    const timeline = godotLineTimeline(project, problem);
    let allowPages = !!lineId;
    return expanded.actions.map(action => {
      if (action.kind === 'linePerformance' || action.kind === 'startDialogue') allowPages = false;
      if (action.kind === 'linePerformance') {
        if (!lineId) return problem('本句演出需要放在对白或无对白演出中。');
        return timeline.prepare(action, (nested, at) => actionData(nested, speakerId, { name: action.name, at }));
      }
      const data = actionData(action, speakerId, undefined, allowPages);
      const actionIndex = events?.get(action);
      return data?.kind === 'blueprint' && actionIndex !== undefined && nodeId && lineId
        ? { ...data, objectEvent: { nodeId, lineId, actionIndex } } : data;
    }).filter(item => !!item);
  }
  const scenes = new Map<string, ReturnType<typeof actions>>();
  const sourceSpeed = Number(settings.preferences.textSpeed);
  const adjustableSpeed = settings.menuPreferences.some(row => row.key === 'textSpeed' && !row.fixed);
  const boundSpeed = settings.settingBindings.some(binding => binding.key === 'textSpeed');
  const pendingLines: Array<() => void> = [];
  function endTransition(playback?: PerformancePlayback) {
    if (!playback?.transition) return;
    const parsed = flowTransitionSchema.safeParse(performanceFlowTransition(playback.transition));
    if (!parsed.success) return problem('演出结束过渡设置无效，请检查颜色和各阶段时长。');
    if (flowTransitionDuration(parsed.data) > 0) return parsed.data;
  }
  function lineData(line: StoryLine, owner: StoryNode, lineActions: ReturnType<typeof actions>) {
    location = { nodeId: owner.id, lineId: line.id };
    const speaker = line.speakerId ? effectiveCharacter(project, line.speakerId) : undefined;
    if (line.speakerId && !speaker) problem('台词角色已不存在。');
    if (line.voiceId) requireMedia(line.voiceId, 'audio');
    const dynamicSpeed = boundSpeed || menuSpeed || settings.sessionPreferences.textSpeed?.writable;
    const dialogue = prepareGodotDialogue(project, line, sourceSpeed, theme, requireMedia, problem, dynamicSpeed, dialoguePage?.body, dialogues.size > 0);
    const playback = line.silent ? performancePlayback(project, line) : undefined;
    return { id: line.id, text: line.text, silent: line.silent, voiceId: line.voiceId, speakerId: line.speakerId, speaker: speaker?.name ?? '', color: speaker?.color ?? accent,
      ...dialogue, actions: lineActions,
      clickSkip: playback?.clickSkip, finish: playback?.onComplete === 'title', endTransition: endTransition(playback) };
  }
  const sceneObjects = new Map<string, RuntimeSceneEntity[]>();
  let checkSceneEvent: ReturnType<typeof sceneEventChecker> | undefined;
  const sceneInput = new Map<string, SceneMovement>();
  const sceneLifecycle = project.scenes.some(scene => scene.objects?.length) || settings.componentHost?.instances.some(instance => instance.target !== undefined) === true;
  function nodeData(node: StoryNode) {
    location = { nodeId: node.id };
    if (entersStoryScene(node, sceneLifecycle) && !scenes.has(node.sceneId)) {
      const scene = effectiveScene(project, node.sceneId);
      if (!scene) problem('剧情所属场景已不存在。');
      if (scene?.objects?.length) {
        try {
          const objects = resolveSceneObjects(project, scene);
          if (scene.movement && objects.some(object => object.speed > 0)) {
            const input = sceneMovementSchema.safeParse(scene.movement);
            if (!input.success) throw new Error('移动按键或设备设置无效，请检查移动控制。');
            sceneInput.set(scene.id, input.data);
          }
          for (const object of objects) {
            if (object.assetId) requireMedia(object.assetId, 'image');
            for (const key of Object.keys(sceneTriggerEvents) as SceneTriggerEvent[]) {
              const graphId = object[key];
              if (!graphId) continue;
              const prefix = '场景「' + scene.name + '」的「' + object.name + '」' + sceneTriggerEvents[key] + '事件：';
              const issue = (checkSceneEvent ??= sceneEventChecker(project))(graphId);
              if (issue) { problem(prefix + issue); continue; }
              const start = diagnostics.length;
              library.include(graphId);
              for (const diagnostic of diagnostics.slice(start)) diagnostic.message = prefix + diagnostic.message;
            }
          }
          sceneObjects.set(scene.id, runtimeSceneObjects(objects));
        } catch (cause) {
          problem(`场景「${scene.name}」布置无效：${cause instanceof Error ? cause.message : '请检查对象和预制体。'}`);
        }
      }
      scenes.set(node.sceneId, actions(sceneEntryActions(scene)));
    }
    const { kind, sceneId } = node;
    switch (node.kind) {
      case 'start': return { kind, next: node.next };
      case 'exploration': {
        for (const message of explorationProblems(project, node)) problem(message);
        return { kind, sceneId, name: node.name, exits: node.exits };
      }
      case 'passage': {
        const lines: ReturnType<typeof lineData>[] = [];
        for (const line of node.lines) {
          location = { nodeId: node.id, lineId: line.id };
          const lineActions = actions(line.actions, line.speakerId);
          pendingLines.push(() => lines.push(lineData(line, node, lineActions)));
        }
        return { kind, sceneId, lines, next: node.next };
      }
      case 'chapterTitle': return { kind, sceneId, chapter: actionData(standaloneChapter(node)!), clickSkip: node.playback?.clickSkip,
        endTransition: endTransition(node.playback), next: node.playback?.onComplete === 'title' ? undefined : node.next };
      case 'choice':
        for (const choice of node.choices) validateCondition(choice.condition);
        return { kind, prompt: node.prompt, choices: node.choices };
      case 'interaction': {
        const ports = new Set(['cancel', 'timeout']);
        if (!Number.isFinite(node.timeoutSeconds) || node.timeoutSeconds < 0) problem('点击互动的超时秒数必须是非负有限数值。');
        if (node.timeoutSeconds > 0 && !node.timeout) problem('请连接点击互动的超时出口，或把超时秒数改为 0。');
        const hotspots = node.hotspots.map(hotspot => {
          if (ports.has(hotspot.id)) problem(`互动区域「${hotspot.name}」的出口标识重复。`);
          ports.add(hotspot.id);
          if (!hotspot.name.trim()) problem('互动区域名称不能为空。');
          if (!hotspot.target || !nodes.has(hotspot.target)) problem(`请为互动区域「${hotspot.name}」选择有效的后续剧情。`);
          if (hotspot.characterId && !effectiveCharacter(project, hotspot.characterId)) problem(`互动区域「${hotspot.name}」关联的角色已不存在。`);
          if (![hotspot.x, hotspot.y, hotspot.width, hotspot.height].every(value => Number.isFinite(value) && value >= 0)
            || hotspot.x + hotspot.width > 1.001 || hotspot.y + hotspot.height > 1.001) problem(`互动区域「${hotspot.name}」超出了画面边界。`);
          validateCondition(hotspot.condition);
          if (!hotspot.objectTarget) return hotspot;
          const parsed = interactionObjectTargetSchema.safeParse(hotspot.objectTarget);
          if (!parsed.success) { problem(`互动区域「${hotspot.name}」跟随的对象标识无效。`); return hotspot; }
          if (parsed.data.kind === 'scene') {
            const issue = sceneInteractionTargetProblem(project, node.sceneId, parsed.data);
            if (issue) problem(`互动区域「${hotspot.name}」${issue}`);
            return { ...hotspot, objectTarget: parsed.data };
          }
          const objectId = stageObjectId(parsed.data);
          objectIds ??= new Set(projectStageObjects(project).map(item => stageObjectTargetKey(item.target)));
          if (!objectIds.has(stageObjectTargetKey(parsed.data))) problem(`互动区域「${hotspot.name}」跟随的对象已不存在，请重新点选对象。`);
          return { ...hotspot, objectId };
        });
        return { kind, sceneId, prompt: node.prompt, showHints: node.showHints, hotspots, timeoutSeconds: node.timeoutSeconds,
          timeout: node.timeoutSeconds > 0 ? node.timeout : undefined, cancel: node.cancel };
      }
      case 'set': {
        const variable = parameters.get(node.variableId);
        if (!variable || variable.source || variableValueType(variable) !== typeof node.value || node.operation === 'add' && variable.type !== 'number') problem('赋值目标不存在、只读或类型不匹配。');
        validateCondition(node.when);
        return { kind, variableId: node.variableId, operation: node.operation, value: node.value, when: node.when, next: node.next };
      }
      case 'condition': validateCondition(node.condition); return { kind, condition: node.condition, yes: node.yes, no: node.no };
      case 'jump': {
        const transition = node.sceneTransition && flowTransitionSchema.safeParse(sceneFlowTransition(node.sceneTransition));
        if (transition && !transition.success) problem('场景跳转过渡设置无效，请检查颜色和时长。');
        return { kind, target: node.target, transition: transition?.success ? transition.data : undefined };
      }
      case 'call': {
        const invalid = storyCallScopeProblem(project, node);
        if (invalid) problem(invalid);
        return { kind, id: node.id, target: node.target, next: node.next, members: node.callScope ? [...storyCallMembers(project, node.callScope)] : undefined };
      }
      case 'return': case 'end': return { kind };
      case 'minigame': {
        if (node.template === 'custom' && project.minigames.some(game => game.id === node.minigameId && game.mode === 'script')) return;
        if (node.template !== 'preset') return problem(`Godot 暂不支持小游戏节点「${node.name}」。`);
        const name = project.gamePresets?.find(item => item.id === node.presetId)?.name ?? node.name;
        try {
          const call = prepareGodotGamePage(project, node, requireMedia, warnings, variables, uiEvents);
          includePage(call.page);
          return { kind: 'gamePage' as const, sceneId, name, ...call, success: node.success, failure: node.failure, cancel: node.cancel };
        } catch (error) {
          return problem(`玩法预设「${name}」无法运行，${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }
  const entry = nodes.get(entryId);
  const interactionIssue = previewInteractionProblem(project, options);
  if (interactionIssue) { location = { nodeId: options.interactionId }; problem(interactionIssue); }
  if (options.lineId && (entry?.kind !== 'passage' || !entry.lines.some(line => line.id === options.lineId))) problem('指定台词与剧情起点不匹配。');
  function storyNodeData(node: StoryNode) {
    const data = nodeData(node);
    return sceneLifecycle && data ? { ...data, sceneId: node.sceneId } : data;
  }
  const story = new Map<string, ReturnType<typeof storyNodeData>>();
  function compileReachable() {
    for (const id of reachable) {
      if (story.has(id)) continue;
      const node = nodes.get(id);
      if (!node) { location = { nodeId: id }; problem(`找不到剧情节点「${id}」。`); continue; }
      story.set(id, storyNodeData(node));
      const edges = new Map<string, FlowTransition>();
      for (const { port, target } of targets(node)) {
        if (!target || node.kind === 'interaction' && port === 'timeout' && !node.timeoutSeconds) continue;
        reachable.add(target);
        const transition = storyTransition(node, port);
        if (!transition) continue;
        location = { nodeId: node.id };
        const parsed = flowTransitionSchema.safeParse(transition);
        if (!parsed.success) problem(`「${node.name}」的连线过渡设置无效。`);
        else edges.set(port, parsed.data);
      }
      if (edges.size) transitions.set(node.id, Object.fromEntries(edges));
    }
    location = {};
  }
  compileReachable();
  if (options.flowStart && direct) problem('流程起点和指定剧情起点不能同时使用。');
  const title = flowStart ? prepareGodotTitle(project, requireMedia, startupProblem, warnings, hasFlowchart, uiEvents, gallery?.groups) : undefined;
  if (title) collectSpines(title.items, title.spineControls, { keepStaticTitle: true });
  if (title?.ending) collectSpines(title.ending.items, title.ending.spineControls);
  for (const game of title?.newGames ?? []) {
    reachable.add(game.entryId);
    if (game.initializer) library.include(game.initializer.blueprintId, game.initializer.inputs, undefined, false);
  }
  if (title?.newGames?.length) compileReachable();
  const hasChoice = () => [...story.values()].some(node => node?.kind === 'choice');
  let dialoguePage: ReturnType<typeof prepareGodotDialoguePage>;
  const dialogues = new Map<string, NonNullable<ReturnType<typeof prepareGodotDialoguePage>>>();
  const panelSources: PanelSource[] = title ? [{ pageId: presentedUiPageId(project, 'ui:main'), layers: title.items }] : [];
  const preparedHud = prepareGodotHud(project, requireMedia, warnings, variables, uiEvents, hasFlowchart);
  if (preparedHud) {
    collectSpines(preparedHud.layers, preparedHud.spineControls);
    panelSources.push(preparedHud);
  }
  const preparedPages = new Set<string>();
  let defaultPrepared = false;
  const prepareDialogues = () => {
    if (!defaultPrepared && (pendingLines.length || hasChoice())) {
      defaultPrepared = true;
      dialoguePage = prepareGodotDialoguePage(project, requireMedia, warnings, variables, hasFlowchart, uiEvents);
      if (dialoguePage) {
        collectSpines(dialoguePage.layers, dialoguePage.spineControls);
        panelSources.push(dialoguePage);
      }
    }
    for (const [pageId, owner] of dialogueOwners) {
      if (preparedPages.has(pageId)) continue;
      preparedPages.add(pageId);
      location = owner;
      const page = prepareGodotDialoguePage(project, requireMedia, warnings, variables, hasFlowchart, uiEvents, pageId);
      if (page) {
        collectSpines(page.layers, page.spineControls);
        dialogues.set(pageId, page);
        panelSources.push(page);
      }
      else problem(`进入剧情指定的对白页「${pageId}」无法显示，请检查正文控件和页面布局。`);
    }
    location = {};
  };
  let menuShortcut = project.ui.menuShortcutPage && uiMenuShortcut(project.ui);
  let pausePage: ReturnType<typeof prepareGodotPausePage> | null;
  let chapterSelectPage: ReturnType<typeof prepareGodotChapterSelect> | null;
  for (;;) {
    prepareDialogues();
    const before = reachable.size;
    if (pausePage === undefined && (menuShortcut === 'pause' || panelRequested(panelSources, 'pause'))) {
      pausePage = prepareGodotPausePage(project, variables, requireMedia, warnings, confirmations.restartPrompt, !!title, uiEvents) ?? null;
      if (pausePage) panelSources.push(pausePage);
      else if (menuShortcut === 'pause') menuShortcut = uiMenuShortcut({ ...project.ui, disabledPages: [...(project.ui.disabledPages ?? []), 'pause'] });
    }
    if (!flowchart && panelRequested(panelSources, 'flowchart')) includeFlowchart();
    if (chapterSelectPage === undefined && panelRequested(panelSources, 'chapterSelect')) {
      chapterSelectPage = prepareGodotChapterSelect(project, variables, requireMedia, warnings, confirmations.restartPrompt, uiEvents) ?? null;
      if (chapterSelectPage) {
        const { before, after, spineControls, pageId, entries } = chapterSelectPage;
        collectSpines([...before, ...after], spineControls, { pageId });
        for (const chapter of entries) if (chapter.nodeId) reachable.add(chapter.nodeId);
      }
    }
    if (before === reachable.size) break;
    compileReachable();
  }
  const usesPreferences = menuShortcut === 'preferences' || panelRequested(panelSources, 'preferences')
    || startup && [...startup.beforeTitle, ...startup.beforeNewGame].some(step => step.kind === 'menu' && step.menu === 'preferences');
  const menuSpeed = adjustableSpeed && (!!options.flowStart || !!usesPreferences);
  const preferencesPage = usesPreferences ? prepareGodotPreferencesPage(project, variables, settings.menuPreferences, requireMedia, warnings,
    confirmations.restartPrompt, 'preferences', uiEvents) : undefined;
  if (preferencesPage) panelSources.push(preferencesPage);
  const panels = prepareGodotSystemPanels(project, panelSources, variables, settings.menuPreferences, requireMedia, warnings,
    confirmations.restartPrompt, { pause: !!pausePage, chapterSelect: !!chapterSelectPage }, uiEvents);
  const voicePage = panels.voiceSettingsPage;
  for (const page of [pausePage, preferencesPage, voicePage, panels.staffPage]) {
    if (page && 'layers' in page) collectSpines(page.layers, page.spineControls, { pageId: page.pageId });
  }
  const voiceOptions = voicePage && 'windowOptions' in voicePage ? voicePage.windowOptions : undefined;
  const optionsForWindow = [...(preferencesPage?.windowOptions ?? []), ...(voiceOptions ?? [])];
  const windowSettings = preferencesPage || voiceOptions ? prepareGodotWindowSettings(project, variables, warnings, optionsForWindow) : undefined;
  const choice = hasChoice() ? prepareGodotChoice(project, requireMedia, warnings, !!dialoguePage, uiEvents) : undefined;
  if (choice) collectSpines([...choice.before, ...choice.after], choice.spineControls);
  const dialogueEvents = !dialoguePage && pendingLines.length ? godotDefaultPageEvents(project, presentedUiPageId(project, 'ui:say'), uiEvents, warnings, requireMedia, variables) : undefined;
  const choiceEvents = !choice && hasChoice() ? godotDefaultPageEvents(project, presentedUiPageId(project, 'ui:choice'), uiEvents, warnings, requireMedia, variables) : undefined;
  const recordPages = prepareGodotRecordPages(project, variables, requireMedia, warnings, !!title?.gallery, title, confirmations.restartPrompt, uiEvents);
  if (recordPages) {
    for (const key of ['history', 'save', 'load', 'gallery', 'music', 'voiceCollection'] as const) {
      const page = recordPages[key];
      if (page) collectSpines([...page.before, ...page.after], page.spineControls, { pageId: page.pageId });
    }
  }
  const saveChapters = recordPages?.save || recordPages?.load ? saveChapterNames(project, scenes) : undefined;
  for (const prepareLine of pendingLines) prepareLine();
  location = {};
  const hud = finalizeGodotHud(preparedHud, uiEvents.collectAudio(requireMedia));
  for (const group of title?.gallery ?? []) for (const identity of [...group.variants.map(variant => variant.id), group.thumbnailAssetId]) {
    if (!identity) continue;
    const asset = assets.get(identity);
    if (asset?.kind !== 'image' || media.has(asset.id)) continue;
    const extension = asset.path.split('.').at(-1)?.toLowerCase() ?? '';
    if (formats.image.includes(extension)) media.set(asset.id, { asset, extension, location: {}, galleryOnly: true });
  }
  const explorationScenes = [...new Set(project.nodes.flatMap(node =>
    node.kind === 'exploration' && sceneObjects.has(node.sceneId) ? [node.sceneId] : []))];
  const book = { version: 1, sessionId, name: project.name, width: project.width, height: project.height, ...settings,
    ...(stageText.plans.size ? { stageText: Object.fromEntries(stageText.plans) } : {}),
    ...(flowchart ? { flowchart } : {}),
    ...(menuShortcut ? { menuShortcut } : {}), ...(pausePage ? { pausePage } : {}), ...(chapterSelectPage ? { chapterSelectPage } : {}),
    ...(title ? { title } : {}),
    ...(startup ? { startup } : {}),
    ...(preferencesPage ? { preferencesPage } : {}), ...(windowSettings ? { windowSettings } : {}), ...panels,
    ...(hud ? { hud } : {}),
    ...(pageSpines.size ? { pageSpines: [...pageSpines.values()] } : {}),
    ui: { background, accent, textColor, fontSize, dialogueHeight, dialogueOpacity, fontAssetId,
      ...(confirmations.pages.length ? { confirmations: confirmations.pages } : {}),
      ...(dialogueEvents ? { dialogueEvents } : {}), ...(choiceEvents ? { choiceEvents } : {}),
      ...(dialogues.size && { dialogues: Object.fromEntries(dialogues) }),
      ...(dialoguePage ? { dialogue: dialoguePage } : {}), ...(choice ? { choice } : {}) }, entryId, lineId: options.lineId,
    ...(recordPages ? { recordPages, saveChapters } : {}), interactionId: options.interactionId, transitions: Object.fromEntries(transitions),
    dataTables, nodes: Object.fromEntries(story), scenes: Object.fromEntries(scenes), variables, programs: Object.fromEntries(library.programs),
    ...(sceneObjects.size ? { sceneObjects: Object.fromEntries(sceneObjects) } : {}),
    ...(explorationScenes.length ? { explorationScenes } : {}),
    ...(sceneInput.size ? { sceneInput: Object.fromEntries(sceneInput) } : {}),
    stageActions: Object.fromEntries(library.stageActions), uiEvents: uiEvents.data(), ...(pages.calls.size && { pageCalls: Object.fromEntries(pages.calls) }),
    debug: options.blueprintDebug !== false, breakpoints: options.blueprintBreakpoints ?? [] };
  return { book, media, diagnostics, warnings: warnings.concat(retired.filter(issue => issue.severity === 'warning')).slice(0, 100) };
}
