import type { Diagnostic, Project, UiComponent, VariableValue } from '../core/model';
import { uiActionAvailable } from '../core/ui-availability';
import { uiPageControllerProjection } from '../core/ui-logic';
import { uiPauseWidgetButtons } from '../core/ui-page-catalog';
import { uiPageTheme } from '../core/ui-page-settings';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { systemUiPrefabSource } from '../core/ui-system-prefabs';
import { prepareGodotPanel, type GodotPanelEvents } from './godot-panel';
import type { prepareGodotPreferencesPage } from './godot-preferences-page';
import type { GodotUiAction } from './godot-ui-button';
import { compiledButtonUses } from './godot-ui-click-plan';
import { godotPanelBackground, projectGodotPage } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

export function pauseButtons(project: Project, component: UiComponent): UiComponent[] {
  if (component.kind !== 'pauseMenu') return [component];
  const actions = uiPauseWidgetButtons.filter(([action]) => uiActionAvailable(project.ui, action));
  const height = Math.max(1, component.height * project.height);
  const gap = component.list?.gapY ?? 12;
  const item = Math.min(component.list?.itemHeight ?? 60, Math.max(24, (height - (actions.length - 1) * gap) / actions.length));
  return [{ ...component, kind: 'panel', list: undefined }, ...actions.map(([action, text], index): UiComponent => ({
    page: component.page, parentId: component.id, id: component.id + '_' + action, kind: 'button', name: text, action, text,
    x: 0, y: index * (item + gap) / height, width: 1, height: item / height, style: component.style, skin: component.skin,
  }))];
}

export function prepareGodotPausePage(project: Project, values: Record<string, VariableValue>, requireMedia: GodotMediaRequest,
  warnings: Diagnostic[], restartPrompt: Parameters<typeof prepareGodotPreferencesPage>[5], hasTitle: boolean, uiEvents?: GodotPanelEvents) {
  const pageId = presentedUiPageId(project, 'ui:pause');
  const page = uiPage(project, pageId);
  const assigned = project.ui.systemPageDefaults?.pause;
  const warn = (message: string, componentId?: string) => {
    if (warnings.length < 100) warnings.push({ severity: 'warning', code: 'preview.godot.pause', message,
      ui: { page: page?.kind ?? 'pause', componentId, ...(page && !page.template ? { customPageId: pageId } : {}) } });
  };
  if (!page || page.openProblem || page.disabled || !uiActionAvailable(project.ui, 'pause') || assigned && assigned !== pageId) {
    warn('暂停菜单不可用，请检查页面的系统用途和默认页面。');
    return;
  }
  try {
    const projection = uiPageControllerProjection(project, pageId);
    const problem = projection.problems[0];
    if (problem) {
      warn('暂停菜单控制器配置有误，' + problem.message, problem.ownerId);
      return;
    }
    const theme = uiPageTheme(project, pageId);
    const native = page.template && theme.pages?.pause?.layout !== 'custom' && !projection.components.length;
    const components = native ? systemUiPrefabSource(project, 'pause', pageId, { accent: theme.accent, background: '#00000000' }).components
      : projection.components.flatMap(component => pauseButtons(project, component));
    const events = native ? undefined : uiEvents;
    return prepareGodotPanel(requireMedia, events, collect => {
      const view = projectGodotPage(project, pageId, 'pause', collect, warnings, values, events, { ...projection, components });
      const actions = new Set<GodotUiAction>(['return', 'close', 'save', 'load', 'mainMenu', 'chapterSelect', 'staff', 'voiceSettings']);
      if (uiActionAvailable(project.ui, 'preferences')) actions.add('preferences');
      const layers = view.layers(view.rows, actions);
      let confirmation;
      for (const layer of layers) {
        const button = layer.button;
        if (!button || button.disabled) continue;
        if (button.action === 'unsupported') button.disabled = true;
        if (!compiledButtonUses(button, 'mainMenu')) continue;
        if (!hasTitle) button.disabled = true;
        else {
          try { confirmation ??= restartPrompt(); }
          catch (error) {
            button.disabled = true;
            warn('无法弹出确认框，已停用返回标题按钮。' + (error instanceof Error ? error.message : ''), layer.id);
          }
        }
      }
      if (!layers.some(layer => layer.button && !layer.button.disabled)) {
        warn('暂停菜单没有可用按钮，请添加“继续游戏”或其他菜单按钮。');
        return;
      }
      if (!layers.some(layer => !layer.button?.disabled && (compiledButtonUses(layer.button, 'return') || compiledButtonUses(layer.button, 'close')))) {
        warn('暂停菜单没有继续游戏按钮，可按 Esc 返回。');
      }
      const background = godotPanelBackground(project, pageId, 'pause', collect);
      return { ...view.fields(), onShow: view.onShow(), width: project.width, height: project.height, layout: view.layout, ...background, layers, confirmation };
    });
  } catch (error) {
    warn('无法打开暂停菜单。' + (error instanceof Error ? error.message : String(error)));
    return;
  }
}
