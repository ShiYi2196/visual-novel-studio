import { uiLayoutProblem } from './ui-layout';
import { expandObjectEvent } from './object-event-actions';
import { storyEventBlueprintProblem } from './story-event-blueprint';
import { sceneEventProblems } from './scene-trigger-blueprints';
import { linePerformanceOwnerProblems, linePerformanceProblems } from './line-performance';
import { gamePresetCall, gamePresetEditorPageProblem, gamePresetProblem } from './game-presets';
import { editorPageProblem } from './editor-pages';
import { uiSpineSpeedProblem } from './ui-spine';
import { uiControlDefinition, uiControlRangeProblem } from './ui-control-properties';
import { uiPropertyControlProblem } from './ui-property-control';
import { uiClickStepsMount } from './ui-click-steps';
import { uiInteractionDiagnostics } from './ui-interaction-diagnostics';
import { newGameProblems } from './new-game';
import { storyEntryProjectFormat } from './project-format';
import { uiStoryPlaybackEntryIds } from './ui-story-playback-target';
import { uiPropertyControlDesignSnapshot } from './ui-property-control-snapshot';
import { projectGraphs } from './project-resources';
import { blueprintOutputProblem } from './blueprint-results';
import { blueprintInputBindingProblem, hasBoundBlueprintInputs } from './blueprint-input-bindings';
import { uiHierarchyProblems } from './ui-hierarchy';
import { uiPageMediaAssetProblems, uiPageMediaProblems } from './ui-page-media';
import { audioSourceProblems } from './ui-audio-source';
import { gameRuntimeProblems } from './game-runtime';
import { gameRuntimeBehaviorDispatch } from './game-runtime-dispatch';
import { storyObjectProblems, storyObjectOptions } from './story-objects';
import { sceneWorldProblems } from './scene-world';
import { sceneInteractionTargetProblem } from './interaction-objects';
import { explorationProblems } from './scene-exploration';
import { storyObjectKey } from './story-object-schema';
import { uiComponentRouteNodeProblems } from './ui-behavior-graph';
import { uiAnimationClipProblems } from './ui-animation-clips';
import { uiComponentSchema, uiCustomComponentSchema } from './model';
import { uiComponentPageProblems } from './ui-component-page';
import { managedChromeControls, managedListValidationComponent, managedUiListProblems } from './ui-managed-list';
import { managedListTypes } from './ui-managed-list-schema';
import { componentSystemRoles } from './ui-system-presenters';
import type { BuiltinUiPage } from './ui-page-catalog';
import { assetFiles, characterFeatureActions, effectiveCharacter, effectiveUiComponents, effectiveUiTheme, targets, variableAssetKind, variableValueType, type Asset, type BlueprintGraph, type BlueprintNode, type Condition, type Diagnostic, type Project, type StageAction, type UiComponent, type Variable } from './model';
import { textCommandAction } from './text-script';
import { uiAssetBinding, uiAssetBindingProblem } from './ui-asset-binding';
import { validateBlueprints } from './blueprint-validation';
import { dataTableProblems } from './data-table';
import { uiTableProblems } from './ui-table-repeat';
import { gameFlowDiagnostics } from './game-flow';
import { resolveUiControllerProject } from './ui-controller-project';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { confirmationMessageReceiver } from './ui-native-confirmation';
import { uiBehaviorDispatchKey, uiBehaviorPageDispatch } from './ui-behavior-dispatch';
import { uiEventInActiveInstance, uiGraphOnPage } from './ui-logic';
import { componentName } from './ui-names';
import { blueprintInputTarget, savedBlueprintAction, rawSavedBlueprintAction } from './blueprint-authoring';
import { applyVisualInputs, visualInputFields } from './visual-object';
import { visualAssetKind } from './visual-parameters';
import { materializeVisualCompositions } from './visual-composition';
import { playerPreferenceKeys, playerPreferences, preferenceInfo, preferenceInRange, preferenceRangeProblem, validPlayerPreference } from './preferences';
import { parameterSets, parameterTypeName } from './parameter-sets';
import { characterDisplayPreset, characterFramingPreset } from './character-presets';
import { nonSpeakerAppearanceProblem } from './character-appearance';
import { resolveActorMotion } from './actor-motion';
import { textPresentationProblems } from './text-presentation';
import { textMarksProblems } from './text-spans';
import { flowTransitionSchema, storyTransitionPorts } from './flow-transitions';
import { storyPortLabel } from './story-graph';
import { gameDataEntry, gameDataParameterProblem, gameDataWriteProblem, gameListEntry } from './game-data';
import { uiRecordActionProblem, uiRecordImageProblem, uiRepeatDataProblem, uiRepeatParts, uiRepeatProblem, uiRepeatSiblings } from './ui-repeat';
import { collectReferences, flowStyleShape, projectReferences, type ReferencePath } from './project-references';
import { extensionBindingMatches } from './extension-bindings';
import { extensionThemeAssetKinds } from './extension-theme';
import { stageViewportProblems } from './stage-viewport';
import { confirmationCallProblem, dialogMotionWindowProblem, systemConfirmationProblems, uiTransformInputProblem } from './ui-confirmation-validation';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { retiredMinigameProblem, stageObjectProblems } from './stage-object-validation';
import { projectStageObjects } from './stage-object-projection';
import { stageObjectTargetKey } from './stage-object-schema';
import { systemPageAssignmentProblem, systemPageRoles } from './ui-system-page-settings';

/** The named things a reference sits inside, outermost first, and the story or blueprint node holding it. */
function referencePlace(project: unknown, path: ReferencePath) {
  const names: string[] = [];
  let at: unknown = project, nodeId: string | undefined, lineId: string | undefined, previous: string | number | undefined;
  let disabled = false;
  for (const step of path) {
    if (!at || typeof at !== 'object') break;
    const owner = at as { enabled?: boolean; blueprintDisabled?: boolean; action?: unknown };
    if (owner.enabled === false && (typeof previous === 'number' || previous === 'controller' || previous === 'behavior')) disabled = true;
    if (step === 'blueprintId' && (owner.blueprintDisabled || typeof owner.action === 'string' && owner.action !== 'blueprint')) disabled = true;
    at = (at as Record<string | number, unknown>)[step];
    if (at && typeof at === 'object' && !Array.isArray(at)) {
      const item = at as { id?: unknown; name?: unknown };
      if (typeof item.name === 'string' && item.name) names.push(item.name);
      if (previous === 'nodes' && typeof item.id === 'string') nodeId = item.id;
      if (previous === 'lines' && typeof item.id === 'string') lineId = item.id;
    }
    previous = step;
  }
  return { names: names.join(' / '), nodeId, lineId, disabled };
}

/** The interface control a reference belongs to, with the controls it is laid out among. */
function referenceControl(project: Project, path: ReferencePath): { component: UiComponent; components: UiComponent[] } | undefined {
  if (path[0] !== 'ui') return;
  const at = (list: readonly UiComponent[] | undefined, index: unknown) => typeof index === 'number' ? list?.[index] : undefined;
  if (path[1] === 'components') { const component = at(project.ui.components, path[2]); return component && { component, components: effectiveUiComponents({ ...project.ui, activeInstanceId: undefined }) }; }
  if (path[1] === 'instances' && path[3] === 'components') {
    const instance = typeof path[2] === 'number' ? project.ui.instances?.[path[2]] : undefined, component = at(instance?.components, path[4]);
    return instance && component && { component, components: effectiveUiComponents({ ...project.ui, activeInstanceId: instance.id }) };
  }
  if (path[1] === 'customPages' && path[3] === 'components') {
    const page = typeof path[2] === 'number' ? project.ui.customPages?.[path[2]] : undefined, component = at(page?.components, path[4]);
    return page && component && { component, components: page.components };
  }
  if (path[1] === 'prefabs' && path[3] === 'components') {
    const prefab = typeof path[2] === 'number' ? project.ui.prefabs?.[path[2]] : undefined, component = at(prefab?.components, path[4]);
    return prefab && component && { component, components: prefab.components };
  }
  if (path[1] === 'prefabInstances' && path[3] === 'baseline' && path[4] === 'components') {
    const prefab = typeof path[2] === 'number' ? project.ui.prefabInstances?.[path[2]]?.baseline : undefined, component = at(prefab?.components, path[5]);
    return prefab && component && { component, components: prefab.components };
  }
}

type ScriptLocation = Pick<Diagnostic, 'nodeId' | 'lineId' | 'ui' | 'gameFlow'>;

function scriptLocation(project: Project, path: ReferencePath, nodeId?: string, lineId?: string): ScriptLocation {
  if (path[0] === 'gameFlow') {
    if (path[1] === 'beforeTitle') return { gameFlow: { phase: 'beforeTitle', stepId: project.gameFlow?.beforeTitle.steps[Number(path[3])]?.id } };
    if (path[1] === 'beforeNewGame') return { gameFlow: { phase: 'beforeNewGame', stepId: project.gameFlow?.beforeNewGame[Number(path[2])]?.id } };
  }
  if (path[0] === 'ui') {
    const component = referenceControl(project, path)?.component;
    if (path[1] === 'customPages') return { ui: { page: 'custom', customPageId: project.ui.customPages[Number(path[2])]?.id, componentId: component?.id } };
    if (path[1] === 'instances') return { ui: { page: component?.page ?? 'main', instanceId: project.ui.instances?.[Number(path[2])]?.id, componentId: component?.id } };
    if (component) return { ui: { page: component.page, componentId: component.id } };
  }
  return { nodeId, lineId };
}

