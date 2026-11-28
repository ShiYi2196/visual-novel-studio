import type { Project, UiComponent, UiDialogMotion } from './model';
import { confirmationMessageReceiver } from './ui-native-confirmation';
import { uiLayoutValues } from './ui-layout';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { uiClickHandlers } from './ui-logic';
import { uiBehaviorDispatchKey, uiBehaviorPageDispatch } from './ui-behavior-dispatch';

export function previewConfirmationParts(project: Project, components: UiComponent[], pageId: string, motion?: UiDialogMotion) {
  const byId = new Map(components.map(component => [component.id, component]));
  const rootOf = (part?: UiComponent) => {
    const seen = new Set<string>();
    while (part && !seen.has(part.id)) {
      seen.add(part.id);
      const parent = byId.get(part.objectId ?? part.parentId ?? '');
      if (!parent) return part;
      part = parent;
    }
  };
  const roots = components.filter(component => !component.parentId && !component.objectId);
  const masks = new Set(roots.filter(component => component.x === 0 && component.y === 0 && component.width >= 1 && component.height >= 1).map(component => component.id));
  const messageRoot = rootOf(components.find(component => confirmationMessageReceiver(component, pageId)));
  const window = roots.find(component => component.id === motion?.windowId && component.objectRoot)
    ?? (messageRoot && !masks.has(messageRoot.id) ? messageRoot : undefined) ?? roots.find(component => component.objectRoot && !masks.has(component.id));
  const clicks = uiBehaviorPageDispatch(project, components).entries;
  const backdropAction = components.some(component => component.kind === 'button' && masks.has(rootOf(component)?.id ?? '') && (component.action || component.flowEvent || component.confirmBeforeClick || clicks.has(uiBehaviorDispatchKey('click', component.id)) || uiClickHandlers(project, pageId, component.id, components).length));
  const cancelGroups = new Map<string, string | undefined>();
  for (const button of components.filter(component => component.kind === 'button' && component.action === 'confirmNo')) {
    const owner = button.objectId, root = owner && !masks.has(owner) && owner !== window?.id ? owner : button.id;
    const label = components.find(component => component.kind === 'text' && (component.parentId === button.id || owner && component.objectId === owner) && uiControllerPageInputs(component)?.text);
    cancelGroups.set(root, label?.id ?? (uiControllerPageInputs(button)?.text ? button.id : undefined));
  }
  return { windowId: window?.id, backdropAction, cancelGroups, motion };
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
