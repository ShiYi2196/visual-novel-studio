import type { Diagnostic, Project, VariableValue } from '../core/model';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import type { GodotPanelEvents } from './godot-panel';
import { prepareGodotPreferencesPage } from './godot-preferences-page';
import { prepareGodotStaffPage } from './godot-staff-page';
import { compiledButtonUses } from './godot-ui-click-plan';
import type { GodotUiLayer } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

export type PanelSource = { pageId: string; layers: GodotUiLayer[] };
type Panel = 'voiceSettings' | 'staff' | 'pause' | 'chapterSelect';
type SettingsArgs = Parameters<typeof prepareGodotPreferencesPage>;

export function panelRequested(sources: PanelSource[], role: Panel | 'preferences' | 'flowchart') {
  return sources.some(source => source.layers.some(layer => !layer.button?.disabled && compiledButtonUses(layer.button, role)));
}

export function prepareGodotSystemPanels(project: Project, sources: PanelSource[], values: Record<string, VariableValue>,
  menu: SettingsArgs[2], requireMedia: GodotMediaRequest, warnings: Diagnostic[], prompt: SettingsArgs[5],
  navigation: { pause: boolean; chapterSelect: boolean }, events?: GodotPanelEvents) {
  function voicePage() {
    if (!panelRequested(sources, 'voiceSettings')) return;
    const pageId = presentedUiPageId(project, 'ui:voiceSettings');
    const page = uiPage(project, pageId);
    const assigned = project.ui.systemPageDefaults?.voiceSettings;
    if (!page || page.openProblem || page.disabled || project.ui.disabledPages?.includes('voiceSettings') || assigned && assigned !== pageId) return;
    const definition = prepareGodotPreferencesPage(project, values, menu, requireMedia, warnings, prompt, 'voiceSettings', events);
    if (definition) return definition;
    if (page.template && menu.some(slot => slot.group === 'characters')) return { native: true, pageId };
  }
  const voiceSettingsPage = voicePage();
  const staffPage = panelRequested(sources, 'staff') ? prepareGodotStaffPage(project, values, requireMedia, warnings, events) : undefined;
  for (const { pageId, layers } of sources) {
    for (const layer of layers) {
      const button = layer.button;
      if (!button || button.disabled) continue;
      const missing = !voiceSettingsPage && compiledButtonUses(button, 'voiceSettings') ? '角色音量'
        : !staffPage && compiledButtonUses(button, 'staff') ? '制作人员'
        : !navigation.pause && compiledButtonUses(button, 'pause') ? '暂停菜单'
        : !navigation.chapterSelect && compiledButtonUses(button, 'chapterSelect') ? '章节选择' : undefined;
      if (!missing) continue;
      button.disabled = true;
      button.action = 'unsupported';
      if ('action' in layer) Object.assign(layer, { action: 'unsupported', disabled: true });
      const page = uiPage(project, pageId);
      if (page && warnings.length < 100) warnings.push({ code: 'preview.godot.systemPanel', severity: 'warning',
        message: '页面「' + page.name + '」无法打开' + missing + '，请检查目标页面是否已启用并配置完成。',
        ui: { page: page.kind, componentId: layer.id, ...(!page.template ? { customPageId: pageId } : {}) } });
    }
  }
  return { ...(voiceSettingsPage ? { voiceSettingsPage } : {}), ...(staffPage ? { staffPage } : {}) };
}