export function retiredScriptDiagnostics(project: Project): Diagnostic[] {
  const graphs = projectGraphs(project);
  const entries = new Map(graphs.filter(graph => graph.native).map(graph => [graph.id, graph]));
  const scripts = new Map(project.assets.filter(asset => asset.kind === 'script' || /\.rpy$/i.test(asset.path)).map(asset => [asset.id, asset]));
  const issues: Diagnostic[] = [];
  const code = 'preview.godot.retiredScript';
  const usedScripts = new Set<string>(), usedEntries = new Set<string>();
  for (const game of project.minigames) {
    if (game.mode !== 'script') continue;
    const assetId = game.script?.assetId;
    const script = assetId && scripts.get(assetId);
    if (assetId) usedScripts.add(assetId);
    const caller = project.nodes.find(node => node.kind === 'minigame' && node.template === 'custom' && node.minigameId === game.id);
    issues.push({ severity: 'error', code, assetId, nodeId: caller?.id, ui: { page: 'custom', customPageId: game.uiPageId },
      message: `小游戏“${game.name}”（${script ? script.name : '原脚本素材缺失'}）${retiredMinigameProblem}` });
  }
  const call = (graphId: string, owner: string, location: ScriptLocation) => {
    const graph = entries.get(graphId);
    if (!graph) return;
    usedEntries.add(graphId);
    issues.push({ severity: 'error', code, ...location,
      message: `“${owner || '项目'}”调用了已停用的 Ren’Py 高级代码入口“${graph.name}”。请改用普通蓝图或受限脚本后再试玩、发布。` });
  };
  if (entries.size || scripts.size) for (const found of projectReferences(project)) {
    const { path, id, kind } = found;
    if (found.role !== 'use' || !(kind === 'graph' && entries.has(id) || kind === 'asset' && scripts.has(id))) continue;
    if (path[0] === 'contentBrowser' || path[0] === 'extensions' || path[0] === 'ui' && (path[1] === 'prefabs' || path[1] === 'prefabInstances')) continue;
    if (path[0] === 'minigames' && (path[2] === 'script' || path[2] === 'blueprintId' && project.minigames[Number(path[1])]?.mode !== 'blueprint')) continue;
    const { names, nodeId, lineId, disabled } = referencePlace(project, path);
    if (disabled) continue;
    const location = scriptLocation(project, path, nodeId, lineId);
    if (kind === 'graph') call(id, names, location);
    else {
      usedScripts.add(id);
      issues.push({ severity: 'error', code, assetId: id, ...location,
        message: `“${names || '项目'}”引用了已停用的 Ren’Py 脚本素材“${scripts.get(id)!.name}”。请替换引用后再试玩、发布。` });
    }
  }
  if (entries.size) {
    const commandCall = (command: string, owner: string, nodeId?: string) => {
      const action = textCommandAction(project, command);
      if (action?.kind === 'blueprint') call(action.blueprintId, owner, { nodeId });
    };
    for (const effect of project.effects) for (const command of effect.commands) commandCall(command, effect.name);
    for (const graph of graphs) for (const node of graph.nodes) if (node.type === 'sceneAction') commandCall(String(node.properties.command ?? ''), graph.name, node.id);
  }
  for (const script of scripts.values()) if (!usedScripts.has(script.id)) issues.push({ severity: 'warning', code, assetId: script.id,
    message: `旧版 Ren’Py 脚本素材“${script.name}”已保留，Godot 不会执行或发布该脚本。` });
  for (const entry of entries.values()) if (!usedEntries.has(entry.id)) issues.push({ severity: 'warning', code,
    message: `旧版 Ren’Py 高级代码入口“${entry.name}”已停用，原定义仅供查阅。` });
  for (const manifest of project.runtimeExtensions ?? []) if (!graphs.some(graph => graph.native?.packageId === manifest.id)) issues.push({ severity: 'warning', code,
    message: `旧版 Ren’Py 高级代码扩展“${manifest.name}”已停用，原清单仅供查阅。` });
  return issues;
}

export function validateProject(input: Project): Diagnostic[] {
  const resolved = resolveUiControllerProject(input);
  return [...resolved.diagnostics, ...validatePlaybackProject(resolved.project)];
}

