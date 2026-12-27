import { gameRuntimeVisualPage } from './game-runtime';
import { ensureGameRuntimeUiPage } from './game-runtime-ui';
import { hudProgressBinding, hudProgressValue, type HudNumberModifier } from './hud-progress';
import { uiComponentLimit, type Project, type UiComponent, type Variable } from './model';
import { parameterRange } from './parameter-sets';
import { uiAncestors } from './ui-hierarchy';
import { resolveUiLayout } from './ui-layout';
import { insertUiObject } from './ui-objects';
import { formatUiText, type UiTextFormat } from './ui-text-format';

interface Placement {
  pageId?: string;
  rootId?: string;
  memberId?: string;
  problem?: string;
}

function placementFor(project: Project, variableId: string, kind: 'text' | 'progress'): Placement {
  const variable = project.variables.find(item => item.id === variableId);
  if (!variable) return { problem: '参数已不存在，请重新选择。' };
  if (variable.type === 'asset' || variable.source || variable.persistent) return { problem: '请选择普通剧情的数值、开关或文字参数。' };
  if (kind === 'progress' && variable.type !== 'number') return { problem: '进度条需要普通剧情数值参数。' };
  const page = gameRuntimeVisualPage(project);
  if (!page) {
    if (project.gameRuntime?.pageId) return { problem: '常驻画布已不存在，请先恢复对应页面。' };
    if (project.ui.customPages.length >= 64) return { problem: '自定义页面数量已达上限，无法创建常驻画布。' };
    return {};
  }
  const pageId = page.id;
  const member = page.components.find(component => component.kind === kind && (kind === 'text'
    ? component.propertyControls?.text?.parameterId === variableId : hudProgressBinding(project, component)?.parameterId === variableId));
  if (member) return { pageId, rootId: member.objectId ?? member.id, memberId: member.id };
  if (page.components.length + 2 > uiComponentLimit) return { pageId, problem: '显示参数需要一个对象和一个组件，常驻画布剩余位置不足。' };
  return { pageId };
}

export function parameterHudPlacement(project: Project, variableId: string) {
  return placementFor(project, variableId, 'text');
}

export function parameterProgressPlacement(project: Project, variableId: string) {
  return placementFor(project, variableId, 'progress');
}

export interface ProgressRange { min: number; max: number }

export function parameterProgressRange(variable: Variable): ProgressRange {
  const { min, max } = parameterRange(variable);
  return variable.setting?.display === 'percent' ? { min: variable.setting.min ?? 0, max: variable.setting.max ?? 1 } : { min, max };
}

export function parameterProgressProblem({ min, max }: ProgressRange) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(max - min)) return '请填写有效的最小值和最大值。';
  if (min >= max) return '最大值应大于最小值。';
}

export function parameterProgressSource(variable: Variable, range = parameterProgressRange(variable)) {
  const problem = parameterProgressProblem(range);
  if (problem) throw new Error(problem);
  const { min, max } = range;
  const modifiers: HudNumberModifier[] = [
    { id: 'bounds', kind: 'clamp', min, max },
    { id: 'offset', kind: 'number', operation: 'subtract', value: min },
    { id: 'ratio', kind: 'number', operation: 'divide', value: max - min },
  ];
  const initial = hudProgressValue({ parameterId: variable.id, modifiers }, { [variable.id]: variable.initial });
  return { modifiers, initial };
}

export function editableProgressRange(member: UiComponent): ProgressRange | undefined {
  const control = member.propertyControls?.value;
  const stack = control?.stack;
  if (member.kind !== 'progress' || control?.mode !== 'follow' || control.parameterId !== undefined
    || control.preference !== undefined || control.preferenceCharacterId !== undefined || control.format !== undefined
    || stack?.version !== 1 || stack.type !== 'number' || stack.base.kind !== 'variable' || stack.modifiers?.length !== 3) return;
  const [bounds, offset, ratio] = stack.modifiers;
  if (stack.modifiers.some(item => item.enabled === false)
    || bounds.kind !== 'clamp' || bounds.id !== 'bounds' || parameterProgressProblem(bounds)
    || offset.kind !== 'number' || offset.id !== 'offset' || offset.operation !== 'subtract' || offset.value !== bounds.min
    || ratio.kind !== 'number' || ratio.id !== 'ratio' || ratio.operation !== 'divide' || ratio.value !== bounds.max - bounds.min) return;
  return { min: bounds.min, max: bounds.max };
}

export function parameterProgressSettings(project: Project, variableId: string) {
  const placement = parameterProgressPlacement(project, variableId);
  const components = gameRuntimeVisualPage(project)?.components ?? [];
  const member = components.find(item => item.id === placement.memberId);
  const locked = !!member && [member, ...uiAncestors(components, member.id)].some(item => item.editor?.locked);
  const saved = member && editableProgressRange(member);
  return { ...placement, member, saved, locked };
}

