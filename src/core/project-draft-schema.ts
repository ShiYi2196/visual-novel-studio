import { z } from 'zod';
import { projectSchema, themeSchema, uiComponentSchema, uiInstanceSchema, customUiPageSchema, uiComponentLimit } from './model';
import { canStoreUiTemplates, iconScaleFormat, iconScaleVersionMessage, projectContentVersionProblem, uiTemplateVersionMessage } from './project-format';
import { uiControllerOwnerProblem } from './ui-controller-schema';
import { uiStageDisplayAttachmentProblem } from './ui-stage-display';
import { uiPageMediaAttachmentProblem } from './ui-page-media-schema';
import { confirmationComponentProblem } from './ui-confirmation-schema';

// Drafts may contain unfinished UI bindings and hierarchy edits. Keep field
// validation while deferring cross-field checks until the author saves.
const components = z.array(z.object(uiComponentSchema.shape).superRefine((component, context) => {
  const confirmationProblem = confirmationComponentProblem(component);
  if (confirmationProblem) context.addIssue({ code: 'custom', path: [confirmationProblem.field], message: confirmationProblem.message });
  const problem = uiControllerOwnerProblem(component);
  if (problem) context.addIssue({ code: 'custom', path: ['controller'], message: problem });
  const stageDisplayProblem = uiStageDisplayAttachmentProblem(component);
  if (stageDisplayProblem) context.addIssue({ code: 'custom', path: ['stageDisplay'], message: stageDisplayProblem });
  const pageMediaProblem = uiPageMediaAttachmentProblem(component);
  if (pageMediaProblem) context.addIssue({ code: 'custom', path: [component.pageAudio ? 'pageAudio' : component.pageSound ? 'pageSound' : 'dialogueIndicator'], message: pageMediaProblem });
})).max(uiComponentLimit).default([]);
export const projectDraftSchema = z.object(projectSchema.shape).extend({ ui: themeSchema.extend({
  components,
  instances: z.array(uiInstanceSchema.extend({ components })).max(64).optional(),
  customPages: z.array(customUiPageSchema.extend({ components })).max(64).default([]),
}) }).refine(canStoreUiTemplates, { path: ['schemaVersion'], message: uiTemplateVersionMessage })
  .superRefine((project, context) => {
    const versionProblem = projectContentVersionProblem(project);
    if (versionProblem) context.addIssue({ code: 'custom', path: ['schemaVersion'], message: versionProblem });
  })
  .refine(project => project.schemaVersion >= iconScaleFormat(project.exportSettings), { path: ['schemaVersion'], message: iconScaleVersionMessage });

export const projectRecoveryOptionsSchema = z.object({
  uiDraft: projectDraftSchema.optional(),
  projectDirty: z.boolean().optional(),
  clear: z.boolean().optional(),
});
