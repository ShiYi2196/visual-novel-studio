import type { Project, UiComponent, UiPageSettings } from '../../src/core/model';
import type { BuiltinUiPage } from '../../src/core/ui-page-catalog';

export function lambBounds(left: number, top: number, width: number, height: number) {
  return { x: left / 1920, y: top / 1080, width: width / 1920, height: height / 1080 };
}

export function replaceLambPage(project: Project, page: BuiltinUiPage, settings: UiPageSettings, controls: UiComponent[]) {
  if (controls.some(control => control.page !== page)) throw new Error(`页面 ${page} 含有其他页面的对象。`);
  (project.ui.pages ??= {})[page] = { ...settings, layout: 'custom' };
  project.ui.components = [...project.ui.components.filter(control => control.page !== page), ...controls];
}