export function updateParameterProgress(project: Project, variableId: string, memberId: string, expected: ProgressRange, range: ProgressRange) {
  const { member, saved, locked } = parameterProgressSettings(project, variableId);
  const variable = project.variables.find(item => item.id === variableId);
  if (!variable || !member || member.id !== memberId || !saved || saved.min !== expected.min || saved.max !== expected.max) {
    throw new Error('进度条或数值来源已变化，请重新选择参数。');
  }
  if (locked) throw new Error('进度条或所属对象已锁定。');
  if (range.min === saved.min && range.max === saved.max) return;
  const { modifiers, initial } = parameterProgressSource(variable, range);
  const rows = member.propertyControls!.value.stack!.modifiers!;
  modifiers.forEach((item, index) => Object.assign(rows[index], item));
  member.value = initial;
}

function parameterFormat(variable: Variable): UiTextFormat {
  const label = variable.name.replace(/[\r\n\0]/g, ' ').trim().slice(0, 120);
  const format: UiTextFormat = { version: 1, prefix: `${label}　` };
  if (variable.type === 'number') {
    if (variable.setting?.display === 'percent') format.number = 'percent';
    else if (variable.setting?.unit) format.suffix = variable.setting.unit;
  }
  return format;
}

function displayRect(project: Project, components: UiComponent[], width: number, height: number, alignWith?: string) {
  const geometry = resolveUiLayout(components, project);
  const occupied = components.flatMap(component => {
    const rect = !component.objectId && geometry.get(component.id)?.bounds;
    return rect && rect.width > 0 && rect.height > 0 ? [rect] : [];
  });
  const sibling = alignWith && geometry.get(alignWith)?.bounds;
  const candidates = [];
  if (sibling && sibling.width > 0) {
    const left = sibling.x / project.width, top = (sibling.y + sibling.height) / project.height + .008;
    if (left >= 0 && sibling.x + sibling.width <= project.width && top >= 0 && top + height <= 1) {
      candidates.push({ x: left, y: top, width: sibling.width / project.width, height });
    }
  }
  for (const left of [.025, .975 - width, .5 - width / 2]) {
    for (let top = .11; top + height <= .96; top += height + .012) candidates.push({ x: left, y: top, width, height });
  }
  let best = candidates[0], least = Infinity;
  for (const candidate of candidates) {
    const overlap = occupied.reduce((total, rect) => {
      const horizontal = Math.min(rect.x + rect.width, (candidate.x + candidate.width) * project.width) - Math.max(rect.x, candidate.x * project.width);
      const vertical = Math.min(rect.y + rect.height, (candidate.y + height) * project.height) - Math.max(rect.y, candidate.y * project.height);
      return total + Math.max(0, horizontal) * Math.max(0, vertical);
    }, 0);
    if (!overlap) return candidate;
    if (overlap < least) { best = candidate; least = overlap; }
  }
  return best;
}

function addDisplay(project: Project, variableId: string, kind: 'text' | 'progress', range?: ProgressRange) {
  const placement = placementFor(project, variableId, kind);
  if (placement.problem) throw new Error(placement.problem);
  const { pageId, rootId, memberId } = placement;
  if (pageId && rootId && memberId) return { pageId, rootId, memberId };
  const variable = project.variables.find(item => item.id === variableId)!;
  const format = parameterFormat(variable);
  const text = formatUiText(variable.initial, format);
  const fontSize = Math.max(14, Math.round(project.height * .031));
  let patch: Partial<UiComponent>;
  if (kind === 'progress') {
    const { modifiers, initial } = parameterProgressSource(variable, range);
    patch = {
      name: `进度 · ${variable.name}`.slice(0, 120), text: '',
      value: initial,
      propertyControls: { value: { mode: 'follow', stack: { version: 1, type: 'number', base: { kind: 'variable', variableId }, modifiers } } },
      style: { background: '#111921d9', selectedBackground: '#4bd6b0' },
    };
  } else {
    patch = {
      name: `显示 · ${variable.name}`.slice(0, 120), text,
      propertyControls: { text: { mode: 'follow', parameterId: variable.id, format } },
      style: { fontSize, textColor: '#ffffff', background: '#111921d9', radius: Math.round(fontSize * .32), align: 'center' },
    };
  }
  const page = ensureGameRuntimeUiPage(project);
  const width = Math.min(.46, Math.max(.22, (Array.from(text).length + 3) * fontSize / project.width));
  const height = kind === 'progress' ? .023 : Math.min(.15, Math.max(.06, fontSize * 1.85 / project.height));
  const alignWith = kind === 'progress' ? parameterHudPlacement(project, variableId).rootId : undefined;
  const root = insertUiObject(project, page.id, kind, { ...patch, ...displayRect(project, page.components, width, height, alignWith) });
  const member = page.components.find(component => component.objectId === root.id && component.kind === kind)!;
  return { pageId: page.id, rootId: root.id, memberId: member.id };
}

export function createParameterHud(project: Project, variableId: string) {
  return addDisplay(project, variableId, 'text');
}

export function createParameterProgress(project: Project, variableId: string, range?: ProgressRange) {
  return addDisplay(project, variableId, 'progress', range);
}
