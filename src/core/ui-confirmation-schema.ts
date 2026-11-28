import { z } from 'zod';
import type { UiPageInterface, UiPageParameter } from './model';
import { blueprintValueSchema } from './ui-transform-value';

export const defaultConfirmationPageId = 'ui:messageBox';
const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(value => !['constructor', 'prototype'].includes(value));
const pageId = z.union([id, z.string().regex(/^ui:[a-zA-Z]+$/)]);
export const transformInputSchema = z.strictObject({ pageId, parameterId: id });
export const confirmBeforeClickSchema = z.strictObject({
  pageId: pageId.optional(), inputs: z.record(id, blueprintValueSchema).refine(values => Object.keys(values).length <= 128).optional(),
});
export const systemConfirmationKeys = ['quit', 'mainMenu', 'overwriteSave', 'deleteSave', 'loadSave', 'resetPreferences'] as const;
export type SystemConfirmationKey = typeof systemConfirmationKeys[number];
export const systemConfirmationNames: Record<SystemConfirmationKey, string> = {
  quit: '退出游戏', mainMenu: '返回标题', overwriteSave: '覆盖存档', deleteSave: '删除存档', loadSave: '读取存档', resetPreferences: '恢复初始设置',
};
const routeSchema = z.strictObject({ enabled: z.boolean().optional(), message: z.string().max(4096).optional(), pageId: pageId.optional() });
export const uiConfirmationSchema = z.strictObject({
  routes: z.partialRecord(z.enum(systemConfirmationKeys), routeSchema).optional(), cancelOnEscape: z.boolean().optional(), cancelOnBackdrop: z.boolean().optional(),
});
export const dialogMotionSchema = z.strictObject({
  preset: z.enum(['none', 'fade', 'scale', 'slide']), duration: z.number().finite().min(0).max(10), windowId: id.optional(),
});
export type UiConfirmation = z.infer<typeof uiConfirmationSchema>;
export type UiDialogMotion = z.infer<typeof dialogMotionSchema>;
export type ConfirmBeforeClick = z.infer<typeof confirmBeforeClickSchema>;
export type UiTransformInput = z.infer<typeof transformInputSchema>;

export function confirmationComponentProblem(component: { objectRoot?: boolean; kind: string; transformInput?: UiTransformInput; confirmBeforeClick?: ConfirmBeforeClick }) {
  if (component.transformInput && !component.objectRoot) return { field: 'transformInput', message: '请在对象根的「位置与大小」关联界面变换，同对象组件共用根的变换。' };
  if (component.confirmBeforeClick && component.kind !== 'button') return { field: 'confirmBeforeClick', message: '只有按钮或点击交互组件可以设置执行前二次确认。' };
}

export function confirmationMessageParameter(): UiPageParameter {
  return { id: 'message', name: '提示文字', direction: 'input', dataType: 'string', required: false, defaultValue: '' };
}
export function confirmationResultParameter(): UiPageParameter {
  return { id: 'confirmed', name: '是否确认', direction: 'output', dataType: 'boolean', required: false, defaultValue: false };
}
export function baseConfirmationInterface(): UiPageInterface {
  return { version: 1, inputs: [confirmationMessageParameter()], outputs: [confirmationResultParameter()] };
}
