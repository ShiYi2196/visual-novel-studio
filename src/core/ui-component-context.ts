import type { UiComponent } from './model';
import { uiComponentCatalog, uiContentBindings } from './ui-component-catalog';

export type UiComponentContextRole = 'say' | 'choice' | 'save' | 'chapterTitle' | 'keyboard';
export interface UiComponentContext {
  role?: string;
  saveMode?: 'save' | 'load';
  minigame?: boolean;
}

type ContextComponent = Pick<UiComponent, 'kind' | 'binding' | 'repeat' | 'saveMode'>;

export function uiComponentContextRole(component: ContextComponent): UiComponentContextRole | undefined {
  if (component.kind === 'choiceList' || component.repeat?.source === 'choices') return 'choice';
  if (component.kind === 'saveSlots' || component.repeat?.source === 'saveSlots' || component.saveMode) return 'save';
  if (component.binding === 'speaker' || component.binding === 'dialogue') return 'say';
  if (component.kind === 'chapterTitle' || component.kind === 'keyboard') return component.kind;
}

export function uiComponentContextAvailable(component: ContextComponent, context: UiComponentContext): boolean {
  const role = uiComponentContextRole(component);
  if (role === 'keyboard' && context.minigame) return true;
  return !role || role === context.role && (!component.saveMode || component.saveMode === context.saveMode);
}

export function uiComponentUsesCrossPageContext(component: UiComponent, roles: ReadonlySet<string>): boolean {
  const supports = (page: string) => component.page === page || component.page === 'custom' && roles.has(page);
  const definition = uiComponentCatalog[component.kind];
  if (definition.requiredPage && !supports(definition.requiredPage)) return true;
  const bindingPage = component.binding && (uiContentBindings[component.binding] as { page?: string }).page;
  if (bindingPage && !supports(bindingPage)) return true;
  if (component.dialogueIndicator && !supports('say')) return true;
  const repeatPage = component.repeat?.source === 'choices' ? 'choice' : component.repeat?.source === 'saveSlots' ? 'save' : component.repeat?.source === 'galleryEntries' ? 'gallery' : undefined;
  if (repeatPage && !supports(repeatPage)) return true;
  if (definition.parameterOutsideSettings && !component.parameterId && (!component.objectId || component.preference) && !supports('preferences') && !supports('voiceSettings')) return true;
  const actionUsesContext = (action: string | undefined) => action === 'advanceDialogue' && !supports('say')
    || (action === 'confirmYes' || action === 'confirmNo') && component.page !== 'custom' && !supports('messageBox');
  return actionUsesContext(component.action) || [...component.controller?.routes ?? [], ...component.controller?.openSlots ?? []].some(route =>
    route.kind === 'action' && actionUsesContext(route.action)
    || route.kind === 'text' && !!(uiContentBindings[route.binding] as { page?: string } | undefined)?.page && !supports((uiContentBindings[route.binding] as { page: string }).page)
    || route.kind === 'view' && !!uiComponentCatalog[route.view].requiredPage && !supports(uiComponentCatalog[route.view].requiredPage!)
    || route.kind === 'preference' && !supports('preferences') && !supports('voiceSettings'));
}
