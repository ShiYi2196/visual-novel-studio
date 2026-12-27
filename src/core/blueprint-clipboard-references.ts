import type { BlueprintFragment } from './blueprint-clipboard';
import { blueprintInputValue, blueprintScreens, blueprintTypeNames } from './blueprint';
import { actorMotionPhaseLabels, parseActorMotionSelection, type ActorMotionPhase } from './actor-motion';
import { blueprintActorExpression } from './blueprint-actor-inputs';
import { blueprintAssetKindNames, blueprintAssetNodeKind } from './blueprint-asset-node';
import { isUiObjectBlueprintNode } from './blueprint-ui-object-nodes';
import { uiBlueprintObjectProblems } from './ui-blueprint-object-reference';
import { rawSavedBlueprintAction } from './blueprint-authoring';
import { reviewBlueprintComponentReferences } from './blueprint-clipboard-component-references';
import { blueprintMinigameHosts } from './blueprint-minigame-hosts';
import { blueprintStatePageId, blueprintStateScope, blueprintStateVariable } from './blueprint-state';
import { isBlueprintModuleReference } from './blueprint-tasks';
import { characterDisplayPreset, characterFramingPreset } from './character-presets';
import { declaredUiComponents, effectiveCharacter, type BlueprintGraph, type BlueprintLink, type BlueprintNode, type BlueprintPin, type Project, type UiComponent } from './model';
import { isTimelineResource, projectGraphs } from './project-resources';
import { projectStageObjects } from './stage-object-projection';
import { stageObjectId, stageObjectNodeTypes } from './stage-object-schema';
import { uiPageComponents } from './ui-logic';
import { isUiPageInterfaceNode, uiPageInterface, uiPageNodeContractId, uiPageNodePins } from './ui-page-interface';
import { uiPages } from './ui-pages';
import { builtinUiPageId } from './ui-page-catalog';
import { confirmationPageProblem, defaultConfirmationPageId } from './ui-confirmation';
import { builtinUiAnimationPresets, findUiAnimationPreset } from './ui-animation-presets';
import { uiAnimationMatchesGraph } from './ui-animation-clips';
import { audioSourceNodeTypes } from './audio-source-schema';
import { gameRuntimeAudioSource } from './game-runtime';
import { uiStoryPlaybackProblems, uiStoryPlaybackTarget } from './ui-story-playback-target';
import { newGameNodeOptions, newGameProblems } from './new-game';
import { storyEntryTarget } from './story-entry';

const byId = <Item extends { id: string }>(items: readonly Item[]) => new Map(items.map(item => [item.id, item]));
const scopeNames = { project: '作品变量', player: '本机变量', call: '调用局部变量', page: '页面变量' } as const;
const short = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 120);
const minigameNodes = new Set<BlueprintNode['type']>(['finishMinigame', 'getMinigameValue', 'setMinigameValue', ...stageObjectNodeTypes]);

function eventKey(node: BlueprintNode, graph: BlueprintGraph) {
  if (!node.type.startsWith('event') || node.type === 'event') return;
  const properties = node.properties;
  return JSON.stringify([node.type, properties.componentId, properties.pageId || graph.uiPageId, properties.uiInstanceId || graph.uiInstanceId,
    properties.trigger, properties.phase, properties.key, properties.interval, properties.repeat, node.type === 'eventComponentMessage' ? properties.message : undefined]);
}

type ReviewedVariables = { grouped?: ReadonlySet<string>; mappedPages?: ReadonlySet<string>; componentNodes?: ReadonlySet<string> };