export function validatePlaybackProject(project: Project): Diagnostic[] {
  const out = retiredScriptDiagnostics(project);
  let interactionObjectTargets: Set<string> | undefined;
  const add = (message: string, nodeId?: string, lineId?: string, severity: Diagnostic['severity'] = 'error') => out.push({ severity, message, nodeId, lineId });
  const ids = new Set<string>();
  const unique = (id: string, name: string, nodeId?: string) => { if (ids.has(id)) add(`标识重复：${name}`, nodeId); ids.add(id); };
  const worldProblems = sceneWorldProblems(project, { checkSpawn: true });
  for (const problem of worldProblems) out.push({ severity: 'error', code: 'sceneWorld', message: problem.message });
  for (const message of sceneEventProblems(project)) out.push({ severity: 'error', code: 'sceneTrigger', message });
  if (!worldProblems.length) {
    for (const prefab of project.scenePrefabs ?? []) unique(prefab.id, `场景预制体「${prefab.name}」`);
    for (const scene of project.scenes) for (const object of scene.objects ?? []) unique(object.id, `场景对象「${object.name}」`);
  }
  for (const problem of gameRuntimeProblems(project)) add('游戏运行：' + problem.message);
  if (project.storyObjects?.length) {
    const problems = storyObjectProblems(project);
    if (problems.length) {
      const labels = new Map(storyObjectOptions(project).map(option => [storyObjectKey(option.target), option.label]));
      for (const issue of problems) {
        const object = project.storyObjects.find(item => item.id === issue.objectId)!;
        const graph = project.blueprints.find(item => item.id === issue.graphId);
        const label = [labels.get(storyObjectKey(object.target)), graph?.name].filter(Boolean).join(' / ');
        out.push({ severity: 'error', code: 'storyObject.component', message: `在场组件「${label}」${issue.message}`, storyObjectId: object.id });
      }
    }
  }
  if (project.gameRuntime) for (const problem of gameRuntimeBehaviorDispatch(project).problems) {
    const message = '游戏运行：' + problem.message;
    if (!out.some(issue => issue.message === message)) out.push({ severity: 'error', message, code: 'gameRuntime.component' });
  }
  if (project.ui.systemPageDefaults) for (const role of systemPageRoles) {
    const target = project.ui.systemPageDefaults[role];
    const problem = target && systemPageAssignmentProblem(project, role, target);
    if (problem) add(problem);
  }
  for(const clip of project.ui.animations ?? []) { unique(clip.id, clip.name); for(const message of uiAnimationClipProblems(project,clip)) add('界面动画“'+clip.name+'”：'+message); }
  const nodes = new Map(project.nodes.map(n => [n.id, n]));
  const assets = new Map(project.assets.map(a => [a.id, a]));
  for (const item of project.assets) {
    if (item.kind === 'spine' && (!item.spine || !/^4\.2\./.test(item.spine.version))) add(`骨骼素材“${item.name}”缺少 Spine 4.2 导入信息，请重新导入。`);
    for (const relative of assetFiles(item).slice(1)) if (/^[a-zA-Z]:|^[\\/]|\0/.test(relative) || relative.replaceAll('\\', '/').split('/').some(part => part === '..' || part.includes(':'))) add(`素材“${item.name}”的配套文件必须位于项目目录。`);
  }
  const characters = new Map(project.characters.map(c => [c.id, c]));
  for (const [key, value] of Object.entries(project.playerDefaults ?? {})) if (!validPlayerPreference(key, value)) add('玩家初始设置的值无效，请在界面主题中检查。');
  for (const key of playerPreferenceKeys) {
    const own = project.playerPreferenceSettings?.[key], info = preferenceInfo(project, key);
    if (own && playerPreferences[key].type === 'number' && (own.min !== undefined || own.max !== undefined || own.step !== undefined)) {
      const problem = preferenceRangeProblem(key, { min: own.min ?? playerPreferences[key].min!, max: own.max ?? playerPreferences[key].max!, step: own.step ?? playerPreferences[key].step! });
      if (problem) add(`游戏设置“${info.name}”的范围无效：${problem}游戏中使用默认范围。`, undefined, undefined, 'warning');
    }
    if (project.playerDefaults?.[key] !== undefined && validPlayerPreference(key, info.initial) && !preferenceInRange(info, info.initial)) add(`游戏设置“${info.name}”的初始值不在滑条范围内，玩家第一次打开游戏时会调整到范围内。`, undefined, undefined, 'warning');
  }
  const variables = new Map(project.variables.map(v => [v.id, v]));
  const scenes = new Set(project.scenes.map(s => s.id));
  const chapters = new Set(project.chapters.map(c => c.id));
  const asset = (assetId: string, kind: Asset['kind'] | undefined, nodeId?: string, lineId?: string) => {
    const found = assets.get(assetId);
    if (!found || (kind !== undefined && found.kind !== kind)) add(`素材不存在或格式不匹配：${found?.name ?? assetId}`, nodeId, lineId);
  };
  const variableValue = (variable: Variable, input: unknown, nodeId?: string) => {
    if (typeof input !== variableValueType(variable)) { add(`“${variable.name}”需要${parameterTypeName(variable)}。`, nodeId); return; }
    // Asset parameters hold an asset id of their media kind, or '' for none.
    const kind = variableAssetKind(variable);
    if (kind && input !== '' && assets.get(String(input))?.kind !== kind) add(`“${variable.name}”的${parameterTypeName(variable)}不存在或格式不匹配：${assets.get(String(input))?.name ?? input}`, nodeId);
  };
  const condition = (test: Condition, nodeId?: string, depth = 0): void => {
    if (depth > 32) { add('条件嵌套超过 32 层，请拆分为多个条件节点。', nodeId); return; }
    if (test.kind === 'compare') {
      const v = variables.get(test.variableId);
      if (!v) { add('条件引用的状态已不存在。', nodeId); return; }
      variableValue(v, test.value, nodeId);
      if (v.type !== 'number' && !['eq', 'ne'].includes(test.operator)) add('文字和开关只支持等于或不等于比较。', nodeId);
    } else if (test.kind === 'not') condition(test.condition, nodeId, depth + 1);
    else {
      if (test.conditions.length === 0) add('条件组为空，请添加条件。', nodeId);
      test.conditions.forEach(c => condition(c, nodeId, depth + 1));
    }
  };
  const action = (a: StageAction, nodeId?: string, lineId?: string, effectStack = new Set<string>(), boundAssets = new Set<string>(), visualPath: (string | number)[] = []): void => {
    if ('afterBlueprintId' in a && a.afterBlueprintId) {
      const graph = projectGraphs(project).find(item => item.id === a.afterBlueprintId);
      const problem = graph ? storyEventBlueprintProblem(project, graph, a.afterBlueprintInputs) : '绑定的蓝图已不存在，请重新选择或解除绑定。';
      if (problem) add(`对象事件：${problem}`, nodeId, lineId);
      const [command, call] = expandObjectEvent(a);
      action(command, nodeId, lineId, effectStack, boundAssets, visualPath);
      if (!problem) action(call, nodeId, lineId, effectStack);
      return;
    }
    if (a.kind === 'storyCue') {
      if (!lineId || effectStack.size || visualPath.at(-3) !== 'cues') add('剧情指令只能放在本句演出的指令轨上。', nodeId, lineId);
      return;
    }
    if (a.kind === 'linePerformance') {
      for (const message of linePerformanceProblems(project, a)) add(message, nodeId, lineId);
      a.cues.forEach((cue, index) => action(cue.action, nodeId, lineId, effectStack, boundAssets, [...visualPath, 'cues', index, 'action']));
      return;
    }
    if (a.kind === 'visual') {
      if (a.persistent && a.wait) add('持续显示的对象不能等待结束；请指定时长或关闭等待。', nodeId, lineId);
      if (a.compositionId) {
        try { const expanded = applyVisualInputs(materializeVisualCompositions(project, a), {}); delete expanded.compositionId; action(expanded, nodeId, lineId, effectStack); }
        catch (error) { add(error instanceof Error ? error.message : String(error), nodeId, lineId); }
        return;
      }
      const bound = (...tail: string[]) => boundAssets.has(JSON.stringify([...visualPath, ...tail]));
      if (a.content === 'image' && !bound('assetId')) { if (a.assetId) asset(a.assetId, 'image', nodeId, lineId); else add('图片对象尚未选择图片。', nodeId, lineId); }
      if (a.content === 'video' && !bound('assetId')) { if (a.assetId) asset(a.assetId, 'video', nodeId, lineId); else add('视频对象尚未选择视频。', nodeId, lineId); }
      if (a.fontAssetId && !bound('fontAssetId')) asset(a.fontAssetId, 'font', nodeId, lineId);
      if (a.maskAssetId && !bound('maskAssetId')) asset(a.maskAssetId, 'image', nodeId, lineId);
      if (a.content === 'particles' && !a.particles && !a.glyphParticles) add('粒子对象尚未配置粒子参数。', nodeId, lineId);
      if (a.glyphParticles && a.glyphParticles.source !== 'text' && !bound('glyphParticles', 'assetId')) {
        if (a.glyphParticles.assetId) asset(a.glyphParticles.assetId, 'image', nodeId, lineId);
        else add('字形粒子尚未选择来源图片。', nodeId, lineId);
      }
      if (a.content === 'group') (a.children ?? []).forEach((child, index) => action(child, nodeId, lineId, effectStack, boundAssets, [...visualPath, 'children', index]));
    }
    if (a.kind === 'background') asset(a.assetId, 'image', nodeId, lineId);
    if (a.kind === 'unlock' && !assets.has(a.assetId)) add('要解锁的素材已不存在。', nodeId, lineId);
    if (a.kind === 'audioClip' || a.kind === 'music' || a.kind === 'sound') asset(a.assetId, 'audio', nodeId, lineId);
    if (a.kind === 'show' && a.characterId || a.kind === 'hide' || a.kind === 'animate' || a.kind === 'playActorMotion') {
      const c = characters.get(a.characterId);
      if (a.kind === 'playActorMotion' && c && a.motion.source === 'preset') { try { resolveActorMotion(project, c.id, 'enter', a.motion, false); } catch (error) { add(error instanceof Error ? error.message : String(error), nodeId, lineId); } }
      if (!c) add('演出引用的角色已不存在。', nodeId, lineId);
      else if (a.kind === 'show' && a.expressionId && !effectiveCharacter(project, a.characterId)?.expressions.some(e => e.id === a.expressionId || e.name === a.expressionId)) add(`找不到“${c.name}”的表情。`, nodeId, lineId);
      if (c && a.kind === 'show' && a.presetId && !characterDisplayPreset(project, c.id, a.presetId)) add(`找不到“${c.name}”的站位预设。`, nodeId, lineId);
      if (c && a.kind === 'show' && a.framingId && !characterFramingPreset(project, c.id, a.framingId)) add(`找不到“${c.name}”的立绘构图：${a.framingId}。`, nodeId, lineId);
      if (c && (a.kind === 'show' || a.kind === 'hide') && (a.actorMotion || a.kind === 'show' && a.actorExitMotion)) {
        try {
          if (a.actorMotion) resolveActorMotion(project, c.id, a.kind === 'show' ? 'enter' : 'exit', a.actorMotion);
          if (a.kind === 'show' && a.actorExitMotion) resolveActorMotion(project, c.id, 'exit', a.actorExitMotion);
        } catch (error) { add(error instanceof Error ? error.message : String(error), nodeId, lineId); }
      }
    }
    if (a.kind === 'characterFeature') {
      const character = effectiveCharacter(project, a.characterId);
      const feature = character?.features?.find(item => item.id === a.featureId);
      if (!character) add('角色功能引用的角色已不存在。', nodeId, lineId);
      else if (!feature) add(`找不到“${character.name}”的角色功能。`, nodeId, lineId);
      else {
        const key = `feature:${a.characterId}:${a.featureId}`;
        if (effectStack.has(key)) { add(`角色功能存在循环调用：${character.name} / ${feature.name}`, nodeId, lineId); return; }
        const nextStack = new Set(effectStack).add(key);
        characterFeatureActions(project, a.characterId, a.featureId).forEach(nested => action(nested, nodeId, lineId, nextStack));
      }
    }
    if (a.kind === 'animate' && a.repeat && !a.keyframes.some(frame => frame.duration > 0)) add('循环动画至少需要一个非零时长关键帧。', nodeId, lineId);
    if (a.kind === 'effect') {
      const effect = project.effects.find(item => item.id === a.effectId);
      if (!effect) { add('调用的效果实例不存在。', nodeId, lineId); return; }
      if (effectStack.has(effect.id)) { add(`效果实例存在循环调用：${effect.name}`, nodeId, lineId); return; }
      const nextStack = new Set(effectStack).add(effect.id);
      for (const nested of effect.actions ?? []) action(nested, nodeId, lineId, nextStack);
      for (const command of effect.commands) {
        const nested = textCommandAction(project, command);
        if (!nested) add(`效果“${effect.name}”中存在无效指令：${command}`, nodeId, lineId);
        else action(nested, nodeId, lineId, nextStack);
      }
    }
    if (a.kind === 'chapter') { if (a.backgroundId) asset(a.backgroundId, 'image', nodeId, lineId); if (a.titleImageId) asset(a.titleImageId, 'image', nodeId, lineId); if (a.soundId) asset(a.soundId, 'audio', nodeId, lineId); }
    if (a.kind === 'blueprint') {
      const graph = projectGraphs(project).find(graph => graph.id === a.blueprintId);
      if (!graph) { add('调用的通用蓝图不存在。', nodeId, lineId); return; }
      if (hasBoundBlueprintInputs(a)) {
        const issue = !lineId || effectStack.size || visualPath.length ? '请在本句主指令中绑定蓝图输入。' : blueprintInputBindingProblem(project, graph, a.inputs, a.inputBindings);
        if (issue) add(issue, nodeId, lineId);
      }
      if (a.outputs && Object.keys(a.outputs).length) {
        const issue = !lineId || effectStack.size || visualPath.length ? '请在本句主指令中接收蓝图结果。' : blueprintOutputProblem(project, graph, a.outputs);
        if (issue) add(issue, nodeId, lineId);
      }
      for (const key of Object.keys(a.inputs ?? {})) if (!graph.exposedInputs.some(pin => pin.id === key)) add(`蓝图“${graph.name}”已移除一个调用参数，请重新选择参数。`, nodeId, lineId);
      for (const pin of graph.exposedInputs) {
        if (a.inputBindings && Object.hasOwn(a.inputBindings, pin.id)) continue;
        const value = a.inputs?.[pin.id] ?? pin.defaultValue;
        if (value === undefined || value === '') { if (pin.required) add(`请填写蓝图“${graph.name}”的“${pin.name}”。`, nodeId, lineId); continue; }
        if (['number', 'boolean', 'string'].includes(pin.dataType) && typeof value !== pin.dataType) add(`蓝图“${graph.name}”的“${pin.name}”类型不正确。`, nodeId, lineId);
        if (pin.dataType === 'asset') {
          const target = blueprintInputTarget(graph, pin.id, project), visual = target.node && rawSavedBlueprintAction(target.node);
          const field = visual?.kind === 'visual' ? visualInputFields(visual).find(field => 'object_' + field.key === target.pinId) : undefined;
          const kind = visual?.kind === 'visual' && field ? visualAssetKind(visual, field.path) : undefined;
          // Unconnected asset inputs have no media constraint, including retained
          // wrapper inputs after a child timeline switches to its own default.
          const expectedKind = kind ?? (target.pinId === 'clip_assetId' || target.pinId === 'soundId' || ['playMusic', 'playSound'].includes(target.node?.type ?? '') ? 'audio'
            : ['showBackground', 'showChapter'].includes(target.node?.type ?? '') ? 'image' : undefined);
          asset(String(value), expectedKind, nodeId, lineId);
        }
        if (pin.dataType === 'character' && !characters.has(String(value))) add(`蓝图“${graph.name}”的“${pin.name}”引用的角色不存在。`, nodeId, lineId);
        if (pin.dataType === 'scene' && !scenes.has(String(value))) add(`蓝图“${graph.name}”的“${pin.name}”引用的场景不存在。`, nodeId, lineId);
        if (pin.dataType === 'story' && !project.nodes.some(node => node.id === value && node.kind === 'passage')) add(`蓝图“${graph.name}”的“${pin.name}”引用的剧情段落不存在。`, nodeId, lineId);
      }
    }
  };

  for (const a of project.assets) {
    unique(a.id, a.name);
    if (/^[a-zA-Z]:|^[\\/]|\0/.test(a.path) || a.path.replaceAll('\\', '/').split('/').some(p => p === '..' || p.includes(':'))) {
      out.push({ severity: 'error', message: `素材路径必须位于项目内：${a.name}`, assetId: a.id });
    }
  }
  for (const c of project.characters) {
    for (const problem of textPresentationProblems(project, c.textPresentation)) add(`角色“${c.name}”的${problem}`, undefined, undefined, 'warning');
    const nonSpeakerProblem = nonSpeakerAppearanceProblem(project, c);
    if (nonSpeakerProblem) add(`角色“${c.name}”的${nonSpeakerProblem}`);
    unique(c.id, c.name);
    if (!characterDisplayPreset(project, c.id)) add(`角色“${c.name}”的默认站位预设不存在。`);
    if (!characterFramingPreset(project, c.id)) add(`角色“${c.name}”的默认立绘构图不存在。`);
    const framingIds = new Set<string>();
    for (const frame of c.framingPresets ?? []) {
      if (frame.id === 'default' || framingIds.has(frame.id)) add(`立绘构图标识重复或使用了保留名称：${c.name} / ${frame.name}`);
      if (!(frame.bottom > frame.top)) add(`立绘底部须低于顶部：${c.name} / ${frame.name}`);
      framingIds.add(frame.id);
    }
    const presetIds = new Set<string>();
    for (const preset of c.displayPresets ?? []) {
      if (preset.id === 'default' || presetIds.has(preset.id)) add(`角色站位预设标识重复或使用了保留名称：${c.name} / ${preset.name}`);
      presetIds.add(preset.id);
    }
    const motionIds = new Set<string>();
    for (const motion of c.actorMotions ?? []) {
      if (motionIds.has(motion.id)) add(`角色动画标识重复：${c.name} / ${motion.name}`);
      motionIds.add(motion.id);
      if (motion.composition) action(motion.composition.sheet);
      try { resolveActorMotion(project, c.id, motion.phase === 'exit' ? 'exit' : 'enter', { id: motion.id }); }
      catch (error) { add(error instanceof Error ? error.message : String(error)); }
    }
    for (const phase of ['enter', 'exit'] as const) {
      if (!c.defaultActorMotions?.[phase]) continue;
      try { resolveActorMotion(project, c.id, phase, c.defaultActorMotions[phase]); }
      catch (error) { add(error instanceof Error ? error.message : String(error)); }
    }
    const base = c.baseCharacterId ? characters.get(c.baseCharacterId) : undefined;
    if (c.baseCharacterId && !base) add(`角色“${c.name}”继承的基础角色不存在。`);
    if (c.blueprintId && !projectGraphs(project)?.some(graph => graph.id === c.blueprintId)) add(`角色“${c.name}”绑定的蓝图不存在。`);
    if (base) {
      const chain = new Set<string>([c.id]);
      let current = c.baseCharacterId;
      while (current) {
        if (chain.has(current)) { add(`角色“${c.name}”存在循环继承。`); break; }
        chain.add(current);
        current = characters.get(current)?.baseCharacterId ?? '';
      }
    }
    const inherited = base ? effectiveCharacter(project, base.id) : undefined;
    const members = new Set<string>();
    for (const e of c.expressions) {
      if (members.has(e.id)) add(`角色表情标识重复：${c.name} / ${e.name}`);
      members.add(e.id);
      if (!inherited?.expressions.some(item => item.id === e.id)) unique(e.id, `${c.name} / ${e.name}`);
      asset(e.assetId, 'image');
    }
    for (const feature of c.features ?? []) {
      if (members.has(feature.id)) add(`角色功能标识重复：${c.name} / ${feature.name}`);
      members.add(feature.id);
      if (!inherited?.features?.some(item => item.id === feature.id)) unique(feature.id, `${c.name} / ${feature.name}`);
      action({ kind: 'characterFeature', characterId: c.id, featureId: feature.id });
    }
  }
  for (const v of project.variables) { unique(v.id, v.name); variableValue(v, v.initial); }
  for (const record of project.extensions?.installed ?? []) {
    for (const binding of record.manifest.bindings) {
      const target = variables.get(record.bindings[binding.id]);
      if (!target || !extensionBindingMatches(binding, target)) add(`扩展“${record.name}”的“${binding.name}”缺少类型与读写权限相符的作品参数，即使未采用的页面也会受影响。请在「扩展」里移除后重新绑定。`);
    }
    if (Object.values(record.gameData?.parameters ?? {}).some(id => !variables.get(id)?.source)) add(`扩展“${record.name}”读取的游戏数据已不在作品里，它的内容无法再采用。请在「扩展」里移除它后重新添加。`);
    for (const resource of record.resources) {
      if (resource.kind === 'gamePage' && !project.ui.customPages.some(page => page.id === resource.projectId)) add(`扩展“${record.name}”的游戏页面“${resource.name}”已不在作品中。`);
      if (resource.kind === 'gamePreset' && !project.gamePresets?.some(preset => preset.id === resource.projectId)) add(`扩展“${record.name}”的玩法预设“${resource.name}”已不在作品中。`);
      if (resource.kind === 'editorPage' && !project.editorPages?.some(page => page.id === resource.projectId)) add(`扩展“${record.name}”的编辑页“${resource.name}”已不在作品中。`);
      if (resource.kind === 'flowStyle') {
        if (!project.ui.flowStyles?.some(style => style.id === resource.projectId)) add(`扩展“${record.name}”的节点外观预设“${resource.name}”已不在作品中。请在「扩展」里处理本地修改或解除关联。`);
        for (const found of collectReferences(resource.baseline, flowStyleShape)) {
          if (found.kind !== 'asset' || found.role !== 'use') continue;
          const target = assets.get(found.id), kind = found.path[0] === 'skin' ? 'image' : 'font';
          if (target?.kind !== kind) add(`扩展“${record.name}”的节点外观预设“${resource.name}”（基准）需要${kind === 'image' ? '图片' : '字体'}素材，但“${target?.name ?? found.id}”${target ? '类型不符' : '已不在作品中'}。`);
        }
      }
      if (resource.kind !== 'theme') continue;
      for (const [location, setting] of [['基准', resource.baseline], ['本地修改', resource.local], ['采用前备份', resource.previous]] as const) {
        if (!setting?.assetId) continue;
        const target = assets.get(setting.assetId), kind = extensionThemeAssetKinds[resource.slot];
        if (target?.kind !== kind) add(`扩展“${record.name}”的主题“${resource.name}”（${location}）需要图片素材，但“${target?.name ?? setting.assetId}”${target ? '类型不符' : '已不在作品中'}。`);
      }
    }
  }
  // Game data comes from the game: it has to match what the game offers, and nothing may write it.
  const gameDataParameters = new Map(project.variables.filter(variable => variable.source).map(variable => [variable.id, variable]));
  if (gameDataParameters.size) {
    for (const variable of gameDataParameters.values()) { const problem = gameDataParameterProblem(variable); if (problem) add(problem); }
    const reported = new Set<string>();
    for (const found of projectReferences(project)) {
      const variable = found.kind === 'variable' && found.role === 'use' ? gameDataParameters.get(found.id) : undefined;
      // An extension's record keeps copies (what it offers, what a page was before it was adopted): nothing there runs.
      if (!variable || found.path[0] === 'extensions') continue;
      const list = gameDataEntry(variable.source!).list;
      if (!found.writes && !list) continue;
      const place = referencePlace(project, found.path);
      const key = variable.id + '\0' + (found.writes ? 'w' : 'r') + (place.nodeId ?? place.names);
      if (reported.has(key)) continue;
      const where = place.names ? `请修改「${place.names}」。` : '';
      if (found.writes) { reported.add(key); add(gameDataWriteProblem(variable) + where, place.nodeId); continue; }
      // A record's value is read row by row: only a control of a row of that list has one.
      const reader = referenceControl(project, found.path);
      // A property of a control laid out now is reported with that property, below.
      if (reader && found.path.includes('propertyControls') && uiRepeatSiblings(project, reader.component.id).length) continue;
      const problem = reader ? uiRepeatDataProblem(project, reader.components, reader.component, variable.id)
        : `「${variable.name}」是${gameListEntry(list!).name}里一条记录的内容，只有按「${gameListEntry(list!).name}」重复的面板里的控件才读得到。`;
      if (problem) { reported.add(key); add(problem + where, place.nodeId); }
    }
  }
  const parameterGroups = parameterSets(project);
  for (const group of project.parameterSets ?? []) unique(group.id, group.name);
  for (const variable of project.variables) if (variable.parameterSetId && !parameterGroups.some(group => group.id === variable.parameterSetId)) add('参数“' + variable.name + '”所属参数集不存在。');
  for (const effect of project.effects) unique(effect.id, effect.name);
  for (const graph of projectGraphs(project) ?? []) {
    unique(graph.id, `蓝图 ${graph.name}`);
    for (const { nodeId, message } of uiComponentRouteNodeProblems(graph)) add(message, nodeId);
    for (const node of graph.nodes) {
      unique(node.id, `蓝图节点 ${graph.name}/${node.name}`, node.id);
      if (node.type === 'sceneAction') {
        const command = textCommandAction(project, String(node.properties.command ?? ''));
        if (command) action(command, node.id);
      }
      if (node.type === 'effect' && typeof node.properties.effectId === 'string') action({ kind: 'effect', effectId: node.properties.effectId }, node.id);
      if (node.type === 'savedAction') {
        const stored = savedBlueprintAction(node);
        // Connected asset fields are supplied at invocation; an empty template
        // default is not a missing image. Calls validate their supplied assets.
        const linked = new Set(graph.links.filter(link => link.toNodeId === node.id).map(link => link.toPinId));
        const bound = new Set(stored?.kind === 'visual' ? visualInputFields(stored).filter(field => field.type === 'asset' && linked.has('object_' + field.key)).map(field => JSON.stringify(field.path)) : []);
        if (stored) action(stored, node.id, undefined, new Set(), bound);
      }
    }
  }
  out.push(...dataTableProblems(project), ...uiTableProblems(project), ...validateBlueprints(project), ...gameFlowDiagnostics(project));
  for (const c of project.chapters) unique(c.id, c.name);
  for (const s of project.scenes) {
    unique(s.id, s.name);
    if (!chapters.has(s.chapterId)) add(`场景“${s.name}”所属章节不存在。`);
    if (s.blueprintId && !projectGraphs(project)?.some(graph => graph.id === s.blueprintId)) add(`场景“${s.name}”绑定的蓝图不存在。`);
    for (const item of s.entryActions ?? []) action(item);
    if (s.baseSceneId) {
      if (!project.scenes.some(base => base.id === s.baseSceneId)) add(`场景“${s.name}”继承的基础场景不存在。`);
      else {
        const chain = new Set<string>([s.id]);
        let current = s.baseSceneId;
        while (current) {
          if (chain.has(current)) { add(`场景“${s.name}”存在循环继承。`); break; }
          chain.add(current);
          current = project.scenes.find(scene => scene.id === current)?.baseSceneId ?? '';
        }
      }
    }
  }
  if (!nodes.has(project.entryId)) out.push({ severity: 'error', code: 'missing-entry', setting: 'entry', message: '故事入口指向的段落已不存在。', help: '在「作品设置 → 故事入口」选择开始游戏时播放的段落。入口可以是任意剧情段落，无需额外添加 @开始。' });
  if (project.scenes.length === 0) add('项目至少需要一个场景。');
  for (const node of project.nodes) {
    unique(node.id, node.name, node.id);
    if (node.kind === 'exploration') {
      for (const message of explorationProblems(project, node)) {
        if (!worldProblems.some(problem => problem.message === message)) {
          out.push({ severity: 'error', code: 'exploration', nodeId: node.id, message });
        }
      }
    } else {
      if (!scenes.has(node.sceneId)) add('节点所属场景不存在。', node.id);
      for (const edge of targets(node)) {
        if (!edge.target && ((node.kind === 'interaction' && (edge.port === 'cancel' || (edge.port === 'timeout' && node.timeoutSeconds === 0))) || (node.kind === 'minigame' && edge.port === 'cancel'))) continue;
        if (!edge.target) add(`“${node.name}”有未连接的出口。`, node.id);
        else if (!nodes.has(edge.target)) add(`“${node.name}”连接的节点已不存在。`, node.id);
      }
    }
    const transitionExits = node.transitions ? storyTransitionPorts(node, project) : [];
    for (const [port, transition] of Object.entries(node.transitions ?? {})) {
      if (!flowTransitionSchema.safeParse(transition).success) {
        out.push({ severity: 'error', code: 'flow-transition-value', nodeId: node.id,
          message: `“${node.name}”的连线过渡设置无效。`,
          help: '过渡时长必须是有限的非负数，纯色过渡需要六位颜色。请在连线属性中重新设置。' });
        continue;
      }
      const exit = transitionExits.find(item => item.port === port);
      if (!exit) {
        out.push({ severity: 'warning', code: 'flow-transition-port', nodeId: node.id,
          message: `“${node.name}”保留了不再适用的出口过渡（${port}），该设置不会执行。`,
          help: '返回标题和返回调用处使用动态导航；已移除的选项也没有可执行出口。可在模块属性的未启用过渡中移除此设置。' });
        continue;
      }
      const disabledTimeout = node.kind === 'interaction' && port === 'timeout' && node.timeoutSeconds === 0;
      if (!exit.target || disabledTimeout) {
        const portName = storyPortLabel(node, port);
        out.push({ severity: 'warning', code: 'flow-transition-inactive', nodeId: node.id,
          message: `“${node.name}”的“${portName}”过渡已保留，${disabledTimeout ? '尚未启用超时' : '出口尚未连接'}时不会执行。`,
          help: disabledTimeout ? '为点击互动设置大于 0 的超时时间并连接超时出口，或移除该出口过渡。' : '重新连接此出口会继续使用该过渡；也可在模块属性的未启用过渡中移除。' });
      }
    }
    switch (node.kind) {
      case 'jump': {
        const transition = node.sceneTransition;
        if (transition?.fromSceneId && !scenes.has(transition.fromSceneId)) add('转场源场景不存在。', node.id);
        if (transition?.toSceneId && !scenes.has(transition.toSceneId)) add('转场目标场景不存在。', node.id);
        if (transition?.fromSceneId && transition.fromSceneId !== node.sceneId) add('转场源场景必须与跳转节点所属场景一致。', node.id);
        const targetSceneId = node.target ? nodes.get(node.target)?.sceneId : undefined;
        if (transition?.toSceneId && targetSceneId && transition.toSceneId !== targetSceneId) add('转场目标场景必须与跳转目标节点一致。', node.id);
        break;
      }
      case 'passage':
        for (const line of node.lines) {
          unique(line.id, '对白', node.id);
          if (line.speakerId && !characters.has(line.speakerId)) add('对白角色不存在。', node.id, line.id);
          if (line.voiceId) asset(line.voiceId, 'audio', node.id, line.id);
          for (const problem of textPresentationProblems(project, line.textPresentation)) add(problem, node.id, line.id, 'warning');
          for (const problem of textMarksProblems(project, line)) add(problem, node.id, line.id, 'warning');
          line.actions.forEach(a => action(a, node.id, line.id));
          if (line.actions.length > 1 && line.actions.some(item => item.kind === 'linePerformance')) for (const message of linePerformanceOwnerProblems(line.actions)) add(message, node.id, line.id);
        }
        break;
      case 'choice':
        if (node.choices.length === 0) add('选择至少需要一个选项。', node.id);
        for (const option of node.choices) {
          unique(option.id, '选项', node.id);
          if (!option.text.trim()) add('选项文字不能为空。', node.id);
          if (option.condition) condition(option.condition, node.id);
        }
        if (node.choices.length && node.choices.every(c => c.condition)) add('所有选项都带条件，请确认始终有可用选项。', node.id, undefined, 'warning');
        break;
      case 'condition': condition(node.condition, node.id); break;
      case 'interaction':
        for (const hotspot of node.hotspots) {
          unique(hotspot.id, '互动区域', node.id);
          if (!hotspot.name.trim()) add('互动区域名称不能为空。', node.id);
          if (hotspot.x + hotspot.width > 1.001 || hotspot.y + hotspot.height > 1.001) add('互动区域超出了画面边界。', node.id);
          if (hotspot.characterId && !characters.has(hotspot.characterId)) add('互动区域关联的角色不存在。', node.id);
          if (hotspot.objectTarget?.kind === 'scene') {
            const problem = sceneInteractionTargetProblem(project, node.sceneId, hotspot.objectTarget);
            if (problem) add(`互动区域“${hotspot.name || hotspot.id}”${problem}`, node.id);
          } else if (hotspot.objectTarget) {
            interactionObjectTargets ??= new Set(projectStageObjects(project).map(object => stageObjectTargetKey(object.target)));
            if (!interactionObjectTargets.has(stageObjectTargetKey(hotspot.objectTarget))) add(`互动区域“${hotspot.name || hotspot.id}”绑定的舞台对象已不存在，请重新选择角色实例或视觉对象。`, node.id);
          }
          if (hotspot.condition) condition(hotspot.condition, node.id);
        }
        break;
      case 'minigame':
        if (node.template === 'preset') {
          try { gamePresetCall(project, node); }
          catch (error) { add(error instanceof Error ? error.message : String(error), node.id); }
        }
        if (node.template === 'password' && !node.password.length) add('密码锁的密码不能为空。', node.id);
        if (node.template === 'custom' && !node.minigameId) add('自定义小游戏需要绑定一个小游戏定义。', node.id);
        else if (node.template === 'custom' && !project.minigames?.some(game => game.id === node.minigameId)) add('自定义小游戏绑定的定义已不存在。', node.id);
        break;
      case 'chapterTitle':
        if (!node.title.trim()) add('章节标题不能为空。', node.id);
        if (node.backgroundId) asset(node.backgroundId, 'image', node.id);
        if (node.titleImageId) asset(node.titleImageId, 'image', node.id);
        if (node.soundId) asset(node.soundId, 'audio', node.id);
        break;
      case 'set': {
        if (node.when) condition(node.when, node.id);
        const v = variables.get(node.variableId);
        if (!v) add('修改状态节点引用的状态不存在。', node.id);
        else {
          variableValue(v, node.value, node.id);
          if (node.operation === 'add' && v.type !== 'number') add('只有数值状态支持增加。', node.id);
        }
        break;
      }
    }
  }
  if (project.ui.menuBackgroundId) asset(project.ui.menuBackgroundId, 'image');
  if (project.ui.hoverSoundId) asset(project.ui.hoverSoundId, 'audio'); if (project.ui.clickSoundId) asset(project.ui.clickSoundId, 'audio');
  if (project.ui.chapterTransition?.overlayId) asset(project.ui.chapterTransition.overlayId, 'image');
  if (project.ui.chapterTransition?.maskId) asset(project.ui.chapterTransition.maskId, 'image');
  if (project.ui.chapterTransition?.dissolveId) asset(project.ui.chapterTransition.dissolveId, 'image');
  if (project.ui.fontAssetId) asset(project.ui.fontAssetId, 'font');
  if (project.ui.continueIndicatorId) asset(project.ui.continueIndicatorId, 'image');
  for (const theme of [project.ui, ...(project.ui.instances ?? [])]) {
    for (const page of Object.values(theme.pages ?? {})) {
      if (page.backgroundId) asset(page.backgroundId, 'image');
      if (page.appearance?.fontAssetId) asset(page.appearance.fontAssetId, 'font');
      if (page.appearance?.hoverSoundId) asset(page.appearance.hoverSoundId, 'audio'); if (page.appearance?.clickSoundId) asset(page.appearance.clickSoundId, 'audio');
    }
  }
  for (const style of project.ui.flowStyles ?? []) {
    unique(style.id, style.name);
    for (const state of ['idle', 'hover', 'pressed', 'selected', 'disabled'] as const) if (style.skin?.[state]) asset(style.skin[state], 'image');
    if (style.style?.fontAssetId) asset(style.style.fontAssetId, 'font'); for (const part of style.style?.captionParts ?? []) if (part.fontAssetId) asset(part.fontAssetId, 'font');
  }
  for (const item of [...project.chapters, ...project.scenes, ...project.nodes]) if (item.flowchart?.styleId && !project.ui.flowStyles?.some(s => s.id === item.flowchart?.styleId)) add('流程图样式已不存在：' + item.name, project.nodes.some(n => n.id === item.id) ? item.id : undefined);
  const schemes = new Map<string | undefined, UiComponent[]>([[undefined, project.ui.components]]);
  for (const instance of project.ui.instances ?? []) schemes.set(instance.id, effectiveUiComponents({ ...project.ui, activeInstanceId: instance.id }));
  out.push(...uiInteractionDiagnostics(project, schemes));
  const interfaces = [...schemes.values(), ...project.ui.customPages.map(p => p.components)];
  for (const components of interfaces) for (const problem of uiHierarchyProblems(components)) add('界面子对象：' + problem.message);
  for (const components of interfaces) for (const problem of uiPageMediaProblems(components)) add(problem.message);
  // A repeated row is drawn by the game once per record; say why one could not be.
  for (const problem of new Set(interfaces.flatMap(components => components.flatMap(component => uiRepeatProblem(components, component) ?? [])))) add(problem);
  for (const problem of new Set(interfaces.flatMap(components => components.flatMap(component => uiRecordActionProblem(components, component) ?? [])))) add(problem);
  for (const problem of new Set(interfaces.flatMap(components => components.flatMap(component => uiRecordImageProblem(components, component) ?? [])))) add(problem);
  const clickEvents = new Map<string, { graph: BlueprintGraph; node: BlueprintNode }[]>();
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) if (node.type === 'eventClick' && typeof node.properties.componentId === 'string') {
    const source = node.properties.componentId, events = clickEvents.get(source);
    if (events) events.push({ graph, node }); else clickEvents.set(source, [{ graph, node }]);
  }
  const unboundClicks = (scoped: Project, components: UiComponent[], customPageId?: string) => {
    const unbound = new Set<UiComponent>(), mountedPages = new Set<UiComponent['page']>();
    const listClicks = new Set<string>();
    const buttons = new Set(components.filter(component => component.kind === 'button').map(component => component.id));
    for (const owner of components) for (const behavior of owner.scriptBehaviors ?? []) {
      const list = behavior.builtin?.list;
      if (!list || behavior.builtin?.type !== managedListTypes[list.kind] || managedUiListProblems(scoped, owner, list, components).length) continue;
      if (list.slots.activate) listClicks.add(list.slots.activate);
      if (!list.legacyWidgetId) for (const role of managedChromeControls(list.kind)) {
        const target = list.chrome[role];
        if (target && buttons.has(target)) listClicks.add(target);
      }
    }
    for (const component of components) {
      if (component.scriptBehaviors?.some(behavior => behavior.event === 'click')) mountedPages.add(component.page);
      if (component.kind !== 'button' || component.action || component.tableControl || component.events?.beforeClick || listClicks.has(component.id)) continue;
      if (component.recordAction && !uiRecordActionProblem(components, component)) continue;
      const steps = uiClickStepsMount(component);
      if (steps && steps.enabled !== false) continue;
      if (component.clickMode !== 'replace' && (component.events?.onClick || clickEvents.get(component.id)?.some(({ graph, node }) => uiGraphOnPage(scoped, graph, customPageId ?? 'ui:' + component.page) && uiEventInActiveInstance(scoped, node)))) continue;
      unbound.add(component);
    }
    if (mountedPages.size && unbound.size) {
      const pages = new Map<UiComponent['page'], UiComponent[]>();
      for (const candidate of unbound) if (mountedPages.has(candidate.page) && !pages.has(candidate.page)) pages.set(candidate.page, []);
      for (const component of components) pages.get(component.page)?.push(component);
      for (const peers of pages.values()) {
        const { entries } = uiBehaviorPageDispatch(scoped, peers);
        for (const component of peers) if (unbound.has(component) && entries.has(uiBehaviorDispatchKey('click', component.id))) unbound.delete(component);
      }
    }
    return unbound;
  };
  const missingClicks = new Map([...schemes].map(([instanceId, components]) => [instanceId, unboundClicks({ ...project, ui: { ...project.ui, activeInstanceId: instanceId } }, components)]));
  type UiOwner = Pick<NonNullable<Diagnostic['ui']>, 'instanceId' | 'customPageId'>;
  const namesByScope = new WeakMap<readonly UiComponent[], Map<string, string>>();
  const warnUnboundClick = (component: UiComponent, components: readonly UiComponent[], owner: UiOwner) => {
    let subject = `按钮“${component.name || component.text || component.id}”`;
    if (component.objectId) {
      let names = namesByScope.get(components);
      if (!names) { names = new Map(components.filter(peer => peer.objectRoot).map(peer => [peer.page + ':' + peer.id, componentName(peer)])); namesByScope.set(components, names); }
      subject = `对象“${names.get(component.page + ':' + component.objectId) ?? component.objectId}”的组件“${component.name || '点击交互'}”`;
    }
    out.push({ severity: 'warning', code: 'ui.button.unbound', message: `${subject}尚未绑定点击行为。`, ui: { page: component.page, componentId: component.id, ...owner },
      help: '点击“定位控件”，选择“点击动作”或指定“点击事件蓝图”。也可使用“点击控件时”节点，或在同页自定义组件实例的“定义与触发设置”中把此控件设为“点击”的事件来源。仅需悬停或按下反馈时可以保留现状，这条提示不阻止试玩。' });
  };
  const uiComponent = (c: UiComponent, owner: UiOwner, components: UiComponent[], unbound: ReadonlySet<UiComponent>, roles?: ReadonlySet<BuiltinUiPage>) => {
    const firstIssue = out.length;
    const layoutProblem = uiLayoutProblem(c);
    if (layoutProblem) out.push({ severity: 'error', code: 'ui.layout.version', message: layoutProblem, help: '定位控件后打开“通用布局、容器与滚动”，明确恢复默认布局；旧数据会保留，操作可以撤销。' });
    const authored = managedListValidationComponent(c);
    const complete = owner.customPageId ? uiCustomComponentSchema.safeParse(authored) : uiComponentSchema.safeParse(authored);
    if (!complete.success) for (const issue of complete.error.issues) if (issue.code === 'custom') add(issue.message);
    if (complete.success && roles) for (const issue of uiComponentPageProblems(authored, roles)) add(issue.message);
    if (c.transformInput) {
      const problem = uiTransformInputProblem(project, owner.customPageId ?? 'ui:' + c.page, c.transformInput, c, components);
      if (problem) out.push({ severity: 'error', code: 'ui.transform-input.source', message: `对象「${componentName(c)}」：${problem}`, help: '打开对象的「位置与大小」，调整整卡来源及修改器，或解除关联。' });
    }
    if (c.confirmBeforeClick) {
      const problem = confirmationCallProblem(project, c.confirmBeforeClick.pageId ?? defaultConfirmationPageId, c.confirmBeforeClick.inputs);
      if (problem) out.push({ severity: 'error', code: 'ui.confirmation.button', message: `按钮「${componentName(c)}」的二次确认：${problem}`, help: '打开「点击交互 → 执行前二次确认」，重新选择确认框或修改传入值。' });
    }
    if (c.newGame) for (const problem of c.kind !== 'button' || c.action !== 'start' ? ['新游戏配置只能用于开始新游戏按钮。'] : newGameProblems(project, c.newGame)) out.push({ severity: 'error', code: 'ui.new-game', message: `按钮「${componentName(c)}」：${problem}` });
    if (c.kind === 'image') {
      if (c.assetId) asset(c.assetId, 'image');
    }
    if (c.kind === 'video') { if (c.assetId) asset(c.assetId, 'video'); else if (!uiAssetBinding(project, c) && !uiControllerPageInputs(c)?.video) add('界面视频组件尚未选择素材。'); }
    if (c.kind === 'spine') {
      const speedProblem = uiSpineSpeedProblem(c.spine?.speed ?? 1);
      if (speedProblem) add(speedProblem);
      if (!c.assetId) add('骨骼动画组件尚未选择素材。'); else asset(c.assetId, 'spine');
      const data = assets.get(c.assetId ?? '')?.spine;
      if (c.spine?.animation && data && !data.animations.some(animation => animation.name === c.spine?.animation)) add(`骨骼素材没有动画“${c.spine.animation}”。`);
      if (c.spine?.skin && data && !data.skins.includes(c.spine.skin)) add(`骨骼素材没有皮肤“${c.spine.skin}”。`);
    }
    if (c.posterId) asset(c.posterId, 'image');
    if (c.hoverSoundId) asset(c.hoverSoundId, 'audio');
    if (c.clickSoundId) asset(c.clickSoundId, 'audio');
    for (const skin of [c.skin, c.slider?.thumb, c.selector?.itemSkin, c.list?.voiceReplaySkin, c.list?.voiceFavoriteSkin, c.list?.pageSkin, c.list?.flowEndSkin, c.list?.flowChapterSkin, c.list?.flowScrollbar?.thumb, c.list?.historyScrollbar?.thumb, c.list?.slotActionSkin, c.list?.slotSaveSkin, c.list?.autoSlotSkin, c.list?.numberSkin]) for (const state of ['idle', 'hover', 'pressed', 'selected', 'disabled'] as const) if (skin?.[state]) asset(skin[state], 'image');
    for (const id of [c.slider?.trackId, c.slider?.fillId, c.selector?.popupBackgroundId, c.selector?.arrowId]) if (id) asset(id, 'image');
    if (c.preferenceCharacterId && !characters.has(c.preferenceCharacterId)) add('玩家设置引用的配音角色不存在。');
    if (c.parameterId && !variables.has(c.parameterId)) add('控件绑定的参数已不存在，请在组件设置中重新选择。');
    for (const [property, control] of Object.entries(c.propertyControls ?? {})) if (!control.stack) {
      const problem = uiPropertyControlProblem(project, c, property, control);
      if (problem) out.push({ severity: 'error', code: 'ui.property-control.source', message: problem, help: '右键属性名称，重新选择关联参数或恢复默认设置；原默认值与关联记录均已保留。' });
    }
    { const problem = uiAssetBindingProblem(project, c); if (problem) add(problem); }
    if (c.parameterId && variables.get(c.parameterId)?.type === 'asset') add(`设置控件不能绑定${parameterTypeName(variables.get(c.parameterId)!)}参数“${variables.get(c.parameterId)!.name}”，请在组件设置中重新选择。`);
    if (c.controlRange || ['preference', 'preferenceChoice'].includes(c.kind)) {
      const effective = c.propertyControls ? uiPropertyControlDesignSnapshot(project, c).component : c;
      const control = uiControlDefinition(project, effective);
      const range = effective.controlRange ?? control?.range;
      const rangeProblem = c.controlRange && (!control || control.type !== 'number') ? '范围覆盖只适用于已绑定的数值控件。' : range ? uiControlRangeProblem(control, range) : undefined;
      if (rangeProblem) add(rangeProblem);
      if (control?.choice && effective.parameterId && effective.selector?.optionsSource === 'component' && control.options.some(option => typeof option.value !== control.type)) add('组件选项的值与关联参数类型不匹配，请修改选项或改为跟随参数。');
    }
    if (c.style?.fontAssetId) asset(c.style.fontAssetId, 'font'); for (const part of c.style?.captionParts ?? []) if (part.fontAssetId) asset(part.fontAssetId, 'font');
    if (c.list?.lockedAssetId) asset(c.list.lockedAssetId, 'image');
    if (c.list?.pageFontAssetId) asset(c.list.pageFontAssetId, 'font');
    for (const style of Object.values(c.list?.textStyles ?? {})) if (style?.fontAssetId) asset(style.fontAssetId, 'font');
    if (c.list?.emptyAssetId) asset(c.list.emptyAssetId, 'image');
    if (c.list?.hoverOverlayId) asset(c.list.hoverOverlayId, 'image');
    if (c.list?.thumbnailFrame?.assetId) asset(c.list.thumbnailFrame.assetId, 'image');
    if (c.list?.flowLineAssetId) asset(c.list.flowLineAssetId, 'image');
    if (c.list?.flowVerticalLineAssetId) asset(c.list.flowVerticalLineAssetId, 'image');
    if (c.list?.flowCurrentMarker) asset(c.list.flowCurrentMarker.assetId, 'image');
    if (c.list?.flowScrollbar?.trackId) asset(c.list.flowScrollbar.trackId, 'image');
    if (c.list?.historyScrollbar?.trackId) asset(c.list.historyScrollbar.trackId, 'image');
    for (const id of c.list?.assetIds ?? []) asset(id, ['musicTrackList', 'voiceCollection'].includes(c.kind) ? 'audio' : 'image');
    for (const group of c.list?.galleryGroups ?? []) {
      if (group.thumbnailAssetId) asset(group.thumbnailAssetId, 'image');
      for (const id of group.assetIds) asset(id, 'image');
      if (group.unlockWhen) condition(group.unlockWhen);
      for (const [id, test] of Object.entries(group.variantUnlockWhen ?? {})) { asset(id, 'image'); condition(test); if (!group.assetIds.includes(id)) add('分镜解锁条件引用的图片不在该图鉴分组中。'); }
      if (!group.assetIds.length) out.push({ severity: 'warning', code: 'ui.gallery.emptyGroup', message: `图鉴分组“${group.name}”还没有分镜。` });
    }
    for (const [id, test] of Object.entries(c.list?.galleryUnlockWhen ?? {})) { asset(id, 'image'); condition(test); }
    if (c.visibleWhen) condition(c.visibleWhen);
    if (c.enabledWhen) condition(c.enabledWhen);
    if (c.selectedWhen) condition(c.selectedWhen);
    if (unbound.has(c)) warnUnboundClick(c, components, owner);
    if (c.action === 'blueprint' && c.blueprintId && !projectGraphs(project)?.some(graph => graph.id === c.blueprintId)) add('界面按钮调用的蓝图不存在。');
    if (c.events?.onClick && !projectGraphs(project)?.some(graph => graph.id === c.events?.onClick)) add('界面组件的点击事件蓝图不存在。');
    if (c.events?.beforeClick && !projectGraphs(project)?.some(graph => graph.id === c.events?.beforeClick)) add('界面组件接入的页面入口蓝图不存在。');
    if (c.events?.onShow && !projectGraphs(project)?.some(graph => graph.id === c.events?.onShow)) add('界面组件的显示事件蓝图不存在。');
    if (c.action?.startsWith('minigame') && c.page !== 'custom') add('结束小游戏动作只能用于自定义交互页面。');
    for (let index = firstIssue; index < out.length; index++) {
      out[index].ui = { page: c.page, componentId: c.id, ...owner };
      out[index].help ??= '点击“定位控件”打开所属页面，在选中控件的属性中检查提示提到的素材、状态条件或事件蓝图。';
    }
  };
  for (const c of project.ui.components) {
    unique(c.id, '界面组件');
    if (c.page === 'custom') add('自定义页面组件必须保存在具体的自定义页面中。');
    uiComponent(c, {}, project.ui.components, missingClicks.get(undefined)!);
  }
  for (const instance of project.ui.instances ?? []) {
    unique(instance.id, `界面实例 ${instance.name}`);
    if (instance.blueprintId && !projectGraphs(project)?.some(graph => graph.id === instance.blueprintId)) add(`界面实例“${instance.name}”绑定的蓝图不存在。`);
    if (instance.baseUiId && !project.ui.instances?.some(base => base.id === instance.baseUiId)) add(`界面实例“${instance.name}”继承的实例不存在。`);
    if (instance.baseUiId) {
      const chain = new Set<string>([instance.id]);
      let current = instance.baseUiId;
      while (current) {
        if (chain.has(current)) { add(`界面实例“${instance.name}”存在循环继承。`); break; }
        chain.add(current);
        current = project.ui.instances?.find(item => item.id === current)?.baseUiId ?? '';
      }
    }
    const inherited = schemes.get(instance.baseUiId) ?? project.ui.components;
    const components = schemes.get(instance.id)!, unbound = missingClicks.get(instance.id)!, inheritedUnbound = missingClicks.get(instance.baseUiId) ?? missingClicks.get(undefined)!;
    const members = new Set<string>();
    for (const component of instance.components) {
      if (members.has(component.id)) add(`界面实例“${instance.name}”内的组件标识重复。`);
      members.add(component.id);
      if (!inherited.some(item => item.id === component.id)) unique(component.id, `界面实例 ${instance.name} / 组件`);
      uiComponent(component, { instanceId: instance.id }, components, unbound);
      if (component.page === 'custom') add(`界面实例“${instance.name}”不能包含自定义页面组件。`);
    }
    for (const component of unbound) if (!members.has(component.id) && !inheritedUnbound.has(component)) warnUnboundClick(component, components, { instanceId: instance.id });
  }
  for (const page of project.ui.customPages ?? []) {
    unique(page.id, `自定义页面 ${page.name}`);
    const motionProblem = dialogMotionWindowProblem(page.dialogMotion, page.components);
    if (motionProblem) out.push({ severity: 'error', code: 'ui.confirmation.motion-window', message: motionProblem, ui: { page: 'custom', customPageId: page.id } });
    if (page.backgroundId) asset(page.backgroundId, 'image');
    if (page.appearance?.fontAssetId) asset(page.appearance.fontAssetId, 'font');
    if (page.appearance?.hoverSoundId) asset(page.appearance.hoverSoundId, 'audio'); if (page.appearance?.clickSoundId) asset(page.appearance.clickSoundId, 'audio');
    if (page.onShowBlueprintId && !projectGraphs(project)?.some(graph => graph.id === page.onShowBlueprintId)) add(`自定义页面“${page.name}”的显示事件蓝图不存在。`);
    const unbound = unboundClicks(project, page.components, page.id);
    const roles = new Set(componentSystemRoles(page.components, true));
    for (const component of page.components) {
      unique(component.id, `自定义页面 ${page.name} / 组件`);
      if (component.page !== 'custom') add(`自定义页面“${page.name}”包含了错误页面类型的组件。`);
      uiComponent(component, { customPageId: page.id }, page.components, unbound, roles);
    }
    const eventBlueprintIds = [page.onShowBlueprintId, ...page.components.flatMap(component => [component.blueprintId, component.events?.beforeClick, component.events?.onClick, component.events?.onShow])].filter((id): id is string => !!id);
    const hasBlueprintExit = eventBlueprintIds.some(id => projectGraphs(project)?.find(graph => graph.id === id)?.nodes.some(node => node.type === 'finishMinigame')) || projectGraphs(project).some(graph => graph.nodes.some(node => node.type === 'closeUiPage' && node.properties.pageId === page.id));
    const hasDirectExit = page.components.some(component => ['minigameSuccess', 'minigameFailure', 'minigameCancel'].includes(component.action ?? ''));
    if (!hasDirectExit && !hasBlueprintExit && project.minigames.some(game => game.uiPageId === page.id)) add(`小游戏页面“${page.name}”没有结束按钮或关闭界面节点；可添加关闭操作。`, undefined, undefined, 'warning');
  }
  for (const { component, message } of audioSourceProblems(project)) {
    const customPageId = project.ui.customPages.find(page => page.components.some(peer => peer.id === component.id))?.id;
    out.push({ severity: 'error', message, ui: { page: component.page, componentId: component.id, customPageId } });
  }
  for (const { ui, message } of uiPageMediaAssetProblems(project)) {
    out.push({ severity: 'error', message, ui, help: '点击“定位控件”打开所属页面，在选中组件的属性中检查提示提到的素材。' });
  }
  for (const preset of project.gamePresets ?? []) {
    unique(preset.id, `玩法预设 ${preset.name}`);
    const problem = gamePresetEditorPageProblem(project, preset) ?? gamePresetProblem(project, preset);
    if (problem) add(`玩法预设“${preset.name}”：${problem}`);
  }
  for (const page of project.editorPages ?? []) {
    unique(page.id, `编辑页 ${page.name}`);
    const problem = editorPageProblem(project, page);
    if (problem) add(`编辑页“${page.name}”：${problem}`);
  }
  for (const game of project.minigames ?? []) {
    unique(game.id, `小游戏 ${game.name}`);
    if (!project.ui.customPages?.some(page => page.id === game.uiPageId)) add(`小游戏“${game.name}”绑定的自定义页面不存在。`);
    if (game.mode === 'blueprint') {
      const graph = projectGraphs(project)?.find(item => item.id === game.blueprintId);
      if (!graph) add(`小游戏“${game.name}”绑定的逻辑蓝图不存在。`);
      else if (graph.kind !== 'minigame') add(`小游戏“${game.name}”应绑定“小游戏逻辑”用途的蓝图。`);
    }
  }
  out.push(...stageObjectProblems(project, { retiredScriptsReported: true }));
  if (project.ui.activeInstanceId && !project.ui.instances?.some(instance => instance.id === project.ui.activeInstanceId)) add('当前界面实例不存在。');
  for (const instanceId of [undefined, ...(project.ui.instances ?? []).map(instance => instance.id)]) {
    const scoped = { ...project, ui: { ...project.ui, activeInstanceId: instanceId } };
    out.push(...stageViewportProblems(scoped));
    const motionProblem = dialogMotionWindowProblem(effectiveUiTheme(scoped.ui).pages?.messageBox?.dialogMotion, (schemes.get(instanceId) ?? []).filter(component => component.page === 'messageBox'));
    if (motionProblem) out.push({ severity: 'error', code: 'ui.confirmation.motion-window', message: motionProblem, ui: { page: 'messageBox', instanceId } });
  }
  out.push(...systemConfirmationProblems(project));
  const effectiveUi = effectiveUiTheme(project.ui);
  const effectiveComponents = effectiveUiComponents(project.ui);
  if (effectiveUi.fontAssetId) asset(effectiveUi.fontAssetId, 'font');
  if (effectiveUi.hoverSoundId) asset(effectiveUi.hoverSoundId, 'audio'); if (effectiveUi.clickSoundId) asset(effectiveUi.clickSoundId, 'audio');
  if (effectiveUi.continueIndicatorId) asset(effectiveUi.continueIndicatorId, 'image');
  const customPageEnabled = (page: UiComponent['page']) => !effectiveUi.disabledPages?.includes(page) && effectiveUi.pages?.[page]?.layout === 'custom';
  if (customPageEnabled('say') && !effectiveComponents.some(c => c.page === 'say' && c.binding === 'dialogue')) add('自定义对话页需要“当前对白”文字组件。请在对话控制器中把“当前对白”槽位接到同页的文字组件。');
  if (customPageEnabled('choice')) {
    const choices = effectiveComponents.filter(component => component.page === 'choice');
    const interactive = choices.some(component => component.kind === 'choiceList') || choices.some(row => row.repeat?.source === 'choices' && !uiRepeatProblem(choices, row)
      && uiRepeatParts(choices, row).some(component => component.kind === 'button' && component.recordAction === 'activate' && !uiRecordActionProblem(choices, component)));
    if (!interactive) add('自定义选项页需要“选项列表”组件，或包含“本行操作”按钮的完整“当前选项”重复列表。');
  }
  if (customPageEnabled('messageBox') && !project.ui.pageInterfaces?.['ui:messageBox']?.confirmationAdapter) {
    const messages = effectiveComponents.filter(c => c.page === 'messageBox');
    if (!messages.some(component => confirmationMessageReceiver(component, 'ui:messageBox'))) add('自定义确认对话框需要提示文字。请把文字来源设为本页输入“提示文字”或动态文字“本次弹窗提示”。');
    if (!messages.some(component => component.action === 'confirmYes')) add('自定义确认对话框需要确认按钮。请为按钮添加“返回弹窗结果：确认”操作。');
  }
  const reachable = new Set<string>();
  const pending = [project.entryId, ...(project.schemaVersion >= storyEntryProjectFormat ? uiStoryPlaybackEntryIds(project) : [])];
  while (pending.length) {
    const current = pending.pop()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    const node = nodes.get(current);
    if (node) for (const edge of targets(node)) if (edge.target) pending.push(edge.target);
    if (node?.kind === 'passage') for (const line of node.lines) for (const performance of line.actions) {
      if (performance.kind === 'linePerformance') for (const cue of performance.cues) if (cue.action.kind === 'storyCue' && cue.action.command.operation === 'route') pending.push(cue.action.command.targetId);
    }
  }
  const structuralLinks = new Set<string>();
  for (const node of project.nodes) {
    if (node.kind === 'start' && node.textHeading === false && node.next && reachable.has(node.next) && !node.transitions) structuralLinks.add(node.id);
    if (node.kind !== 'condition' || !node.textBlock || !reachable.has(node.id)) continue;
    const end = nodes.get(node.textBlock.endId);
    if (end?.kind === 'passage' && end.textHeading === false && !end.lines.length && !end.transitions) structuralLinks.add(end.id);
    for (const branch of node.textBlock.branches) {
      const tail = nodes.get(branch.tailId);
      if (tail?.kind === 'jump' && tail.textHeading === false && tail.target === node.textBlock.endId && !tail.sceneTransition && !tail.transitions) structuralLinks.add(tail.id);
    }
  }
  if (nodes.has(project.entryId)) for (const node of project.nodes) if (!reachable.has(node.id) && !structuralLinks.has(node.id)) out.push({
    severity: 'warning', code: 'unreachable-node', nodeId: node.id,
    message: `从故事入口无法到达“${node.name}”。`,
    help: `当前故事入口是“${nodes.get(project.entryId)!.name}”。沿现有剧情连接无法走到这里。请检查前一段的 @跳转、选项去向或蓝图连线，也可以在作品设置中更换故事入口。备用内容可以保留；这条提醒不阻止试玩。`,
  });

  // Only unconditional, noninteractive cycles are certainly nonterminating.
  const instantaneous = new Set(project.nodes.filter(node => !['condition', 'choice', 'interaction', 'exploration', 'minigame', 'end', 'return'].includes(node.kind)
    && !(node.kind === 'passage' && node.lines.some(line => line.text.trim() || line.actions.some(action => action.kind === 'pause' && action.seconds > 0))))
    .map(node => node.id));
  const indegree = new Map([...instantaneous].map(id => [id, 0]));
  for (const id of instantaneous) for (const edge of targets(nodes.get(id)!)) if (edge.target && instantaneous.has(edge.target)) indegree.set(edge.target, indegree.get(edge.target)! + 1);
  const ready = [...instantaneous].filter(id => indegree.get(id) === 0);
  while (ready.length) {
    const id = ready.pop()!;
    instantaneous.delete(id);
    for (const edge of targets(nodes.get(id)!)) if (edge.target && instantaneous.has(edge.target)) {
      const count = indegree.get(edge.target)! - 1;
      indegree.set(edge.target, count);
      if (!count) ready.push(edge.target);
    }
  }
  for (const id of instantaneous) add('存在没有等待或退出条件的循环，请连接到对白、选择或条件判断。', id);
  return out;
}
