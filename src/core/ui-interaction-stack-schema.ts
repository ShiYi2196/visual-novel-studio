import { z } from 'zod';
import { newGameOptionsSchema, storyEntryTargetSchema, storyEntryTransitionSchema } from './new-game-schema';
import { componentIdentitySchema as id, componentValueSchema } from './component-v2-schema';
import { playerPreferenceKeys } from './preferences';
import { uiConfirmationSchema, systemConfirmationKeys } from './ui-confirmation-schema';
import { uiActions } from './ui-controller-schema';
import { uiStackInputsSchema, uiValueItemTypeSchema, uiValuePageIdSchema, uiValueSourceAtoms, uiValueStackSchema, uiValueTypeMatches, uiValueTypeSchema, type UiValueStack } from './ui-value-stack-schema';

export const uiInteractionNodeTypes = ['runClickPlan', 'openDataDialog', 'finishDataDialog'] as const;
export const uiClickStepsBuiltinType = 'clickSteps';
const name = z.string().trim().min(1).max(120);
const label = z.string().max(120).refine(text => !!text.trim(), '名称不能为空。');
export const uiDialogActionSchema = z.strictObject({ id, label, role: z.enum(['accept', 'cancel', 'other']).optional() });
export const uiDialogActionsSchema = z.array(uiDialogActionSchema).max(64).superRefine((actions, context) => {
  const ids = new Set<string>(), roles = new Set<string>();
  actions.forEach((action, index) => {
    if (ids.has(action.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: '同一页面的弹窗结果标识不能重复。' });
    ids.add(action.id);
    if (!action.role || action.role === 'other') return;
    if (roles.has(action.role)) context.addIssue({ code: 'custom', path: [index, 'role'], message: '同一弹窗最多设置一个确认角色和一个取消角色。' });
    roles.add(action.role);
  });
  if (actions.length && (actions.find(action => action.role === 'accept')?.id ?? 'confirm') === (actions.find(action => action.role === 'cancel')?.id ?? 'cancel')) context.addIssue({ code: 'custom', message: '确认与取消不能解析为相同结果标识。' });
});
export const uiActionCategorySchema = z.string().trim().min(1).max(80);
export const uiPageCallableSchema = z.strictObject({ category: uiActionCategorySchema.optional(), description: z.string().trim().max(1000).optional() });
export const uiActionModuleSchema = z.strictObject({ version: z.literal(1), passOutputId: id.optional(), eventId: id.optional(), category: uiActionCategorySchema.optional() });
const booleanStack = uiValueStackSchema.refine(stack => stack.type === 'boolean', { path: ['type'], message: '条件需要开关类型。' });
const numberStack = uiValueStackSchema.refine(stack => stack.type === 'number', { path: ['type'], message: '时长或倍速需要数值类型。' });
const storyStack = uiValueStackSchema.refine(stack => stack.type === 'story', { path: ['type'], message: '播放剧情需要剧情位置。' });
const systemRouteSchema = uiConfirmationSchema.shape.routes.unwrap().valueType.extend({
  inputs: uiStackInputsSchema.optional(), acceptActionId: id.optional(), when: booleanStack.optional(),
});
export const uiInteractionConfirmationSchema = uiConfirmationSchema.extend({ routes: z.partialRecord(z.enum(systemConfirmationKeys), systemRouteSchema).optional() }).superRefine((settings, context) => {
  for (const key of systemConfirmationKeys) {
    const route = settings.routes?.[key];
    if (!route) continue;
    const check = (stack: UiValueStack, path: string[]) => {
      for (const atom of uiValueSourceAtoms(stack.base)) {
        if (atom.kind === 'system' && atom.field !== 'message' && atom.field !== 'operation' && !['overwriteSave', 'deleteSave', 'loadSave'].includes(key)) context.addIssue({ code: 'custom', path: ['routes', key, ...path, 'base'], message: '只有存读档操作提供存档槽上下文。' });
        if (['design', 'pageInput', 'pageState', 'row', 'stepOutput', 'planInput'].includes(atom.kind) || atom.kind === 'content' && atom.binding === 'confirmation') context.addIssue({ code: 'custom', path: ['routes', key, ...path, 'base'], message: '全局系统确认不能读取某个页面实例、列表行或点击步骤的数据。' });
      }
    };
    if (route.when) check(route.when, ['when']);
    for (const [inputId, value] of Object.entries(route.inputs ?? {})) check(value, ['inputs', inputId]);
  }
});
export type UiInteractionConfirmation = z.infer<typeof uiInteractionConfirmationSchema>;
export type UiDialogAction = z.infer<typeof uiDialogActionSchema>;
export type UiActionModule = z.infer<typeof uiActionModuleSchema>;

