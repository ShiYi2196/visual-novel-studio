import { z } from 'zod';
import { projectSchema, themeSchema, uiComponentSchema, uiInstanceSchema, customUiPageSchema, uiComponentLimit } from './model';
import { canStoreUiTemplates, iconScaleFormat, iconScaleVersionMessage, projectContentVersionProblem, uiTemplateVersionMessage } from './project-format';
import { uiControllerOwnerProblem } from './ui-controller-schema';
import { uiStageDisplayAttachmentProblem } from './ui-stage-display';
import { uiPageMediaAttachmentProblem } from './ui-page-media-schema';
import { confirmationComponentProblem } from './ui-confirmation-schema';
import { checkStoryObjectIdentities } from './story-object-schema';

// Drafts may contain unfinished UI bindings and hierarchy edits. Keep field
// validation while deferring cross-field checks until the author saves.
const components = z.array(z.object(uiComponentSchema.shape).superRefine((component, context) => {
  const confirmationProblem = confirmationComponentProblem(component);
  if (confirmationProblem) context.addIssue({ code: 'custom', path: [confirmationProblem.field], message: confirmationProblem.message });
  const problem = uiControllerOwnerProblem(component);
  if (problem) context.addIssue({ code: 'custom', path: ['controller'], message: problem });
  const stageDisplayProblem = uiStageDisplayAttachmentProblem(component);
  if (stageDisplayProblem) context.addIssue({ code: 'custom', path: ['stageDisplay'], message: stageDisplayProblem });
  const pageMediaProblem = uiPageMediaAttachmentProblem(component, component.page === 'custom');
  if (pageMediaProblem) context.addIssue({ code: 'custom', path: ['dialogueIndicator'], message: pageMediaProblem });
})).max(uiComponentLimit).default([]);
export const projectDraftSchema = z.object(projectSchema.shape).extend({ ui: themeSchema.extend({
  components,
  instances: z.array(uiInstanceSchema.extend({ components })).max(64).optional(),
  customPages: z.array(customUiPageSchema.safeExtend({ components })).max(64).default([]),
}) }).refine(canStoreUiTemplates, { path: ['schemaVersion'], message: uiTemplateVersionMessage })
  .superRefine((project, context) => {
    checkStoryObjectIdentities(project, context);
    const versionProblem = projectContentVersionProblem(project);
    if (versionProblem) context.addIssue({ code: 'custom', path: ['schemaVersion'], message: versionProblem });
  })
  .refine(project => project.schemaVersion >= iconScaleFormat(project.exportSettings), { path: ['schemaVersion'], message: iconScaleVersionMessage });

export const projectRecoveryOptionsSchema = z.strictObject({
  projectDirty: z.boolean().optional(),
  clear: z.boolean().optional(),
});

export function parseRecoveryProjectData(input: unknown): ReturnType<typeof projectSchema.safeParse> {
  const strict = projectSchema.safeParse(input);
  if (strict.success || !strict.error.issues.every(issue => {
    const path = issue.path;
    if (issue.code !== 'custom' || path[0] !== 'ui') return false;
    const field = path[1] === 'components' ? 3 : ['customPages', 'instances'].includes(String(path[1])) && path[3] === 'components' ? 5 : -1;
    if (field < 0 || typeof path[field - 1] !== 'number') return false;
    return path.length === field + 1 && ['blueprintId', 'parentId', 'objectId', 'preference', 'preferenceValue'].includes(String(path[field])) ||
      path[field] === 'selector' && path[field + 1] === 'options' && typeof path[field + 2] === 'number' && path[field + 3] === 'value';
  })) return strict;
  return projectDraftSchema.safeParse(input);
}
