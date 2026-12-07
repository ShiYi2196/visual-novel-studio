import { z } from 'zod';

const identity = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

export const uiDialogueIndicatorSchema = z.strictObject({
  version: z.literal(1), targetId: identity.optional(), assetId: identity.optional(), parameterId: identity.optional(), width: z.number().finite().positive().optional(),
}).superRefine((indicator, context) => {
  if (indicator.assetId && indicator.parameterId) context.addIssue({ code: 'custom', path: ['parameterId'], message: '对白继续提示只能选择一种图片来源。' });
});
export type UiDialogueIndicator = z.infer<typeof uiDialogueIndicatorSchema>;

export function uiPageMediaAttachmentProblem(component: { dialogueIndicator?: UiDialogueIndicator; audioSource?: unknown; stageDisplay?: unknown; kind: string; objectId?: string; objectRoot?: boolean; repeat?: unknown; page: string }, _dialoguePresenter = false): string | undefined {
  if (!component.dialogueIndicator) return;
  if (component.kind !== 'panel' || !component.objectId || component.objectRoot || component.repeat) return '对白继续提示需要添加到普通对象上，不能作为对象本身或重复记录。';
  if (component.audioSource || component.stageDisplay) return '一个成员只能安装一种媒体组件。';
}
