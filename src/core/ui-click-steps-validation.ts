import { uiActionModuleProblem } from './ui-action-module';
import { blueprintTaskProblems } from './blueprint-tasks';
import { gameDataEntry, gameDataWriteProblem, parameterSuits } from './game-data';
import { effectiveUiTheme, variableAssetKind, type Project, type UiComponent } from './model';
import { playerPreferences, validPlayerPreference } from './preferences';
import { projectGraphs } from './project-resources';
import { findUiAnimationPreset, uiAnimationPresetPlaybackDuration } from './ui-animation-presets';
import { uiActionAvailable, uiActionHostProblem } from './ui-availability';
import { findUiClickPlan, uiButtonClickPlan, uiClickDialogActions, uiClickDialogPassOption, uiClickStepBranches, uiClickStepInputPorts, uiClickStepOutputPorts, type UiClickPort } from './ui-click-steps';
import { dataDialogInterface, isConfirmationPage } from './ui-confirmation';
import { uiClickPlanSchema, uiClickStepValues, type UiClickPlan, type UiClickStep } from './ui-interaction-stack-schema';
import { dataDialogTransferProblem } from './ui-interaction-transfer';
import { uiPageComponents } from './ui-logic';
import { uiPageInterface } from './ui-page-interface';
import { uiPage } from './ui-pages';
import { uiRepeatRow } from './ui-repeat';
import { uiStoryPlaybackProblems } from './ui-story-playback-target';
import { newGameProblems } from './new-game';
import { uiValueResourceTypes, uiValueTypeMatches, type UiStackInputs, type UiValueAtom, type UiValueStack } from './ui-value-stack-schema';

export interface UiClickPlanContext {
  pageId?: string;
  component?: UiComponent;
}

export interface UiClickPlanProblem {
  planId: string;
  stepId?: string;
  path: (string | number)[];
  message: string;
}

function portTypeMatches(expected: Pick<UiClickPort, 'type' | 'itemType'>, actual: Pick<UiClickPort, 'type' | 'itemType'>) {
  if (expected.type === 'story') return actual.type === 'story';
  if (expected.type === 'any' || actual.type === 'any') return true;
  if (expected.type !== actual.type) return false;
  return expected.type !== 'list' || !expected.itemType || !actual.itemType || expected.itemType === actual.itemType;
}

function syntaxProblems(plan: UiClickPlan): UiClickPlanProblem[] {
  const parsed = uiClickPlanSchema.safeParse(plan);
  return parsed.success ? [] : parsed.error.issues.map(issue => {
    const path = issue.path.map(part => typeof part === 'symbol' ? String(part) : part);
    let current: unknown = plan, row: UiClickStep | undefined;
    for (const part of path) {
      if (!current || typeof current !== 'object') break;
      current = (current as Record<string | number, unknown>)[part];
      if (current && typeof current === 'object' && 'kind' in current && 'id' in current) row = current as UiClickStep;
    }
    return { planId: plan.id, path, stepId: row?.id, message: issue.message };
  });
}

