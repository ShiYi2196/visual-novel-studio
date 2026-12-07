import { effectiveUiComponents, effectiveUiTheme, type Project, type UiComponent } from './model';
import { builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';
import { systemPageTarget } from './ui-system-presenters';
import { requireProjectFormat, systemPagesProjectFormat } from './project-format';

export const uiPageContentKeyPrefix = 'ui-page:';
export const uiPageContentKey = (pageId: string) => uiPageContentKeyPrefix + pageId;

export function systemPageDisplayName(project: Project, role: BuiltinUiPage): string {
  return project.ui.systemPageNames?.[role] ?? builtinUiPages[role].name;
}

export function presentedUiPageId(project: Project, address: string): string {
  const role = address.startsWith('ui:') && address.slice(3);
  return role && Object.hasOwn(builtinUiPages, role) ? systemPageTarget(project, role as BuiltinUiPage) : address;
}

export function renameUiPage(project: Project, pageId: string, value: string): void {
  const name = value.trim();
  if (!name || name.length > 120) throw new Error('页面名称须为 1～120 个字符。');
  const slot = pageId.slice(3) as BuiltinUiPage;
  if (pageId.startsWith('ui:') && Object.hasOwn(builtinUiPages, slot)) {
    if (systemPageDisplayName(project, slot) === name) return;
    if (name !== builtinUiPages[slot].name) {
      (project.ui.systemPageNames ??= {})[slot] = name;
      requireProjectFormat(project, systemPagesProjectFormat);
    } else if (project.ui.systemPageNames) {
      delete project.ui.systemPageNames[slot];
      if (!Object.keys(project.ui.systemPageNames).length) delete project.ui.systemPageNames;
    }
    return;
  }
  const page = project.ui.customPages.find(item => item.id === pageId);
  if (!page) throw new Error('页面已不存在。');
  page.name = name;
}

export interface UiPageDescriptor {
  id: string;
  name: string;
  template: boolean;
  kind: UiComponent['page'];
  disabled: boolean;
  /** Engine-backed menus require a modal waiting call. Other templates need
   * their system-provided content (dialogue, choices, confirmation, etc.). */
  menuScreen?: string;
  openProblem?: string;
}
/** Native hosts are shared by compilation, page ownership and acceptance. Menu
 * aliases (save/load) intentionally address the same author-facing page. */
export const uiPageHostScreens = Object.fromEntries(Object.entries(builtinUiPages).map(([page, definition]) => [page, definition.hosts])) as Record<BuiltinUiPage, readonly string[]>;
/** Opt-in preserves the released default: an unconfigured ending returns to title. */
export function uiGameOverEnabled(project: Project) {
  const theme = effectiveUiTheme(project.ui);
  return !theme.disabledPages?.includes('gameOver') && (systemPageTarget(project, 'gameOver') !== 'ui:gameOver' || theme.pages?.gameOver?.layout === 'custom' || effectiveUiComponents(theme).some(component => component.page === 'gameOver'));
}
export const uiPageMenuScreens = Object.fromEntries(Object.entries(builtinUiPages).filter(([, definition]) => definition.menu).map(([page, definition]) => [page, definition.menu!])) as Partial<Record<UiComponent['page'], string>>;
/** One author-facing address book; the legacy storage layout is an implementation detail. */
export function uiPages(project: Project): UiPageDescriptor[] {
  return [
    ...Object.entries(builtinUiPages).map(([page, definition]) => {
      const kind = page as UiComponent['page'];
      return { id: 'ui:' + page, name: systemPageDisplayName(project, page as BuiltinUiPage), template: true, kind, disabled: !!project.ui.disabledPages?.includes(kind), menuScreen: definition.menu, openProblem: definition.openProblem };
    }),
    ...project.ui.customPages.map(page => ({ id: page.id, name: page.name, template: false, kind: 'custom' as const, disabled: false,
      ...(page.id === project.gameRuntime?.pageId && { openProblem: '常驻画布随游戏自动启动，不能通过页面切换打开。' }) })),
  ];
}
export function uiPage(project: Project, pageId: string) { return uiPages(project).find(page => page.id === pageId); }
export function uiPageOpenProblem(project: Project, pageId: string, wait?: boolean, modalMode?: string): string | undefined {
  const page = uiPage(project, pageId);
  if (!page) return '页面已不存在，请重新选择。';
  if (page.disabled) return '该页面已在工程中停用。';
  if (page.openProblem) return page.openProblem;
  if (page.template && (wait === false || modalMode === 'modeless' || modalMode === 'passthrough')) return '此系统模板使用菜单宿主：需等待关闭并拦截底层输入，不能叠加显示。页面属性、事件和状态仍使用通用接口。';
}
