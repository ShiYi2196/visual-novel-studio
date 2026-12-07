import type { Project, UiComponent, UiDialogMotion } from './model';
import { uiLayoutValues } from './ui-layout';
import { confirmationTextIsBound } from './ui-native-confirmation';
import { uiBackdropParts, uiConfirmationWindow } from './ui-page-backdrop';
import { uiClickStepsMount } from './ui-click-steps';

export function previewConfirmationParts(project: Project, components: UiComponent[], pageId: string, motion?: UiDialogMotion) {
  const parts = uiBackdropParts(project, components, pageId);
  const window = uiConfirmationWindow(components, pageId, parts, motion, project.ui.pageInterfaces?.[pageId]);
  const cancelGroups = new Map<string, string | undefined>();
  for (const button of components.filter(component => component.kind === 'button' && component.action === 'confirmNo')) {
    const owner = button.objectId, root = owner && !parts.maskIds.has(owner) && owner !== window?.id ? owner : button.id;
    const label = components.find(component => component.kind === 'text' && (component.parentId === button.id || owner && component.objectId === owner) && confirmationTextIsBound(component));
    cancelGroups.set(root, label?.id ?? (confirmationTextIsBound(button) ? button.id : undefined));
  }
  const backdropSteps = components.some(component => component.kind === 'button' && parts.maskIds.has(component.id) && uiClickStepsMount(component));
  return { windowId: window?.id, backdropAction: parts.actionIds.length > 0 || backdropSteps, backdropContentIds: parts.contentIds, cancelGroups, motion };
}

export function previewConfirmationProgress(time: number, openedAt: number, duration: number, exit?: { at: number; progress: number }) {
  if (!duration) return 1;
  const fraction = Math.max(0, Math.min(1, (time - (exit ? exit.at - duration : openedAt)) / duration));
  return exit ? exit.progress * (1 - fraction ** 2) : 1 - (1 - fraction) ** 2;
}

export function previewConfirmationMotion(component: UiComponent, preset: UiDialogMotion['preset'], progress: number, viewport: { width: number; height: number }) {
  if (preset === 'none' || progress === 1) return component;
  let { x, y, layout } = component;
  if (preset === 'slide') y += Math.round((1 - progress) * Math.min(56, viewport.height * .075)) / viewport.height;
  if (preset === 'scale') {
    const { scaleX, scaleY, pivotX, pivotY, rotation } = uiLayoutValues(component);
    const factor = .86 + .14 * progress, angle = rotation * Math.PI / 180;
    const dx = (.5 - pivotX) * component.width * viewport.width * scaleX, dy = (.5 - pivotY) * component.height * viewport.height * scaleY;
    x += Math.round((1 - factor) * (Math.cos(angle) * dx - Math.sin(angle) * dy)) / viewport.width;
    y += Math.round((1 - factor) * (Math.sin(angle) * dx + Math.cos(angle) * dy)) / viewport.height;
    layout = { ...layout, version: 1, scaleX: scaleX * factor, scaleY: scaleY * factor };
  }
  return { ...component, x, y, layout, style: { ...component.style, opacity: (component.style?.opacity ?? 1) * progress } };
}