const step = { id, enabled: z.boolean().optional() };
const condition = z.strictObject({ ...step, kind: z.literal('condition'), condition: booleanStack });
const dialog = z.strictObject({ ...step, kind: z.literal('dialog'), pageId: uiValuePageIdSchema, inputs: uiStackInputsSchema.optional(), passActionId: id.optional(), confirms: z.enum(['quit', 'mainMenu', 'resetPreferences']).optional() });
const operations = [
  z.strictObject({ ...step, kind: z.literal('setVariable'), variableId: id, value: uiValueStackSchema }),
  z.strictObject({ ...step, kind: z.literal('animation'), targetId: id.optional(), presetId: id, duration: numberStack.optional(), speed: numberStack.optional(), wait: z.boolean().optional() }),
  z.strictObject({ ...step, kind: z.literal('sound'), asset: uiValueStackSchema.refine(stack => stack.type === 'asset', { path: ['type'], message: '音效步骤需要声音素材引用。' }) }),
  z.strictObject({ ...step, kind: z.literal('builtin'), action: z.enum(uiActions).exclude(['blueprint']), newGame: newGameOptionsSchema.optional(), preference: z.enum(playerPreferenceKeys).optional(), characterId: id.optional(), value: uiValueStackSchema.optional() }).superRefine((row, context) => {
    if (row.newGame && row.action !== 'start') context.addIssue({ code: 'custom', path: ['newGame'], message: '只有开始新游戏可以配置初始化与剧情入口。' });
    if (row.action === 'setPlayerPreference' ? !row.preference || !row.value : row.preference !== undefined || row.value !== undefined) context.addIssue({ code: 'custom', path: ['preference'], message: '仅设置玩家设置的步骤可以指定设置和写入值，且两项必须同时填写。' });
    if (row.characterId && row.preference !== 'characterVolume') context.addIssue({ code: 'custom', path: ['characterId'], message: '只有角色单独音量可以选择角色。' });
  }),
  z.strictObject({ ...step, kind: z.literal('blueprint'), graphId: id, inputs: uiStackInputsSchema.optional() }),
  z.strictObject({ ...step, kind: z.literal('module'), graphId: id, inputs: uiStackInputsSchema.optional() }),
  z.strictObject({ ...step, kind: z.literal('plan'), planId: id, inputs: uiStackInputsSchema.optional() }),
  z.strictObject({ ...step, kind: z.literal('playStory'), nodeId: id.optional(), entry: storyEntryTargetSchema.optional(), transition: storyEntryTransitionSchema.optional(), target: storyStack.optional(), dialoguePageId: uiValuePageIdSchema.optional(), mode: z.enum(['call', 'jump']) })
    .refine(row => [row.nodeId, row.entry, row.target].filter(Boolean).length === 1, { path: ['target'], message: '请选择一个固定剧情入口或剧情位置来源。' }),
  z.strictObject({ ...step, kind: z.literal('finishDialog'), actionId: id, outputs: uiStackInputsSchema.optional() }),
  z.strictObject({ ...step, kind: z.literal('stop') }),
  z.strictObject({ ...step, kind: z.literal('noop') }),
] as const;
const atomicStepSchema = z.discriminatedUnion('kind', [...operations]);
export type UiClickStep = z.infer<typeof atomicStepSchema>
  | (z.infer<typeof condition> & { branches?: { value: boolean; steps: UiClickStep[] }[] })
  | (z.infer<typeof dialog> & { branches?: { value: string; steps: UiClickStep[] }[] })
  | { id: string; enabled?: boolean; kind: 'sequence'; steps: UiClickStep[] };
