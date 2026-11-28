import { z } from 'zod';

const identity = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

export const uiPageAudioSchema = z.strictObject({
  version: z.literal(1), assetId: identity.optional(), loop: z.boolean().default(true),
  volume: z.number().min(0).max(1).default(1), fadeIn: z.number().finite().nonnegative().default(.3),
  fadeOut: z.number().finite().nonnegative().default(.3),
  onClose: z.enum(['restore', 'stop', 'keep']).default('restore'),
});
export const uiDialogueIndicatorSchema = z.strictObject({
  version: z.literal(1), targetId: identity.optional(), assetId: identity.optional(), width: z.number().finite().positive().optional(),
});
export const uiPageSoundSchema = z.strictObject({
  version: z.literal(1), hoverSoundId: identity.nullable().optional(), clickSoundId: identity.nullable().optional(),
});
export type UiPageAudio = z.infer<typeof uiPageAudioSchema>;
export type UiDialogueIndicator = z.infer<typeof uiDialogueIndicatorSchema>;
export type UiPageSound = z.infer<typeof uiPageSoundSchema>;

export function uiPageMediaAttachmentProblem(component: { pageAudio?: UiPageAudio; dialogueIndicator?: UiDialogueIndicator; pageSound?: UiPageSound; stageDisplay?: unknown; kind: string; objectId?: string; objectRoot?: boolean; repeat?: unknown; page: string }): string | undefined {
  if (!component.pageAudio && !component.dialogueIndicator && !component.pageSound) return;
  if (component.kind !== 'panel' || !component.objectId || component.objectRoot || component.repeat) return '页面音乐、页面交互音效和对白继续提示需要添加到普通对象上，不能作为对象本身或重复记录。';
  if ([component.pageAudio, component.dialogueIndicator, component.pageSound, component.stageDisplay].filter(Boolean).length !== 1) return '一个成员只能安装一种页面媒体组件。';
  if (component.dialogueIndicator && component.page !== 'say') return '对白继续提示只能用于对话页面。';
}
