import type { UiComponent, UiTheme } from './model';
import type { UiControllerRoute } from './ui-controller-schema';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { confirmationSlot } from './ui-native-confirmation';

export type ConfirmationAction = 'confirmYes' | 'confirmNo';
export const confirmationActions = ['confirmYes', 'confirmNo'] as const;
export type ConfirmationActionRoute = { kind: 'action'; action: ConfirmationAction; targetId: string };

type ConfirmationStyle = Pick<UiTheme, 'accent' | 'background'>;
type RootGeometry = Pick<UiComponent, 'x' | 'y' | 'width' | 'height' | 'layout' | 'layer' | 'parentId'>;
export type UiConfirmationLayoutOptions = {
  pageId: string;
  colors: ConfirmationStyle;
  makeId: (role: string) => string;
  layer?: number;
  buttons?: readonly ConfirmationAction[];
  imageMode?: 'color';
};

export function buildUiConfirmationLayout({ pageId, colors, makeId, layer = 0, buttons = confirmationActions, imageMode }: UiConfirmationLayoutOptions) {
  const page = pageId === defaultConfirmationPageId ? 'messageBox' : 'custom';
  const components: UiComponent[] = [];
  const root = (role: string, name: string, geometry: RootGeometry): UiComponent => {
    const object: UiComponent = { id: makeId(role), page, kind: 'panel', objectRoot: true, name, text: '', ...geometry };
    components.push(object);
    return object;
  };
  const member = (role: string, owner: UiComponent, kind: 'image' | 'text' | 'button', name: string, properties: Pick<UiComponent, 'style' | 'skin'> & { text?: string } = {}): UiComponent => {
    const component: UiComponent = { id: makeId(role), page, kind, objectId: owner.id, name, x: 0, y: 0, width: 1, height: 1, text: '', ...properties,
      ...(kind === 'image' && imageMode ? { imageMode } : {}) };
    components.push(component);
    return component;
  };

  const mask = root('mask', '全屏遮罩', { x: 0, y: 0, width: 1, height: 1, layer: layer - 1 });
  member('mask_image', mask, 'image', '图像', { style: { background: '#000000a6' } });
  const window = root('window', '弹窗窗口', { x: 0, y: 0, width: .48, height: .4, layer,
    layout: { version: 1, anchorX: .5, anchorY: .5, pivotX: .5, pivotY: .5 } });
  member('window_image', window, 'image', '图像', { style: { background: colors.background, borderColor: '#ffffff30', borderWidth: 1, radius: 14 } });
  const caption = root('caption', '提示文字', { parentId: window.id, x: .085, y: .105, width: .83, height: .5 });
  const text = member('text', caption, 'text', '文字', { style: { align: 'center' } });
  text.propertyControls = { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId, parameterId: 'message' } } } };
  const messageRoute = { kind: 'pageInput', pageId, parameterId: 'message', property: 'text', targetId: text.id } satisfies UiControllerRoute;
  const actionRoutes: ConfirmationActionRoute[] = [];
  const buttonIds: Partial<Record<ConfirmationAction, string>> = {};
  for (const action of buttons) {
    const confirm = action === 'confirmYes', role = confirm ? 'yes' : 'no', label = confirm ? '确定' : '取消';
    const object = root(role, `${label}按钮`, { parentId: window.id, x: confirm ? .125 : .575, y: .705, width: .3, height: .19 });
    member(`${role}_image`, object, 'image', '图像', { style: { background: confirm ? colors.accent : '#ffffff12',
      hoverBackground: confirm ? colors.accent : '#ffffff27', pressedBackground: confirm ? '#145e50' : '#ffffff40', borderColor: '#ffffff32', borderWidth: 1, radius: 8 } });
    member(`${role}_text`, object, 'text', '文字', { text: label, style: { align: 'center', fontSize: 22, textBox: 'caption' } });
    const input = member(`${role}_click`, object, 'button', '点击交互', { skin: { hideText: true },
      style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', selectedBackground: '#00000000', disabledBackground: '#00000000', borderWidth: 0 } });
    buttonIds[action] = input.id;
    input.action = action;
    if (pageId === defaultConfirmationPageId) input.nativeSlot = confirmationSlot[action];
    actionRoutes.push({ kind: 'action', action, targetId: input.id });
  }
  return { components, messageRoute, actionRoutes, pageId, windowRootId: window.id, maskRootId: mask.id, objectId: caption.id, textId: text.id, buttonIds };
}