export type UiClickLeafStep = UiClickStep;
export const maxUiActionDepth = 16;
const recursiveActionSchema: z.ZodType<UiClickStep> = z.lazy(() => z.discriminatedUnion('kind', [
  condition.extend({ branches: z.array(z.strictObject({ value: z.boolean(), steps: z.array(recursiveActionSchema).max(64) })).max(2).optional() }),
  dialog.extend({ branches: z.array(z.strictObject({ value: id, steps: z.array(recursiveActionSchema).max(64) })).max(64).optional() }),
  z.strictObject({ ...step, kind: z.literal('sequence'), steps: z.array(recursiveActionSchema).max(256) }),
  ...operations,
]));
export const uiClickStepSchema = z.preprocess((value, context) => {
  const pending: { value: unknown; depth: number; path: (string | number)[] }[] = [{ value, depth: 0, path: [] }];
  let count = 0;
  while (pending.length) {
    const current = pending.pop()!;
    if (current.depth > maxUiActionDepth || ++count > 512) {
      context.addIssue({ code: 'custom', path: current.path, message: current.depth > maxUiActionDepth ? '动作嵌套最多 16 层。' : '每份步骤资源最多 512 步。' });
      return z.NEVER;
    }
    if (!current.value || typeof current.value !== 'object') continue;
    const row = current.value as Record<string, unknown>;
    const add = (rows: unknown, path: (string | number)[]) => {
      if (Array.isArray(rows)) rows.slice(0, 513).forEach((value, index) => pending.push({ value, depth: current.depth + 1, path: [...current.path, ...path, index] }));
    };
    if (row.kind === 'sequence') add(row.steps, ['steps']);
    if ((row.kind === 'condition' || row.kind === 'dialog') && Array.isArray(row.branches)) row.branches.slice(0, 65).forEach((branch, index) => {
      if (branch && typeof branch === 'object') add(branch.steps, ['branches', index, 'steps']);
    });
  }
  return value;
}, recursiveActionSchema);
export const uiClickLeafStepSchema = uiClickStepSchema;

const port = { id, name, type: uiValueTypeSchema, itemType: uiValueItemTypeSchema.optional(), defaultValue: componentValueSchema.optional() };
const inputPort = z.strictObject(port);
const outputPort = z.strictObject({ ...port, value: uiValueStackSchema });
export type UiClickPlanInput = z.infer<typeof inputPort>;
export type UiClickPlanOutput = z.infer<typeof outputPort>;
const rawPlan = z.strictObject({
  version: z.literal(1), id, name, description: z.string().max(2000).optional(), reusable: z.boolean().optional(),
  inputs: z.array(inputPort).max(128).optional(), outputs: z.array(outputPort).max(32).optional(), steps: z.array(uiClickStepSchema).max(256),
});
export type UiClickPlan = z.infer<typeof rawPlan>;

export function uiClickStepValues(row: UiClickStep | UiClickLeafStep): [string[], UiValueStack][] {
  if (row.kind === 'condition') return [[['condition'], row.condition]];
  if (row.kind === 'sound') return [[['asset'], row.asset]];
  if (row.kind === 'setVariable' || row.kind === 'builtin') return row.value ? [[['value'], row.value]] : [];
  if (row.kind === 'animation') return (['duration', 'speed'] as const).flatMap(key => row[key] ? [[[key], row[key]] as [string[], UiValueStack]] : []);
  if (row.kind === 'playStory') return row.target ? [[['target'], row.target]] : [];
  const field = row.kind === 'finishDialog' ? 'outputs' : 'inputs';
  const inputs = row.kind === 'finishDialog' ? row.outputs : 'inputs' in row ? row.inputs : undefined;
  return Object.entries(inputs ?? {}).map(([key, value]) => [[field, key], value]);
}

