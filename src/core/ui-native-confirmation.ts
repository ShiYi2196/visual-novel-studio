import type { UiComponent, UiPageInterface } from './model';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { confirmationMessageParameterId } from './ui-dialog-contract';

export const confirmationSlot = {
  confirmation: 'messageBox:confirmation', confirmYes: 'messageBox:confirmYes', confirmNo: 'messageBox:confirmNo',
} as const;

export function confirmationTextIsBound(component: UiComponent) {
  return !!uiControllerPageInputs(component)?.text || !!component.propertyControls?.text;
}

export function confirmationMessageReceiver(component: UiComponent, pageId: string, definition?: UiPageInterface) {
  if (component.kind !== 'text') return false;
  const input = uiControllerPageInputs(component)?.text;
  const base = component.propertyControls?.text?.stack?.base;
  const messageId = confirmationMessageParameterId(definition);
  return pageId === 'ui:messageBox' && component.binding === 'confirmation' || !!messageId && input?.pageId === pageId && input.parameterId === messageId
    || !!messageId && base?.kind === 'pageInput' && base.pageId === pageId && base.parameterId === messageId
    || base?.kind === 'content' && base.binding === 'confirmation';
}

export function nativeConfirmationSlots(components: readonly UiComponent[], definition?: UiPageInterface) {
  const authored = !!definition?.confirmationAdapter;
  const slots = { message: !authored || !!confirmationMessageParameterId(definition), yes: true, no: true };
  for (const component of components) {
    if (component.page !== 'messageBox') continue;
    if (confirmationMessageReceiver(component, 'ui:messageBox', definition) && (component.nativeSlot === confirmationSlot.confirmation || uiControllerPageInputs(component)?.text || component.propertyControls?.text?.stack)) slots.message = false;
    if (component.kind === 'button' && (authored || component.action === 'confirmYes') && component.nativeSlot === confirmationSlot.confirmYes) slots.yes = false;
    if (component.kind === 'button' && (authored || component.action === 'confirmNo') && component.nativeSlot === confirmationSlot.confirmNo) slots.no = false;
  }
  return slots;
}
