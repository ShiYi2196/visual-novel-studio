import { z } from 'zod';
import { playerPreferenceKeys, validPlayerPreference } from './preferences';
import type { UiComponent } from './model';

export const uiTextBindings = ['title', 'speaker', 'dialogue', 'tooltip', 'confirmation', 'minigameTitle', 'minigamePrompt', 'minigameStatus'] as const;
export const uiActions = ['start', 'load', 'preferences', 'gallery', 'music', 'quit', 'save', 'history', 'auto', 'skip',
  'return', 'mainMenu', 'rollback', 'window', 'fullscreen', 'mute', 'skipSeen', 'skipAll', 'transitions', 'advanceDialogue',
  'pause', 'chapterSelect', 'voiceCollection', 'flowchart', 'staff', 'blueprint', 'hideInterface',
  'musicPrevious', 'musicNext', 'musicPlayPause', 'musicStop', 'musicLoop', 'musicShuffle', 'setPlayerPreference', 'resetPreferences', 'voiceSettings', 'confirmYes', 'confirmNo', 'minigameSuccess', 'minigameFailure', 'minigameCancel'] as const;
export const uiControllerViews = ['choiceList', 'saveSlots', 'pauseMenu', 'historyList', 'galleryGrid', 'musicTrackList', 'voiceCollection',
  'chapterList', 'chapterTitle', 'messageBox', 'staffRoll', 'keyboard', 'flowchart', 'gameOver'] as const;
export const uiControllerDisplayProperties = ['text', 'value', 'visible', 'asset'] as const;

const resourceId = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const uiControllerPageIdSchema = z.union([resourceId, z.string().regex(/^ui:[a-zA-Z]+$/)]);
const target = { targetId: resourceId };
const actionShape = {
  kind: z.literal('action'), action: z.enum(uiActions),
  blueprintId: resourceId.optional(), preference: z.enum(playerPreferenceKeys).optional(),
  preferenceValue: z.union([z.string(), z.number().finite(), z.boolean()]).optional(), characterId: resourceId.optional(),
};
const textShape = { kind: z.literal('text'), binding: z.enum(uiTextBindings) };
const viewShape = { kind: z.literal('view'), view: z.enum(uiControllerViews) };
const preferenceShape = { kind: z.literal('preference'), preference: z.enum(playerPreferenceKeys), characterId: resourceId.optional() };
const inputShape = { kind: z.literal('input'), parameterId: resourceId };
const displayShape = { kind: z.literal('display'), property: z.enum(uiControllerDisplayProperties), parameterId: resourceId };
const pageInputShape = { kind: z.literal('pageInput'), pageId: uiControllerPageIdSchema, parameterId: resourceId, property: z.enum(uiControllerDisplayProperties) };
const pageOutputShape = { kind: z.literal('pageOutput'), pageId: uiControllerPageIdSchema, parameterId: resourceId };
const stageShape = { kind: z.literal('stage') };
const stageDisplayShape = { kind: z.literal('stageDisplay') };

export const uiControllerSlotSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject(textShape), z.strictObject(actionShape), z.strictObject(viewShape), z.strictObject(preferenceShape),
  z.strictObject(inputShape), z.strictObject(displayShape), z.strictObject(pageInputShape), z.strictObject(pageOutputShape), z.strictObject(stageShape),
  z.strictObject(stageDisplayShape),
]).superRefine(controllerSourceIssues);
export type UiControllerSlotSource = z.infer<typeof uiControllerSlotSourceSchema>;

function controllerSourceIssues(route: UiControllerSlotSource, context: z.RefinementCtx) {
  const issue = (field: string, message: string) => context.addIssue({ code: 'custom', path: [field], message });
  if (route.kind === 'action') {
    if (route.action === 'blueprint' && !route.blueprintId) issue('blueprintId', '请选择按钮要执行的蓝图。');
    if (route.action !== 'blueprint' && route.blueprintId !== undefined) issue('blueprintId', '只有调用蓝图的操作可以指定蓝图。');
    if (route.action === 'setPlayerPreference') {
      if (!route.preference) issue('preference', '请选择按钮要写入的玩家设置。');
      else if (!validPlayerPreference(route.preference, route.preferenceValue)) issue('preferenceValue', '请为所选玩家设置填写有效的值。');
    } else {
      if (route.preference !== undefined) issue('preference', '只有写入玩家设置的操作可以指定设置。');
      if (route.preferenceValue !== undefined) issue('preferenceValue', '只有写入玩家设置的操作可以指定固定值。');
    }
  }
  if ((route.kind === 'preference' || route.kind === 'action') && route.characterId && (route.preference !== 'characterVolume' || route.kind === 'action' && route.action !== 'setPlayerPreference')) {
    issue('characterId', '只有角色单独音量需要选择角色。');
  }
}

export const uiControllerRouteSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...target, ...textShape }), z.strictObject({ ...target, ...actionShape }), z.strictObject({ ...target, ...viewShape }),
  z.strictObject({ ...target, ...preferenceShape }), z.strictObject({ ...target, ...inputShape }), z.strictObject({ ...target, ...displayShape }),
  z.strictObject({ ...target, ...pageInputShape }), z.strictObject({ ...target, ...pageOutputShape }), z.strictObject({ ...target, ...stageShape }),
  z.strictObject({ ...target, ...stageDisplayShape }),
]).superRefine(controllerSourceIssues);

export const uiControllerRouteLimit = 1024;
export const uiControllerSchema = z.strictObject({ version: z.literal(1), enabled: z.boolean().optional(), routes: z.array(uiControllerRouteSchema).max(uiControllerRouteLimit),
  openSlots: z.array(uiControllerSlotSourceSchema).min(1).max(uiControllerRouteLimit).optional(),
}).refine(controller => controller.routes.length + (controller.openSlots?.length ?? 0) <= uiControllerRouteLimit, '控制器槽位总数超过上限。');
export type UiControllerRoute = z.infer<typeof uiControllerRouteSchema>;
export type UiController = z.infer<typeof uiControllerSchema>;

export function uiControllerWritesContent(route: UiControllerSlotSource, component: UiComponent) {
  if (route.kind === 'text') return component.kind === 'text';
  if (route.kind === 'display' || route.kind === 'pageInput') {
    return component.kind === 'text' && route.property === 'text' || component.kind === 'image' && route.property === 'asset';
  }
  return false;
}

export function uiControllerSlotSource({ targetId: _targetId, ...source }: UiControllerRoute): UiControllerSlotSource { return source; }

export function uiControllerOwnerProblem(component: { controller?: UiController; objectRoot?: boolean; kind: string; objectId?: string }): string | undefined {
  if (component.controller && (!component.objectRoot || component.kind !== 'panel' || component.objectId)) return '页面控制器只能添加到空对象上。';
}

export function remapUiControllerTargets(component: UiComponent, ids: ReadonlyMap<string, string>, retained?: ReadonlySet<string>): UiController | undefined {
  if (!component.controller) return undefined;
  return { ...component.controller, routes: component.controller.routes.map(route => {
    const targetId = ids.get(route.targetId);
    if (targetId !== undefined) return { ...route, targetId };
    if (!retained?.has(route.targetId)) throw new Error(`页面控制器“${component.name || component.id}”还引用未选中的对象或组件“${route.targetId}”。请一并选择目标，或先解除这条联动。`);
    return { ...route };
  }) };
}
