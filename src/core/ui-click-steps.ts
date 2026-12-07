import type { ComponentValue } from './component-v2-schema';
import type { BlueprintPin, Project } from './model';
import { projectGraphs } from './project-resources';
import { uiActionModuleInputPorts, uiActionModuleOutputPorts } from './ui-action-module';
import { uiActionInfo } from './ui-action-authoring';
import { findUiAnimationPreset } from './ui-animation-presets';
import { dataDialogActions, dataDialogInterface, dialogRoleActionId } from './ui-confirmation';
import type { UiClickPlan, UiClickStep, UiDialogAction } from './ui-interaction-stack-schema';
import { findUiClickPlan, uiClickStepBranches } from './ui-click-plan-structure';
import { dataDialogTransferProblem } from './ui-interaction-transfer';
import { uiPage } from './ui-pages';
import { uiValueTypeSchema, type UiValueItemType, type UiValueType } from './ui-value-stack-schema';
import { resolveStoryEntry } from './story-entry';

export const uiClickStepInfo = {
  condition: { name: '条件分支', description: '判断条件，执行满足或不满足时的操作。' },
  dialog: { name: '询问弹窗', description: '打开页面并等待结果，再执行对应操作。' },
  sequence: { name: '按顺序执行', description: '逐项执行；等待中的操作完成后再继续。' },
  noop: { name: '无操作', description: '跳过当前项，继续后续操作。' },
  setVariable: { name: '修改作品参数', description: '写入选定的作品参数；后续步骤可使用本次写入值。' },
  animation: { name: '播放界面动画预设', description: '对点击对象或同页指定对象播放可复用的界面动画。' },
  sound: { name: '播放音效', description: '播放一次音效，不改变页面音乐。' },
  builtin: { name: '执行系统操作', description: '使用已有游戏菜单、设置或播放操作。' },
  blueprint: { name: '调用蓝图', description: '执行现有蓝图并取得该次调用的输出。' },
  module: { name: '调用动作模块', description: '使用自定义或扩展组件声明的操作、放行规则与结果。' },
  plan: { name: '旧步骤预设', description: '继续执行已有的步骤预设调用；不再新建此类操作。' },
  playStory: { name: '进入剧情', description: '选择章节、小章节或段落，跳转不返回或调用结束后返回。' },
  finishDialog: { name: '返回弹窗结果', description: '向调用方返回一个结果选项和本页接口输出。' },
  stop: { name: '结束本次点击', description: '结束整次点击，所有后续操作均不再执行。' },
} satisfies Record<UiClickStep['kind'], { name: string; description: string }>;

export { findUiClickPlan, isUiClickStepsMount, uiButtonClickPlan, uiClickMountPlanId, uiClickPlanRows, uiClickStepBranches, uiClickStepsMount } from './ui-click-plan-structure';

export function uiClickDialogActions(project: Project, pageId: string): readonly UiDialogAction[] {
  return dataDialogActions(project, pageId);
}

export const uiClickDialogPassAction = (project: Project, pageId: string, actionId?: string): string => actionId || dialogRoleActionId(project, pageId, 'accept');

export function uiClickDialogPassOption(project: Project, pageId: string, actionId?: string): UiDialogAction | undefined {
  const id = uiClickDialogPassAction(project, pageId, actionId);
  if (id !== dialogRoleActionId(project, pageId, 'cancel')) return uiClickDialogActions(project, pageId).find(action => action.id === id);
}

export interface UiClickPort {
  id: string;
  name: string;
  type: UiValueType | 'any';
  itemType?: UiValueItemType;
  defaultValue?: ComponentValue;
  required?: boolean;
}

const blueprintPort = (pin: BlueprintPin): UiClickPort => ({ id: pin.id, name: pin.name, type: uiValueTypeSchema.safeParse(pin.dataType).data ?? 'any', defaultValue: pin.defaultValue, required: pin.required });