export const uiClickPlanSchema = rawPlan.superRefine((plan, context) => {
  const report = (path: (number | string)[], message: string) => context.addIssue({ code: 'custom', path, message });
  for (const direction of ['inputs', 'outputs'] as const) {
    const portIds = new Set<string>();
    plan[direction]?.forEach((port, index) => {
      if (portIds.has(port.id)) report([direction, index, 'id'], '同一方向的端口标识不能重复。');
      portIds.add(port.id);
      if (port.itemType !== undefined && port.type !== 'list') report([direction, index, 'itemType'], '仅列表可以指定项目类型。');
      if (port.defaultValue !== undefined && !uiValueTypeMatches(port.type, port.defaultValue, port.itemType)) report([direction, index, 'defaultValue'], '默认值与声明类型不符。');
    });
  }
  plan.outputs?.forEach((port, index) => {
    if (port.value.type !== port.type || port.itemType && port.value.itemType !== port.itemType) report(['outputs', index, 'value'], '结果来源与输出类型不符。');
  });
  const visited = new Set<string>(), inputs = new Set(plan.inputs?.map(port => port.id));
  const check = (stack: UiValueStack, available: ReadonlyMap<string, UiClickLeafStep>, path: (number | string)[]) => {
    for (const atom of uiValueSourceAtoms(stack.base)) {
      if (atom.kind === 'design') report([...path, 'base'], '步骤没有属性设计值，请选择其他来源。');
      if (atom.kind === 'planInput' && !inputs.has(atom.inputId)) report([...path, 'base'], `步骤预设未声明输入「${atom.inputId}」。`);
      if (atom.kind !== 'stepOutput') continue;
      const producer = available.get(atom.stepId);
      if (!producer) report([...path, 'base'], `只能读取当前执行路径上先前启用的步骤「${atom.stepId}」的结果。`);
      else if (!['dialog', 'module', 'blueprint', 'plan'].includes(producer.kind) && !(['condition', 'setVariable'].includes(producer.kind) && atom.outputId === 'value')) report([...path, 'base'], `此步骤未提供结果「${atom.outputId}」。`);
    }
  };
  const walk = (rows: UiClickStep[], scope: Map<string, UiClickLeafStep>, parent: (number | string)[], depth = 0) => {
    if (depth > maxUiActionDepth) { report(parent, '动作嵌套最多 16 层。'); return; }
    rows.forEach((row, index) => {
      const path = [...parent, index];
      if (visited.has(row.id)) report([...path, 'id'], '同一步骤资源中，主步骤与分支步骤的标识不能重复。');
      visited.add(row.id);
      for (const [key, value] of uiClickStepValues(row)) check(value, scope, [...path, ...key]);
      if (row.enabled !== false) scope.set(row.id, row);
      if (row.kind === 'sequence') walk(row.steps, new Map(scope), [...path, 'steps'], depth + 1);
      if ((row.kind === 'condition' || row.kind === 'dialog') && row.branches?.length) {
        if (row.kind === 'dialog' && row.passActionId) report([...path, 'passActionId'], '有结果分支时，不再同时设置直线放行结果。');
        const values = new Set<boolean | string>();
        row.branches.forEach((branch, branchIndex) => {
          if (values.has(branch.value)) report([...path, 'branches', branchIndex, 'value'], '分支的匹配值不能重复。');
          values.add(branch.value);
          walk(branch.steps, new Map(scope), [...path, 'branches', branchIndex, 'steps'], depth + 1);
        });
      }
    });
  };
  const available = new Map<string, UiClickLeafStep>();
  walk(plan.steps, available, ['steps']);
  if (visited.size > 512) report(['steps'], '含分支在内，每份步骤资源最多 512 步。');
  plan.outputs?.forEach((port, index) => check(port.value, available, ['outputs', index, 'value']));
});

export const uiClickPlanLibrarySchema = z.array(uiClickPlanSchema).max(4096).superRefine((plans, context) => {
  const indices = new Map<string, number>();
  plans.forEach((plan, index) => {
    if (indices.has(plan.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: '按钮步骤资源的标识不能重复。' });
    indices.set(plan.id, index);
  });
  const cache = new Map<string, { branches: number; calls: number }>();
  const active = new Set<string>();
  const height = (plan: UiClickPlan): { branches: number; calls: number } => {
    const ready = cache.get(plan.id);
    if (ready !== undefined) return ready;
    active.add(plan.id);
    let depth = 0, calls = 1;
    const inspect = (rows: UiClickStep[], base: number, parent: (number | string)[]) => {
      rows.forEach((row, index) => {
        const path = [...parent, index];
        if (row.kind === 'plan') {
          const targetIndex = indices.get(row.planId);
          if (targetIndex === undefined) return;
          const target = plans[targetIndex];
          const message = !target.reusable ? '步骤只能调用已另存为可复用预设的资源。' : active.has(target.id) ? '步骤预设不能直接或间接调用自身。' : active.size >= 32 ? '步骤预设最多允许 32 层调用。' : undefined;
          if (message) context.addIssue({ code: 'custom', path: [...path, 'planId'], message });
          else {
            const targetHeight = height(target), total = base + targetHeight.branches;
            calls = Math.max(calls, 1 + targetHeight.calls);
            if (1 + targetHeight.calls > 32) context.addIssue({ code: 'custom', path: [...path, 'planId'], message: '步骤预设最多允许 32 层调用。' });
            if (total > maxUiActionDepth) context.addIssue({ code: 'custom', path: [...path, 'planId'], message: '展开后的动作嵌套最多 16 层。' });
            depth = Math.max(depth, total);
          }
        } else if (row.kind === 'sequence') {
          depth = Math.max(depth, base + 1);
          inspect(row.steps, base + 1, [...path, 'steps']);
        } else if ((row.kind === 'condition' || row.kind === 'dialog') && row.branches?.length) {
          depth = Math.max(depth, base + 1);
          row.branches.forEach((branch, branchIndex) => inspect(branch.steps, base + 1, [...path, 'branches', branchIndex, 'steps']));
        }
      });
    };
    inspect(plan.steps, 0, [indices.get(plan.id)!, 'steps']);
    const result = { branches: depth, calls };
    active.delete(plan.id); cache.set(plan.id, result);
    return result;
  };
  plans.forEach(height);
});