export function uiClickPlanProblems(project: Project, plan: UiClickPlan, context: UiClickPlanContext = {}): UiClickPlanProblem[] {
  const problems = syntaxProblems(plan);
  if (problems.length) return problems;
  const sourcePage = context.pageId && uiPage(project, context.pageId);
  const peers = context.pageId ? uiPageComponents(project, context.pageId) : undefined;
  const definitions = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const seen = new Map<string, Set<number>>(), active = new Set<string>(), taskProblems = new Map<string, string | undefined>();
  const report = (owner: UiClickPlan, path: (string | number)[], message: string, step?: UiClickStep) => {
    if (problems.length < 128) problems.push({ planId: owner.id, stepId: step?.id, path, message });
  };
  const samePage = (pageId: string) => !context.pageId || context.pageId === pageId;
  const resourceFound = (type: typeof uiValueResourceTypes[number], id: string) => {
    if (type === 'asset') return project.assets.some(asset => asset.id === id);
    if (type === 'scene') return project.scenes.some(scene => scene.id === id);
    if (type === 'story') return project.nodes.some(node => node.kind === 'passage' && node.id === id);
    if (type === 'character') return project.characters.some(character => character.id === id);
    if (type === 'variable') return project.variables.some(variable => variable.id === id);
    if (type === 'ui') return !!uiPage(project, id);
    const match = (peer: UiComponent) => peer.id === id && (type === 'object' ? !!peer.objectRoot : !peer.objectRoot);
    return peers ? peers.some(peer => match(peer) && !uiRepeatRow(peers, peer)) : undefined;
  };
  const inspect = (owner: UiClickPlan, depth: number) => {
    const depths = seen.get(owner.id) ?? new Set<number>();
    if (depths.has(depth)) return;
    depths.add(depth); seen.set(owner.id, depths);
    const invalid = syntaxProblems(owner);
    if (invalid.length) { problems.push(...invalid.slice(0, 128 - problems.length)); return; }
    active.add(owner.id);
    const scopeType = (id: string) => owner.inputs?.find(port => port.id === id);
    owner.inputs?.forEach((port, index) => {
      const type = port.type !== 'list' ? port.type : port.itemType;
      if (!type || !uiValueResourceTypes.some(resource => resource === type) || port.defaultValue === undefined) return;
      for (const bound of Array.isArray(port.defaultValue) ? port.defaultValue : [port.defaultValue]) {
        if (typeof bound === 'string' && bound && resourceFound(type as typeof uiValueResourceTypes[number], bound) === false) report(owner, ['inputs', index, 'defaultValue'], `默认资源「${bound}」不存在或不在按钮页面。`);
      }
    });
    const stackProblem = (stack: UiValueStack, visible: ReadonlyMap<string, UiClickPort[]>, expected?: Pick<UiClickPort, 'type' | 'itemType'>): string | undefined => {
      if (expected && !portTypeMatches(expected, stack)) return `需要“${expected.type}”数据，当前来源是“${stack.type}”。`;
      const atom = (source: UiValueAtom): { port?: Pick<UiClickPort, 'type' | 'itemType'>; problem?: string } => {
        if (source.kind === 'design') return { problem: '点击步骤没有属性设计值。' };
        if (source.kind === 'row' || source.kind === 'system') return { problem: '点击步骤不能读取列表行或系统确认的临时上下文。' };
        if (source.kind === 'content') return { port: { type: 'string' } };
        if (source.kind === 'gameData') return { port: { type: gameDataEntry(source.field).type } };
        if (source.kind === 'stepOutput') {
          const found = visible.get(source.stepId)?.find(port => port.id === source.outputId);
          return found ? { port: found } : { problem: `该路径上没有可用的前序结果「${source.stepId} / ${source.outputId}」。` };
        }
        if (source.kind === 'planInput') {
          const found = scopeType(source.inputId);
          return found ? { port: found } : { problem: `步骤预设输入「${source.inputId}」已不存在。` };
        }
        if (source.kind === 'variable') {
          const found = project.variables.find(variable => variable.id === source.variableId);
          return !found ? { problem: '来源作品参数不存在。' } : !parameterSuits(found) ? { problem: '列表行数据只能在所属记录条目中读取。' } : { port: { type: found.type } };
        }
        if (source.kind === 'pageInput' || source.kind === 'pageState') {
          if (!samePage(source.pageId)) return { problem: '只能读取原按钮所在页面实例的输入或状态。' };
          const type = source.kind === 'pageInput' ? uiPageInterface(project, source.pageId)?.inputs.find(port => port.id === source.parameterId)?.dataType
            : project.ui.pageVariables?.[source.pageId]?.find(variable => variable.id === source.variableId)?.type;
          return type ? { port: { type } } : { problem: '来源页面输入或状态不存在。' };
        }
        if (source.kind === 'resource') return resourceFound(source.resource, source.id) === false ? { problem: `引用资源「${source.id}」不存在或不在按钮页面。` } : { port: { type: source.resource } };
        if (source.kind === 'preference') return source.characterId && !resourceFound('character', source.characterId) ? { problem: '玩家设置对应的角色不存在。' } : { port: { type: playerPreferences[source.key].type } };
        const value = source.value;
        const port = (type: UiClickPort['type'], itemType?: UiClickPort['itemType']) => ({ port: { type, itemType } });
        if (Array.isArray(value)) {
          if (stack.itemType && uiValueResourceTypes.some(type => type === stack.itemType)) for (const id of value) {
            if (typeof id !== 'string' || id && resourceFound(stack.itemType as typeof uiValueResourceTypes[number], id) === false) return { problem: `列表中的引用「${String(id)}」不存在或不在按钮页面。` };
          }
          return port('list', stack.itemType);
        }
        if (typeof value === 'object') return port('uiTransform');
        if (typeof value === 'string') {
          if (stack.type === 'color' && uiValueTypeMatches('color', value)) return port('color');
          if (value === '' && uiValueResourceTypes.some(type => type === stack.type)) return port(stack.type);
          return port('string');
        }
        return port(typeof value === 'number' ? 'number' : 'boolean');
      };
      const modifierProblem = (from: Pick<UiClickPort, 'type' | 'itemType'> | undefined) => {
        if (!from) return;
        if (from.type === 'any') return stack.type === 'story' ? '剧情位置需要类型明确的来源。' : undefined;
        let type = from.type;
        for (const modifier of stack.modifiers ?? []) {
          if (modifier.enabled === false) continue;
          const allowed = modifier.kind === 'number' || modifier.kind === 'clamp' ? ['number'] : modifier.kind === 'transform' ? ['uiTransform']
            : modifier.kind === 'affix' ? ['string'] : modifier.kind === 'format' ? ['number', 'boolean', 'string']
            : modifier.kind === 'color' ? ['color'] : ['number', 'color'];
          if (!allowed.includes(type)) return `修改器“${modifier.kind}”不能用于“${type}”数据。`;
          if (modifier.kind === 'format') type = 'string';
        }
        const textIsColor = type === 'string' && stack.type === 'color' && !stack.modifiers?.some(modifier => modifier.enabled !== false);
        if (!textIsColor && !portTypeMatches(stack, { type, itemType: from.itemType })) return `来源提供“${type}”，不能直接用作“${stack.type}”。`;
      };
      const base = stack.base;
      if (base.kind === 'template') {
        for (const part of base.parts) {
          if (typeof part === 'string') continue;
          const reading = atom(part);
          if (reading.problem) return reading.problem;
          if (reading.port?.type === 'list' || reading.port?.type === 'uiTransform') return '文字模板只接受文字、数值或开关。';
        }
        return modifierProblem({ type: 'string' });
      }
      if (base.kind === 'select') {
        const condition = atom(base.condition);
        if (condition.problem) return condition.problem;
        if (condition.port && !portTypeMatches({ type: 'boolean' }, condition.port)) return '条件来源必须是开关值。';
        for (const selected of [base.whenTrue, base.whenFalse]) {
          const reading = atom(selected), problem = reading.problem ?? modifierProblem(reading.port);
          if (problem) return problem;
        }
        return;
      }
      const reading = atom(base);
      return reading.problem ?? modifierProblem(reading.port);
    };
    const verifyPorts = (step: UiClickStep, path: (string | number)[], supplied: UiStackInputs | undefined, ports: readonly UiClickPort[], direction: 'inputs' | 'outputs', require = false) => {
      for (const id of Object.keys(supplied ?? {})) if (!ports.some(port => port.id === id)) report(owner, [...path, direction, id], `目标未声明${direction === 'inputs' ? '输入' : '结果'}「${id}」。`, step);
      if (require) for (const port of ports) if (port.required && port.defaultValue === undefined && !Object.hasOwn(supplied ?? {}, port.id)) report(owner, [...path, direction, port.id], `缺少必填输入「${port.name}」。`, step);
    };
    const checkRows = (rows: readonly UiClickStep[], visible: Map<string, UiClickPort[]>, parent: (string | number)[], branchDepth: number) => {
      rows.forEach((step, index) => {
        if (step.enabled === false) return;
        const path = [...parent, index], branches = uiClickStepBranches(step), ports = uiClickStepInputPorts(project, step);
        let finishPorts: UiClickPort[] = [];
        if (step.kind === 'dialog') {
          const problem = dataDialogTransferProblem(project, step.pageId);
          if (problem) report(owner, [...path, 'pageId'], problem, step);
          const actions = uiClickDialogActions(project, step.pageId);
          if (step.confirms && !actions.some(action => action.role === 'accept')) report(owner, [...path, 'confirms'], '操作确认需要弹窗声明一个确认结果。', step);
          if (branches.length) {
            branches.forEach((branch, branchIndex) => { if (!actions.some(action => action.id === branch.value)) report(owner, [...path, 'branches', branchIndex, 'value'], '该弹窗没有声明此结果。', step); });
          } else if (!uiClickDialogPassOption(project, step.pageId, step.passActionId)) report(owner, [...path, 'passActionId'], '请选择此弹窗声明的可放行结果。', step);
          verifyPorts(step, path, step.inputs, ports, 'inputs', true);
        } else if (step.kind === 'playStory') {
          for (const issue of uiStoryPlaybackProblems(project, step)) report(owner, [...path, issue.field], issue.message, step);
          if (step.target?.base.kind === 'literal' && step.target.base.value === '') report(owner, [...path, 'target'], '请选择要播放的剧情段落。', step);
        } else if (step.kind === 'finishDialog') {
          if (context.pageId) {
            if (dataDialogTransferProblem(project, context.pageId) || !uiClickDialogActions(project, context.pageId).some(action => action.id === step.actionId)) report(owner, [...path, 'actionId'], '原按钮必须位于声明此结果的弹窗页面。', step);
            finishPorts = dataDialogInterface(project, context.pageId).outputs.map(port => ({ id: port.id, name: port.name, type: port.dataType, defaultValue: port.defaultValue }));
            verifyPorts(step, path, step.outputs, finishPorts, 'outputs');
          }
        } else if (step.kind === 'setVariable') {
          const variable = project.variables.find(item => item.id === step.variableId);
          const invalid = !variable ? '要修改的作品参数不存在。' : variable.source ? gameDataWriteProblem(variable) : undefined;
          if (invalid) report(owner, [...path, 'variableId'], invalid, step);
          const assetId = step.value.base.kind === 'resource' ? step.value.base.id : undefined;
          if (variable?.type === 'asset' && assetId && project.assets.find(asset => asset.id === assetId)?.kind !== variableAssetKind(variable)) report(owner, [...path, 'value'], '素材类型与作品参数的素材种类不同。', step);
        } else if (step.kind === 'animation') {
          const preset = findUiAnimationPreset(project.ui, step.presetId);
          if (!preset) report(owner, [...path, 'presetId'], '界面动画预设不存在。', step);
          if (step.targetId && peers && !peers.some(peer => peer.id === step.targetId && !uiRepeatRow(peers, peer))) report(owner, [...path, 'targetId'], '动画目标需要位于原按钮所在页面的普通对象。', step);
          const fixedNumber = (stack: UiValueStack | undefined) => stack?.base.kind === 'literal' && !stack.modifiers?.some(modifier => modifier.enabled !== false) ? stack.base.value : undefined;
          if (preset) try { uiAnimationPresetPlaybackDuration(preset, fixedNumber(step.duration), fixedNumber(step.speed)); }
          catch (failure) { report(owner, path, failure instanceof Error ? failure.message : String(failure), step); }
        } else if (step.kind === 'sound') {
          const assetId = step.asset.base.kind === 'resource' ? step.asset.base.id : undefined;
          if (assetId && !project.assets.some(asset => asset.id === assetId && asset.kind === 'audio')) report(owner, [...path, 'asset'], '此步骤需要声音素材。', step);
          if (step.asset.base.kind === 'literal' && step.asset.base.value === '') report(owner, [...path, 'asset'], '请指定要播放的音效。', step);
        } else if (step.kind === 'builtin') {
          if (step.newGame) for (const problem of newGameProblems(project, step.newGame)) report(owner, [...path, 'newGame'], problem, step);
          const problem = context.pageId && sourcePage ? uiActionHostProblem(step.action, sourcePage.kind, isConfirmationPage(project, context.pageId)) : undefined;
          if (problem) report(owner, [...path, 'action'], problem, step);
          if (!uiActionAvailable(effectiveUiTheme(project.ui), step.action)) report(owner, [...path, 'action'], '该内置操作指向已停用的页面。', step);
          if (step.action.startsWith('minigame') && context.pageId && !project.minigames.some(game => game.uiPageId === context.pageId) && !project.gamePresets?.some(preset => preset.pageId === context.pageId)) report(owner, [...path, 'action'], '只能在小游戏页面使用结算动作。', step);
          if (step.characterId && !resourceFound('character', step.characterId)) report(owner, [...path, 'characterId'], '角色不存在。', step);
          if (step.preference && step.value?.base.kind === 'literal' && !step.value.modifiers?.some(modifier => modifier.enabled !== false) && !validPlayerPreference(step.preference, step.value.base.value)) report(owner, [...path, 'value'], '不是此玩家设置接受的值。', step);
        } else if (step.kind === 'blueprint' || step.kind === 'module') {
          const graph = definitions.get(step.graphId);
          const problem = !graph ? '被调用的蓝图资源不存在。' : step.kind === 'module' ? uiActionModuleProblem(graph)
            : graph.componentDefinition || graph.actionModule || graph.script || graph.uiPageId || graph.kind === 'ui' && !graph.nodes.some(node => node.type === 'event') ? '请选择可由按钮独立调用的普通蓝图。第二版组件请使用“调用动作模块”。' : undefined;
          if (problem) report(owner, [...path, 'graphId'], problem, step);
          else if (graph && step.kind === 'blueprint') {
            if (!taskProblems.has(graph.id)) taskProblems.set(graph.id, blueprintTaskProblems(project, graph.id)[0]?.message);
            const unsupported = taskProblems.get(graph.id);
            if (unsupported) report(owner, [...path, 'graphId'], unsupported, step);
          }
          if (graph) verifyPorts(step, path, step.inputs, ports, 'inputs', true);
        } else if (step.kind === 'plan') {
          const target = step.planId === plan.id ? plan : findUiClickPlan(project.ui, step.planId);
          if (!target?.reusable) report(owner, [...path, 'planId'], '步骤只能调用存在且可复用的预设。', step);
          else if (active.has(target.id)) report(owner, [...path, 'planId'], '步骤预设不允许循环调用。', step);
          else if (active.size >= 32) report(owner, [...path, 'planId'], '步骤预设最多调用 32 层。', step);
          else inspect(target, branchDepth);
          if (target) verifyPorts(step, path, step.inputs, ports, 'inputs', true);
        }
        for (const [field, stack] of uiClickStepValues(step)) {
          let expected = field[0] === 'inputs' ? ports.find(port => port.id === field[1]) : field[0] === 'outputs' ? finishPorts.find(port => port.id === field[1]) : undefined;
          if (step.kind === 'setVariable') { const variable = project.variables.find(item => item.id === step.variableId); if (variable) expected = { id: 'value', name: variable.name, type: variable.type }; }
          if (step.kind === 'builtin' && step.preference) expected = { id: 'value', name: '设置值', type: playerPreferences[step.preference].type };
          const problem = stackProblem(stack, visible, expected);
          if (problem) report(owner, [...path, ...field], problem, step);
        }
        visible.set(step.id, uiClickStepOutputPorts(project, step));
        if (step.kind === 'sequence') {
          if (branchDepth >= 16 && step.steps.length) report(owner, [...path, 'steps'], '动作嵌套最多 16 层。', step);
          else checkRows(step.steps, new Map(visible), [...path, 'steps'], branchDepth + 1);
        }
        if (branchDepth >= 16 && branches.length) report(owner, [...path, 'branches'], '动作嵌套最多 16 层。', step);
        else branches.forEach((branch, branchIndex) => checkRows(branch.steps, new Map(visible), [...path, 'branches', branchIndex, 'steps'], branchDepth + 1));
      });
    };
    const visible = new Map<string, UiClickPort[]>();
    checkRows(owner.steps, visible, ['steps'], depth);
    owner.outputs?.forEach((output, index) => {
      const problem = stackProblem(output.value, visible, output);
      if (problem) report(owner, ['outputs', index, 'value'], problem);
    });
    active.delete(owner.id);
  };
  inspect(plan, 0);
  return problems;
}

