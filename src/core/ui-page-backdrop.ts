import type { Project, UiComponent, UiDialogMotion, UiPageInterface } from './model';
import { uiBehaviorDispatchKey, uiBehaviorPageDispatch } from './ui-behavior-dispatch';
import { resolveUiLayout, uiLayoutViewport, uiPointInPolygon, uiRectPolygon } from './ui-layout';
import { uiClickHandlers } from './ui-logic';
import { confirmationMessageReceiver } from './ui-native-confirmation';
import { isUiPageMedia } from './ui-page-media';

function uiFullFrameIds(components: readonly UiComponent[], viewport: typeof uiLayoutViewport) {
  const size = { width: viewport.width, height: viewport.height };
  const layout = resolveUiLayout(components.filter(component => !isUiPageMedia(component)), size);
  const corners = uiRectPolygon({ x: 0, y: 0, ...size });
  return new Set([...layout].filter(([, geometry]) => !geometry.clippedOut && corners.every(point => uiPointInPolygon(point, geometry.visiblePolygon))).map(([id]) => id));
}

export function uiBackdropRoots(components: readonly UiComponent[], viewport = uiLayoutViewport) {
  const fullFrameIds = uiFullFrameIds(components, viewport);
  return components.filter(component => !component.objectId && fullFrameIds.has(component.id));
}

function uiBackdropContent(components: readonly UiComponent[], maskIds: ReadonlySet<string>) {
  return components.filter(component => !maskIds.has(component.id) && !isUiPageMedia(component)).map(component => component.id);
}

export function uiBackdropContentIds(components: readonly UiComponent[], viewport = uiLayoutViewport) {
  return uiBackdropContent(components, uiFullFrameIds(components, viewport));
}

export function uiBackdropParts(project: Project, components: UiComponent[], pageId: string) {
  const maskIds = uiFullFrameIds(components, project);
  const byId = new Map(components.map(component => [component.id, component]));
  const contentRootOf = (part?: UiComponent) => {
    const seen = new Set<string>();
    let content: UiComponent | undefined;
    while (part && !maskIds.has(part.id) && !seen.has(part.id)) {
      seen.add(part.id);
      content = part;
      part = byId.get(part.objectId ?? part.parentId ?? '');
    }
    return content;
  };
  const clicks = uiBehaviorPageDispatch(project, components).entries;
  const actionIds = components.filter(component => component.kind === 'button' && maskIds.has(component.id) &&
    (component.action || component.flowEvent || component.confirmBeforeClick || clicks.has(uiBehaviorDispatchKey('click', component.id)) || uiClickHandlers(project, pageId, component.id, components).length)).map(component => component.id);
  const contentIds = uiBackdropContent(components, maskIds);
  return { contentRootOf, maskIds, actionIds, contentIds };
}

export function uiConfirmationWindow(components: UiComponent[], pageId: string, parts: ReturnType<typeof uiBackdropParts>, motion?: UiDialogMotion, definition?: UiPageInterface) {
  return components.find(component => component.id === motion?.windowId && component.objectRoot)
    ?? parts.contentRootOf(components.find(component => confirmationMessageReceiver(component, pageId, definition)))
    ?? components.find(component => component.objectRoot && (!component.parentId || parts.maskIds.has(component.parentId)) && !parts.maskIds.has(component.id));
}
