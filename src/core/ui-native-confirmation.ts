import type { UiComponent } from './model';
import { uiControllerPageInputs } from './ui-controller-page-ports';

// Only an explicit controller route replaces a slot on the standard dialog.
// Older projects can display additional bound controls alongside that dialog.
export const confirmationSlot = {
  confirmation: 'messageBox:confirmation', confirmYes: 'messageBox:confirmYes', confirmNo: 'messageBox:confirmNo',
} as const;

export function confirmationMessageReceiver(component: UiComponent, pageId: string) {
  if (component.kind !== 'text') return false;
  const input = uiControllerPageInputs(component)?.text;
  return pageId === 'ui:messageBox' && component.binding === 'confirmation' || input?.pageId === pageId && input.parameterId === 'message';
}

export function confirmationWindowRoot(components: readonly UiComponent[], pageId: string): UiComponent | undefined {
  const byId = new Map(components.map(component => [component.id, component]));
  for (const window of components) {
    if (!window.objectRoot || window.objectId || window.width <= 0 || window.height <= 0) continue;
    for (const route of window.controller?.routes ?? []) {
      if (!(route.kind === 'pageInput' && route.pageId === pageId && route.parameterId === 'message' && route.property === 'text')
        && !(route.kind === 'text' && route.binding === 'confirmation')) continue;
      const text = byId.get(route.targetId), owner = text && byId.get(text.objectId ?? text.parentId ?? '');
      if (text?.kind === 'text' && owner && (owner.id === window.id || owner.parentId === window.id)) return window;
    }
  }
}

export function nativeConfirmationSlots(components: readonly UiComponent[]) {
  const slots = { message: true, yes: true, no: true };
  for (const component of components) {
    if (component.page !== 'messageBox') continue;
    if (confirmationMessageReceiver(component, 'ui:messageBox') && (component.nativeSlot === confirmationSlot.confirmation || uiControllerPageInputs(component)?.text)) slots.message = false;
    if (component.kind === 'button' && component.action === 'confirmYes' && component.nativeSlot === confirmationSlot.confirmYes) slots.yes = false;
    if (component.kind === 'button' && component.action === 'confirmNo' && component.nativeSlot === confirmationSlot.confirmNo) slots.no = false;
  }
  return slots;
}
