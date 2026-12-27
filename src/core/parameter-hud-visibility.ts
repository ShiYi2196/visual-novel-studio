import { gameRuntimeVisualPage } from './game-runtime';
import type { Project, Variable } from './model';
import { parameterHudPlacement, parameterProgressPlacement } from './parameter-hud';
import { uiAncestors } from './ui-hierarchy';
import { listUiParameterBindings } from './ui-parameter-links';

type DisplayKind = 'text' | 'progress';
export interface HudSwitch { variableId: string; value: boolean }

interface DisplayTarget {
  projectId: string;
  pageId: string;
  rootId: string;
  memberId: string;
  kind: DisplayKind;
  variableId: string;
  gate?: HudSwitch;
}

export function isHudSwitch(variable: Variable) {
  return variable.type === 'boolean' && !variable.source && !variable.persistent;
}

export function parameterHudVisibility(project: Project, variableId: string, kind: DisplayKind): { target?: DisplayTarget; problem?: string } {
  const placement = kind === 'text' ? parameterHudPlacement(project, variableId) : parameterProgressPlacement(project, variableId);
  const { pageId, rootId, memberId } = placement;
  const page = gameRuntimeVisualPage(project);
  const member = page?.components.find(item => item.id === memberId);
  if (!page || !rootId || !member || page.id !== pageId) return { problem: '画面控件已变化。' };
  if ([member, ...uiAncestors(page.components, member.id)].some(item => item.editor?.locked)) return { problem: '控件或所属对象已锁定。' };
  if (member.visible === false || member.propertyControls?.visible || page.components.some(owner => owner.controller?.routes.some(route =>
    route.targetId === member.id && (route.kind === 'display' || route.kind === 'pageInput') && route.property === 'visible'))
    || listUiParameterBindings(project, member.id, page.id, 'visible').length) return { problem: '显示状态由常驻画布控制。' };
  const condition = member.visibleWhen;
  const target = { projectId: project.id, pageId: page.id, rootId, memberId: member.id, kind, variableId };
  if (!condition) return { target };
  if (condition.kind !== 'compare' || condition.operator !== 'eq' || typeof condition.value !== 'boolean'
    || !project.variables.some(item => item.id === condition.variableId && isHudSwitch(item))) return { problem: '显示条件由常驻画布控制。' };
  return { target: { ...target, gate: { variableId: condition.variableId, value: condition.value } } };
}

export function setParameterHudVisibility(project: Project, expected: DisplayTarget, gate?: HudSwitch) {
  const { target, problem } = parameterHudVisibility(project, expected.variableId, expected.kind);
  if (!target || target.projectId !== expected.projectId || target.pageId !== expected.pageId || target.memberId !== expected.memberId
    || target.rootId !== expected.rootId || target.gate?.variableId !== expected.gate?.variableId || target.gate?.value !== expected.gate?.value) {
    throw new Error(problem ?? '显示项或条件已变化，请重新选择。');
  }
  if (gate && (typeof gate.value !== 'boolean' || !project.variables.some(item => item.id === gate.variableId && isHudSwitch(item)))) {
    throw new Error('请选择普通剧情开关。');
  }
  const member = gameRuntimeVisualPage(project)!.components.find(item => item.id === target.memberId)!;
  if (gate) member.visibleWhen = { kind: 'compare', variableId: gate.variableId, operator: 'eq', value: gate.value };
  else delete member.visibleWhen;
}