function inspectReferences(project: Project, graph: BlueprintGraph, nodes: readonly BlueprintNode[], links: readonly BlueprintLink[], fragment?: BlueprintFragment, reviewed?: ReviewedVariables) {
  const foreign = !!fragment && project.id !== fragment.source.projectId;
  const otherGraph = !!fragment && (foreign || graph.id !== fragment.source.graphId);
  const otherPage = !!fragment && fragment.source.pageId !== graph.uiPageId;
  const names: Record<string, string> = {}, warnings = new Set<string>();
  const graphs = byId(projectGraphs(project)), assets = byId(project.assets), pages = byId(uiPages(project));
  const source = fragment && !foreign ? graphs.get(fragment.source.graphId) : undefined;
  const otherScheme = !!source?.uiPageId?.startsWith('ui:') && (source.uiInstanceId ?? project.ui.activeInstanceId) !== (graph.uiInstanceId ?? project.ui.activeInstanceId);
  const changedContext = foreign || otherPage || otherScheme || !!source && source.kind !== graph.kind;
  const characters = byId(project.characters), scenes = byId(project.scenes), effects = byId(project.effects);
  const wired = new Set(links.map(link => link.toNodeId + ':' + link.toPinId));
  const importedGraph = fragment ? { ...graph, nodes: fragment.nodes, links: fragment.links } : undefined;
  const events = new Set(fragment ? graph.nodes.map(node => eventKey(node, graph)).filter(Boolean) : []);
  let components: Map<string, UiComponent> | undefined, allComponents: Map<string, UiComponent> | undefined;
  let stageObjects: Map<string, { name: string }> | undefined, targetGames: Project['minigames'] | undefined, differentGames: boolean | undefined;
  const games = () => targetGames ??= blueprintMinigameHosts(project, graph);
  const gameContextChanged = () => {
    if (!otherGraph || foreign) return foreign || changedContext;
    if (differentGames !== undefined) return differentGames;
    const previous = source ? blueprintMinigameHosts(project, source) : [], next = games();
    return differentGames = !previous.length || previous.length !== next.length || previous.some(game => !next.includes(game));
  };
  const graphComponents = () => {
    if (!components) {
      const scoped = graph.uiInstanceId ? { ...project, ui: { ...project.ui, activeInstanceId: graph.uiInstanceId === 'base' ? undefined : graph.uiInstanceId } } : project;
      components = byId(graph.uiPageId ? uiPageComponents(scoped, graph.uiPageId) : declaredUiComponents(project));
    }
    return components;
  };

  for (const node of nodes) {
    const properties = node.properties;
    const wiredTo = (pin: string) => wired.has(node.id + ':' + pin);
    const warn = (message: string) => { if (fragment) warnings.add(`「${node.name}」：${message}`); };
    const reference = (field: string, label: string, id: unknown, item: { name?: string } | undefined, changed = foreign) => {
      if (typeof id !== 'string' || !id) return;
      const key = node.id + ':' + field;
      const local = item?.name && short(item.name);
      if (!fragment) {
        if (local && local !== id) names[key] = /^(?:[a-z]:[\\/]|[\\/])/i.test(local) ? local.split(/[\\/]/).at(-1) || short(id) : local;
        return;
      }
      const source = fragment.referenceNames?.[key];
      const display = source ? `「${short(source)}」(${short(id)})` : `「${short(id)}」`;
      if (!item) warn(`${label}${display}在目标中不存在，请重新指定。`);
      else if (changed) warn(`${label}${display}在目标中对应「${local || short(id)}」，请确认是要使用的对象。`);
    };
    const asset = (field: string, id: unknown, kind?: keyof typeof blueprintAssetKindNames) => {
      if (typeof id !== 'string' || !id) return;
      const item = assets.get(id);
      reference(field, kind ? blueprintAssetKindNames[kind] : '素材', id, item);
      if (kind && item && item.kind !== kind) warn(`素材「${short(item.name)}」不是所需的${blueprintAssetKindNames[kind]}，请更换。`);
    };
    const stageObject = (field: string, id: unknown) => {
      if (typeof id !== 'string' || !id) return;
      stageObjects ??= new Map(projectStageObjects(project).map(object => [object.id, { name: object.label }]));
      const object = stageObjects.get(id);
      reference(field, '舞台对象', id, object);
      if (!fragment || !object) return;
      const missing = games().filter(game => !game.stageObjects?.some(mount => stageObjectId(mount.target) === id));
      if (missing.length) warn(`目标小游戏「${short(missing[0].name)}」${missing.length > 1 ? `等 ${missing.length} 项` : ''}未配置舞台对象「${short(object.name)}」(${short(id)})，请先添加对象或重新指定。`);
    };
    const page = (field: string, id: unknown, usage: 'page' | 'menu' | 'value' = 'page') => {
      if (typeof id !== 'string' || !id) return;
      const item = pages.get(id) ?? (usage === 'value' && node.type === 'confirmMessage' ? pages.get(builtinUiPageId(id) ?? id) : undefined);
      if (Object.hasOwn(blueprintScreens, id) && (usage === 'menu' || usage === 'value' && !item && !fragment?.referenceNames?.[node.id + ':' + field])) return;
      reference(field, '页面', id, item, foreign && !item?.template);
      if (item?.disabled && !(node.type === 'confirmMessage' && field === 'page' && id === defaultConfirmationPageId)) warn(`页面「${item.name}」已在目标工程停用。`);
    };
    const module = (field: string, id: unknown) => {
      if (typeof id !== 'string' || !id) return;
      const item = graphs.get(id);
      reference(field, item ? isTimelineResource(item) ? '时间轴' : '蓝图' : '蓝图或时间轴', id, item);
      if (id === graph.id) warn('粘贴后将调用当前蓝图自身，请更换调用目标。');
    };
    const actorMotion = (field: string, phase: ActorMotionPhase | undefined, id: unknown, characterId: unknown) => {
      const label = phase ? actorMotionPhaseLabels[phase] : '角色动画';
      try {
        const call = parseActorMotionSelection(id);
        if (!call) return;
        const character = typeof characterId === 'string' && characterId ? effectiveCharacter(project, characterId) : undefined;
        if (!character && !characterId) {
          if (changedContext) warn(`${label}「${call.id}」取决于实际角色，请核对目标中的动画。`);
          return;
        }
        const definition = character?.actorMotions?.find(motion => motion.id === call.id);
        // Unqualified legacy references always came from the requested phase. Qualify
        // only new cross-phase or universal references; send a display name, never curves.
        const sourcePhase = fragment && phase ? (['enter', 'exit', 'any'] as const).find(origin => Object.hasOwn(fragment.referenceNames ?? {}, `${node.id}:${field}:${origin}`)) ?? phase : definition?.phase;
        const nameField = phase && sourcePhase && phase !== sourcePhase ? `${field}:${sourcePhase}` : field;
        if (foreign && phase && definition && sourcePhase !== definition.phase && !call.blend && (sourcePhase === phase || definition.phase === phase)) {
          const sourceName = fragment.referenceNames?.[`${node.id}:${nameField}`] ?? call.id;
          warn(`${label}「${short(sourceName)}」(${short(call.id)}) 在目标角色中不存在相同用途声明的预设；同标识的「${short(definition.name)}」仍可选用，${phase === 'enter' ? '但角色已在场时是否重播会改变' : '请确认用于本次离场'}。`);
        } else {
          reference(nameField, label, call.id, definition);
          if (!fragment && nameField !== field && definition) names[`${node.id}:${nameField}`] ??= call.id;
        }
      } catch { warn(`${label}配置无法读取，请重新选择。`); }
    };
    const typed = (pin: BlueprintPin, id: unknown) => {
      if (typeof id !== 'string' || !id) return;
      const field = 'pin_' + pin.id;
      if (pin.dataType === 'asset') {
        const kind = blueprintAssetNodeKind(node) ?? (node.type === 'showBackground' ? 'image' : ['playSound', 'playMusic', 'playAudio'].includes(node.type) ? 'audio'
          : node.type === 'setVariable' && pin.id === 'value' && fragment && fragment.version !== 1 ? fragment.assetVariableKinds?.[node.id] : undefined);
        asset(field, id, kind);
      } else if (pin.dataType === 'character') reference(field, '角色', id, characters.get(id));
      else if (pin.dataType === 'scene') reference(field, '场景', id, scenes.get(id));
      else if (pin.dataType === 'story' && node.type !== 'playStory') reference(field, '剧情位置', id, uiStoryPlaybackTarget(project, id));
      else if (pin.dataType === 'stageObject') stageObject(field, id);
      else if (pin.dataType === 'ui') { if (pin.id !== 'pageId' || !reviewed?.mappedPages?.has(node.id)) page(field, id, node.type === 'uiAction' && pin.id === 'screen' ? 'menu' : pin.id === 'pageId' ? 'page' : 'value'); }
      else if (pin.dataType === 'component') {
        if (pin.id === 'componentId' && audioSourceNodeTypes.some(type => type === node.type)) {
          const persistent = gameRuntimeAudioSource(project, id);
          const local = graphComponents().get(id);
          reference(field, '音频组件', id, persistent ?? (local?.audioSource ? local : undefined), foreign || !persistent && (otherPage || otherScheme));
          return;
        }
        const confirmationArgument = node.type === 'confirmMessage' && pin.id.startsWith('arg_');
        const controls = confirmationArgument ? allComponents ??= byId(declaredUiComponents(project)) : graphComponents();
        reference(field, !confirmationArgument && graph.uiPageId ? '当前页面和方案中的控件' : '控件', id, controls.get(id), foreign || !confirmationArgument && (otherPage || otherScheme));
      }
    };
    const sourcePins = !fragment && node.type === 'confirmMessage' ? uiPageNodePins(project, graph, node) ?? node.pins : node.pins;
    for (const pin of sourcePins) {
      if (pin.direction === 'input' && !wiredTo(pin.id) || node.type === 'literal' && pin.direction === 'output') typed(pin, properties[pin.id] ?? pin.defaultValue);
    }
    if (node.type === 'getStageObject') stageObject('stageObjectId', properties.stageObjectId);
    if (node.type === 'playStory') {
      const entry = storyEntryTarget(properties);
      if (entry?.kind === 'chapter') reference('chapterId', '剧情章节', entry.id, project.chapters.find(chapter => chapter.id === entry.id));
      else if (entry?.kind === 'scene') reference('sceneId', '剧情小章节', entry.id, scenes.get(entry.id));
      else if (!wiredTo('nodeId')) reference('storyPassage', '剧情段落', properties.nodeId, uiStoryPlaybackTarget(project, properties.nodeId));
      if (properties.dialoguePageId !== undefined) page('storyDialogue', properties.dialoguePageId);
      if (fragment) {
        for (const issue of uiStoryPlaybackProblems(project, properties, wiredTo('nodeId'))) warn(issue.message);
        if (foreign) warn('剧情正文和对白页面不会随蓝图片段复制；请核对目标作品中的段落引用与对白页面。');
      }
    }
    if (node.type === 'startGame') {
      const options = newGameNodeOptions(node), entry = options.target;
      module('initializer', options.graphId);
      if (entry) reference('startTarget', '新游戏剧情入口', entry.id, entry.kind === 'chapter' ? project.chapters.find(chapter => chapter.id === entry.id) : entry.kind === 'scene' ? scenes.get(entry.id) : uiStoryPlaybackTarget(project, entry.id));
      if (fragment) for (const issue of newGameProblems(project, options, new Set(node.pins.filter(pin => wiredTo(pin.id) && pin.id.startsWith('arg_')).map(pin => pin.id.slice(4))))) warn(issue);
    }
    if (isUiObjectBlueprintNode(node.type)) {
      const root = node.type === 'getUiObject', field = root ? 'objectId' : 'memberId', id = properties[field];
      reference(field, root ? '界面对象' : '实挂组件', id, graphComponents().get(String(id)), changedContext);
      if (importedGraph) for (const issue of uiBlueprintObjectProblems(project, importedGraph, node)) warn(issue);
    }
    if (typeof properties.componentId === 'string' && !node.pins.some(pin => pin.id === 'componentId')) {
      reference('component', graph.uiPageId ? '当前页面和方案中的控件' : '控件', properties.componentId, graphComponents().get(properties.componentId), foreign || otherPage || otherScheme);
    }
    if (properties.uiInstanceId && properties.uiInstanceId !== 'base') reference('scheme', '界面方案', properties.uiInstanceId, project.ui.instances?.find(item => item.id === properties.uiInstanceId));
    if (typeof properties.pageId === 'string' && !node.pins.some(pin => pin.id === 'pageId') && !reviewed?.mappedPages?.has(node.id)) page('page', properties.pageId);
    if (isBlueprintModuleReference(node.type)) module('module', properties.graphId);
    if (node.type === 'effect') reference('effect', '演出效果', properties.effectId, effects.get(String(properties.effectId)));
    if (node.type === 'playUiAnimationPreset') {
      const carried = (fragment?.version === 6 || fragment?.version === 7) && fragment.animationPresets.some(preset => preset.id === properties.presetId);
      if (!carried) {
        const preset = findUiAnimationPreset(project.ui, String(properties.presetId ?? ''));
        reference('uiPreset', '界面动画预设', properties.presetId, preset, foreign && !builtinUiAnimationPresets.some(item => item.id === properties.presetId));
      }
    }
    if (node.type === 'playUiAnimation' || node.type === 'stopUiAnimationPlayback') {
      const animation = project.ui.animations?.find(item => item.id === properties.animationId);
      reference('animation', '界面动画', properties.animationId, animation);
      if (animation && !uiAnimationMatchesGraph(animation, graph)) warn(`动画「${animation.name}」不属于当前页面或方案。`);
    }
    const checkMemberType = (type?: BlueprintPin['dataType']) => {
      const pin = node.pins.find(pin => pin.id === 'value');
      if (pin && type && pin.dataType !== 'any' && type !== 'any' && pin.dataType !== type) warn(`片段需要${blueprintTypeNames[pin.dataType]}，目标声明为${blueprintTypeNames[type]}，请核对连接。`);
    };
    if (node.type === 'getVariable' || node.type === 'setVariable') {
      const scope = blueprintStateScope(project, node);
      if (!reviewed?.grouped?.has(node.id)) {
        const variable = blueprintStateVariable(project, graph, node);
        reference('variable', scopeNames[scope], properties.variableId, variable, foreign || scope === 'call' && otherGraph || scope === 'page' && !properties.pageId && otherPage);
        checkMemberType(variable?.type);
        if (foreign && !properties.scope && properties.variableId) warn('旧节点未写明状态的保存方式，请核对它应使用作品变量还是本机变量。');
      }
      if (scope === 'page' && !wiredTo('pageId') && (otherPage || reviewed?.mappedPages?.has(node.id)) && blueprintStatePageId(graph, node) !== graph.uiPageId) warn('运行时需要该变量所属的页面处于打开状态。');
    }
    if (node.type === 'setOutput' || node.type === 'getInput' && !reviewed?.componentNodes?.has(node.id)) {
      const input = node.type === 'getInput', id = input ? properties.inputId : properties.outputId;
      const parameter = (input ? graph.exposedInputs : graph.exposedOutputs).find(item => item.id === id);
      reference('interface', input ? '蓝图输入' : '蓝图输出', id, parameter, otherGraph);
      checkMemberType(parameter?.dataType);
    }
    if (isUiPageInterfaceNode(node.type)) {
      const contractId = uiPageNodeContractId(graph, node), contract = uiPageInterface(project, contractId);
      if (node.type === 'confirmMessage' && fragment) {
        const issue = confirmationPageProblem(project, contractId);
        if (foreign && contractId !== defaultConfirmationPageId && !pages.has(contractId)) warn('自定义确认框的页面、素材和接口不会随蓝图片段复制；请在目标作品创建或采用同一页面。');
        if (issue) warn(issue);
        else {
          const ports = (uiPageNodePins(project, graph, node) ?? []).filter(pin => pin.id.startsWith('arg_') || pin.id.startsWith('out_'));
          const existing = node.pins.filter(pin => pin.id.startsWith('arg_') || pin.id.startsWith('out_'));
          const differs = existing.find(pin => !ports.some(target => target.id === pin.id && target.direction === pin.direction && target.dataType === pin.dataType));
          if (differs) warn(`目标确认框的参数「${differs.name}」不存在或类型不同。`);
          for (const key of Object.keys(properties)) if (key.startsWith('arg_') && !ports.some(pin => pin.direction === 'input' && pin.id === key)) warn(`目标确认框已没有输入「${key.slice(4)}」。`);
          for (const pin of ports) if (pin.direction === 'input' && pin.required && pin.defaultValue === undefined && properties[pin.id] === undefined && !wiredTo(pin.id)) warn(`目标确认框需要填写「${pin.name}」。`);
        }
      }
      if (properties.interfacePageId && properties.interfacePageId !== properties.pageId) page('contract', contractId);
      if (['getPageInput', 'getPageOutput', 'setPageOutput'].includes(node.type)) {
        const input = node.type === 'getPageInput', parameter = (input ? contract?.inputs : contract?.outputs)?.find(item => item.id === properties.parameterId);
        reference('parameter', input ? '页面输入' : '页面结果', properties.parameterId, parameter, foreign || !properties.pageId && !properties.interfacePageId && otherPage);
        checkMemberType(parameter?.dataType);
      }
      if (node.type !== 'confirmMessage' && !properties.pageId && !wiredTo('pageId') && otherPage) warn('未写明所属页面，粘贴后请检查目标页面和接口。');
    }
    if (node.type === 'sceneAction' && changedContext && properties.command) warn('中文演出指令可能按名称使用角色、素材或模块；请核对指令在目标中的含义。');
    if (node.type === 'showCharacter' && !wiredTo('characterId')) {
      const characterId = blueprintInputValue(node, 'characterId');
      const character = typeof characterId === 'string' && characterId ? effectiveCharacter(project, characterId) : undefined;
      const expression = blueprintInputValue(node, 'expressionId'), preset = blueprintInputValue(node, 'presetId');
      if (character && typeof expression === 'string' && expression && !wiredTo('expressionId')) reference('expression', '角色表情', expression, blueprintActorExpression(character, expression));
      if (character && typeof preset === 'string' && preset && !wiredTo('presetId')) reference('preset', '站位预设', preset, characterDisplayPreset(project, character.id, preset), foreign && !['default', 'left', 'center', 'right'].includes(preset));
      const frame = blueprintInputValue(node, 'framingId');
      if (character && typeof frame === 'string' && frame && !wiredTo('framingId')) reference('framing', '立绘构图', frame, characterFramingPreset(project, character.id, frame), foreign && !['default', 'half', 'full'].includes(frame));
    }
    if (node.type === 'showCharacter' || node.type === 'hideCharacter') {
      const characterId = wiredTo('characterId') ? undefined : blueprintInputValue(node, 'characterId');
      actorMotion('actorMotion', node.type === 'showCharacter' ? 'enter' : 'exit', properties.actorMotion, characterId);
      if (node.type === 'showCharacter') actorMotion('actorExitMotion', 'exit', properties.actorExitMotion, characterId);
    }
    if (node.type === 'savedAction') {
      const action = rawSavedBlueprintAction(node);
      if (!action) warn('保存的演出内容无法辨认，请检查原片段。');
      else {
        if ('assetId' in action) asset('actionAsset', action.assetId);
        if ('characterId' in action && typeof action.characterId === 'string') reference('actionCharacter', '角色', action.characterId, characters.get(action.characterId));
        if (action.kind === 'effect') reference('actionEffect', '演出效果', action.effectId, effects.get(action.effectId));
        if (action.kind === 'blueprint') module('actionModule', action.blueprintId);
        if (action.kind === 'show' || action.kind === 'hide') actorMotion('savedActorMotion', action.kind === 'show' ? 'enter' : 'exit', action.actorMotion, action.characterId);
        if (action.kind === 'show') actorMotion('savedActorExitMotion', 'exit', action.actorExitMotion, action.characterId);
        if (action.kind === 'playActorMotion' && action.motion.source === 'preset') actorMotion('savedActorMotion', undefined, action.motion, action.characterId);
        if (action.kind === 'visual' && action.compositionId) module('composition', action.compositionId);
        if (changedContext && (action.kind === 'visual' || action.kind === 'blueprint' && action.inputs || action.kind === 'characterFeature' || action.kind === 'chapter')) warn('保存的演出可包含子对象、素材或调用参数，请核对内部引用。');
      }
    }
    if (fragment) {
      const trigger = eventKey(node, graph);
      if (trigger) {
        if (events.has(trigger)) warn('目标已有相同条件的事件，同一操作可能触发两次。');
        events.add(trigger);
        if (otherPage || otherScheme) warn('事件仍按原节点的触发条件工作，请核对所属页面、方案与控件。');
      }
      if (changedContext && (node.type === 'startDialogue' || node.type === 'showCharacter' && !properties.characterId && !wiredTo('characterId'))) warn('此节点依赖当前台词，须在提供台词的上下文中运行。');
      if (minigameNodes.has(node.type) && (gameContextChanged() || otherGraph && node.type === 'getCurrentStageObject')) warn(node.type === 'getCurrentStageObject'
        ? '此节点依赖小游戏会话中的舞台组件回调，请核对触发本次回调的对象。'
        : '此节点依赖小游戏会话，请在小游戏运行环境中使用。');
    }
  }
  return { names, warnings: [...warnings] };
}

export function blueprintFragmentReferenceNames(project: Project, source: BlueprintGraph, nodes: readonly BlueprintNode[]): Record<string, string> {
  const selected = new Set(nodes.map(node => node.id));
  return inspectReferences(project, source, nodes, source.links.filter(link => selected.has(link.fromNodeId) && selected.has(link.toNodeId))).names;
}

export function blueprintFragmentWarnings(project: Project, target: BlueprintGraph, fragment: BlueprintFragment, reviewed?: ReviewedVariables, componentReview = reviewBlueprintComponentReferences(project, target, fragment)): string[] {
  const componentNodes = new Set(Object.keys(componentReview.references));
  const warnings = inspectReferences(project, target, fragment.nodes, fragment.links, fragment, { ...reviewed, componentNodes }).warnings;
  return [...componentReview.conflicts, ...componentReview.warnings, ...warnings];
}