export function uiClickStepInputPorts(project: Project, step: UiClickStep): UiClickPort[] {
  if (step.kind === 'dialog') return dataDialogInterface(project, step.pageId).inputs.map(blueprintPort);
  if (step.kind === 'finishDialog') return [];
  if (step.kind === 'plan') return (findUiClickPlan(project.ui, step.planId)?.inputs ?? []).map(port => ({ ...port, required: port.defaultValue === undefined }));
  if (step.kind === 'blueprint' || step.kind === 'module') {
    const graph = projectGraphs(project).find(graph => graph.id === step.graphId);
    return !graph ? [] : step.kind === 'module' ? uiActionModuleInputPorts(graph) : graph.exposedInputs.map(blueprintPort);
  }
  return [];
}

export function uiClickStepOutputPorts(project: Project, step: UiClickStep): UiClickPort[] {
  if (step.kind === 'dialog') return [
    { id: 'actionId', name: '选择的弹窗结果', type: 'string' }, { id: 'reason', name: '弹窗关闭原因', type: 'string' },
    ...dataDialogInterface(project, step.pageId).outputs.filter(port => port.id !== 'actionId' && port.id !== 'reason').map(blueprintPort),
  ];
  if (step.kind === 'condition') return [{ id: 'value', name: '条件结果', type: 'boolean' }];
  if (step.kind === 'setVariable') {
    const variable = project.variables.find(item => item.id === step.variableId);
    return [{ id: 'value', name: variable?.name ?? '写入值', type: variable?.type ?? step.value.type }];
  }
  if (step.kind === 'plan') return (findUiClickPlan(project.ui, step.planId)?.outputs ?? []).map(({ value: _source, ...port }) => port);
  if (step.kind === 'blueprint' || step.kind === 'module') {
    const graph = projectGraphs(project).find(graph => graph.id === step.graphId);
    return !graph ? [] : step.kind === 'module' ? uiActionModuleOutputPorts(graph) : graph.exposedOutputs.map(blueprintPort);
  }
  return [];
}

export function uiClickStepOutputsBefore(project: Project, plan: UiClickPlan, stepId?: string): { stepId: string; label: string; output: UiClickPort }[] {
  const outputs: { stepId: string; label: string; output: UiClickPort }[] = [];
  const collect = (step: UiClickStep) => {
    if (step.enabled !== false) for (const output of uiClickStepOutputPorts(project, step)) outputs.push({ stepId: step.id, label: uiClickStepLabel(project, step), output });
  };
  const visit = (steps: readonly UiClickStep[]): boolean => {
    for (const step of steps) {
      if (step.id === stepId) return true;
      collect(step);
      const groups = step.kind === 'sequence' ? [step] : uiClickStepBranches(step);
      for (const group of groups) {
        const length = outputs.length;
        if (visit(group.steps)) return true;
        outputs.length = length;
      }
    }
    return false;
  };
  visit(plan.steps);
  return outputs;
}

export function uiClickStepLabel(project: Project, step: UiClickStep): string {
  const label = uiClickStepInfo[step.kind].name;
  const target = step.kind === 'dialog' ? uiPage(project, step.pageId)?.name
    : step.kind === 'setVariable' ? project.variables.find(variable => variable.id === step.variableId)?.name
    : step.kind === 'playStory' ? (step.entry ? step.entry.kind === 'chapter' ? project.chapters.find(chapter => chapter.id === step.entry!.id)?.name : step.entry.kind === 'scene' ? project.scenes.find(scene => scene.id === step.entry!.id)?.name : resolveStoryEntry(project, step.entry).node?.name : project.nodes.find(node => node.id === (step.nodeId ?? (step.target?.base.kind === 'resource' ? step.target.base.id : undefined)) && node.kind === 'passage')?.name)
      ?? (step.target ? '来自动态参数' : undefined)
    : step.kind === 'animation' ? findUiAnimationPreset(project.ui, step.presetId)?.name
    : step.kind === 'builtin' ? uiActionInfo[step.action]?.name
    : step.kind === 'blueprint' || step.kind === 'module' ? projectGraphs(project).find(graph => graph.id === step.graphId)?.name
    : step.kind === 'plan' ? findUiClickPlan(project.ui, step.planId)?.name : undefined;
  return target ? `${label} · ${target}` : label;
}

export function uiClickDialogPageOptions(project: Project): { id: string; name: string }[] {
  return ['ui:messageBox', ...project.ui.customPages.map(page => page.id)].flatMap(id => {
    const page = uiPage(project, id);
    return page && !dataDialogTransferProblem(project, id) ? [{ id, name: page.name }] : [];
  });
}