export function uiClickPlanComponentProblems(project: Project, pageId: string, component: UiComponent): UiClickPlanProblem[] {
  const attachment = uiButtonClickPlan(project.ui, component);
  if (!attachment || attachment.mount.enabled === false) return [];
  const { plan, planId } = attachment;
  if (attachment.mount.builtin?.version !== 1) return [{ planId: planId ?? '', path: ['scriptBehaviors', attachment.mount.id, 'builtin', 'version'], message: '按钮的点击步骤挂载版本不受支持。' }];
  if (!plan) return [{ planId: planId ?? '', path: ['scriptBehaviors', attachment.mount.id, 'builtin', 'fields', 'plan'], message: '按钮的点击步骤资源已不存在。' }];
  if (plan.inputs?.some(port => port.defaultValue === undefined)) return [{ planId: plan.id, path: ['inputs'], message: '直接挂载到按钮的计划不能缺少默认实参；可使用调用预设步骤来传入数据。' }];
  return uiClickPlanProblems(project, plan, { pageId, component });
}

export function uiClickPlanLibraryProblems(project: Project): UiClickPlanProblem[] {
  return [...new Map((project.ui.clickPlans ?? []).flatMap(plan => uiClickPlanProblems(project, plan))
    .map(problem => [JSON.stringify([problem.planId, problem.path, problem.message]), problem])).values()];
}
