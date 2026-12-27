import type { UiComponent, UiTheme } from './model';
import { builtinUiPages, uiActionPages, uiScreenPages } from './ui-page-catalog';
export { uiScreenPages } from './ui-page-catalog';

export function uiScreenAvailable(theme: UiTheme, screen: string) {
  const page = uiScreenPages[screen];
  return !page || !theme.disabledPages?.includes(page);
}
export function uiActionAvailable(theme: UiTheme, action: NonNullable<UiComponent['action']>) {
  const page = uiActionPages[action];
  return !page || !theme.disabledPages?.includes(page);
}

export function uiActionHostProblem(action: string | undefined, page: string, _customConfirmation?: boolean): string | undefined {
  if (action?.startsWith('minigame') && page !== 'custom') return '小游戏结算操作需要所属玩法的页面。';
}

/** A removed menu must not remain the Esc/right-click target in older projects. */
export function uiMenuShortcut(theme: UiTheme): NonNullable<UiTheme['menuShortcutPage']> | undefined {
  return ([theme.menuShortcutPage ?? 'save', 'save', 'preferences', 'pause'] as const)
    .find(action => uiActionAvailable(theme, action));
}
export function uiMenuShortcutScreen(theme: UiTheme) {
  const shortcut = uiMenuShortcut(theme);
  return shortcut === 'pause' ? 'pause_menu' : shortcut;
}

export function uiMenuShortcutOptions(theme: UiTheme) {
  const options = [['preferences', builtinUiPages.preferences.name], ['save', '存档'], ['load', '读档'], ['pause', builtinUiPages.pause.name]] as const;
  return options.filter(([action]) => uiActionAvailable(theme, action));
}
