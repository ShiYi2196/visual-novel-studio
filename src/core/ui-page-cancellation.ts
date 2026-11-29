import { effectiveUiTheme, type UiTheme, type UiPageSettings, type UiComponent } from './model';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import type { UiPageOpening } from './ui-page-opening-schema';

export * from './ui-page-cancellation-schema';

export function resolveUiPageCancellation(theme: UiTheme, pageId: string, options: { confirmation?: boolean; opening?: Pick<UiPageOpening, 'closeOnEscape' | 'presentation'> } = {}): { escape: boolean; backdrop: boolean } {
  const custom = !pageId.startsWith('ui:') ? theme.customPages.find(page => page.id === pageId) : undefined;
  const settings: UiPageSettings | undefined = custom ?? (pageId.startsWith('ui:') ? effectiveUiTheme(theme).pages?.[pageId.slice(3) as UiComponent['page']] : undefined);
  const confirmation = options.confirmation ?? pageId === defaultConfirmationPageId;
  const openingEscape = options.opening?.closeOnEscape ?? custom?.opening?.closeOnEscape ?? true;
  if (!confirmation && options.opening?.presentation === 'page') return { escape: openingEscape, backdrop: false };
  return {
    escape: settings?.cancellation?.escape ?? (openingEscape && (!confirmation || theme.confirmation?.cancelOnEscape !== false)),
    backdrop: settings?.cancellation?.backdrop ?? (confirmation && theme.confirmation?.cancelOnBackdrop === true),
  };
}
