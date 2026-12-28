import { gameRuntimeSlotId } from '../core/game-runtime';
import type { Diagnostic, Project, UiComponent, VariableValue } from '../core/model';
import { parametersResetWithSettings } from '../core/parameter-sets';
import { parameterPreferenceSource, preferenceInfo, replacesStandardPreferences } from '../core/preferences';
import { uiControlDefinition, uiControlRangeProblem, uiControlTravel, type UiControlDefinition } from '../core/ui-control-properties';
import { uiPageControllerProjection } from '../core/ui-logic';
import { uiPageTheme } from '../core/ui-page-settings';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { prepareGodotPanel, type GodotPanelEvents } from './godot-panel';
import type { prepareGodotSettings } from './godot-settings';
import { compiledButtonUses } from './godot-ui-click-plan';
import type { godotConfirmations } from './godot-ui-confirmation';
import { godotPanelBackground, godotUiSkin, projectGodotPage, type GodotUiAction } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';
import { godotVoiceLists } from './godot-voice-settings';

type Preferences = ReturnType<typeof prepareGodotSettings>['menuPreferences'];
type PreferenceTarget = Pick<Preferences[number], 'identity' | 'name'>;
const guarded = ['resetPreferences', 'quit', 'mainMenu'] as const;

function settingControl(project: Project, component: UiComponent, menu: ReadonlyMap<string, PreferenceTarget>, requireMedia: GodotMediaRequest) {
  const info = uiControlDefinition(project, component);
  if (!info || info.pageOutput || info.textInput || info.choice && !info.options.length) throw new Error('需要关联可用的数值滑条、开关或选项列表');
  const variable = info.parameterId ? project.variables.find(item => item.id === info.parameterId) : undefined;
  if (variable?.source) throw new Error('关联的是只读游戏数据，请改用可写入的参数');
  const target = info.preference ? { preference: info.preference, characterId: info.characterId } : parameterPreferenceSource(project, info.parameterId);
  const identity = target && gameRuntimeSlotId(target.preference, target.characterId);
  const slot = identity ? menu.get(identity) : undefined;
  if (!variable && !slot) throw new Error('关联的玩家设置未开放或尚未支持，请检查参数绑定');
  const caption = component.text || variable?.name || slot?.name || component.name || component.id;
  return { identity, parameterId: info.parameterId, ...godotSettingAppearance(component, info, caption, requireMedia) };
}

export function godotSettingAppearance(component: UiComponent, info: UiControlDefinition, caption: string, requireMedia: GodotMediaRequest) {
  if (info.slider && (!info.range || uiControlRangeProblem(info, info.range))) throw new Error('的滑条范围或步长无效');
  const slider = info.slider && component.slider;
  const selector = info.choice && component.selector;
  if (slider) {
    for (const asset of [slider.trackId, slider.fillId]) if (asset) requireMedia(asset, 'image');
    godotUiSkin(slider.thumb, requireMedia, {});
  }
  if (selector) {
    for (const asset of [selector.arrowId, selector.popupBackgroundId]) if (asset) requireMedia(asset, 'image');
    godotUiSkin(selector.itemSkin, requireMedia, {});
  }
  return { readOnly: !!component.readOnly, disabled: !!component.disabled, caption,
    ...(info.choice ? { options: info.options, selector: component.selector } : info.slider
      ? { range: info.range, travel: uiControlTravel(info), slider: component.slider ?? {} } : {}) };
}

export function prepareGodotPreferencesPage(project: Project, values: Record<string, VariableValue>, menu: Preferences,
  requireMedia: GodotMediaRequest, warnings: Diagnostic[], prompt: ReturnType<typeof godotConfirmations>['restartPrompt'],
  role: 'preferences' | 'voiceSettings' = 'preferences', events?: GodotPanelEvents) {
  const pageId = presentedUiPageId(project, 'ui:' + role);
  const page = uiPage(project, pageId);
  if (!page || page.disabled || page.openProblem || project.ui.disabledPages?.includes(role)) return;
  const projection = uiPageControllerProjection(project, pageId);
  const voicesOnly = role === 'voiceSettings';
  const voices = godotVoiceLists(project, projection.components);
  const custom = !page.template || uiPageTheme(project, pageId).pages?.[role]?.layout === 'custom'
    || (voicesOnly ? projection.components.length > 0 : replacesStandardPreferences(projection.components, project));
  if (!custom && !projection.components.length && !projection.problems.length) return;
  return prepareGodotPanel(requireMedia, events, collect => {
    const view = projectGodotPage(project, pageId, role, collect, warnings, values, events, projection,
      { recordControls: voices.controls, forceLayout: voices.controls.size > 0 });
    if (!custom || view.problems.length) {
      view.warn(undefined, view.problems.length ? '的控制器配置无效，已使用默认设置面板：' + view.problems[0].message
        : '使用系统布局，额外控件不会显示' + (projection.components.some(component => component.audioSource) ? '、音源不会播放' : '')
          + '。要完整使用自己设计的页面，请切换为自定义布局');
      return;
    }
    const actions = new Set<GodotUiAction>(['return', 'close', 'setPlayerPreference', ...voices.controls.values()]);
    if (voicesOnly) actions.add('preferences');
    else for (const action of ['voiceSettings', 'staff', ...guarded] as const) actions.add(action);
    const targets = new Map<string, PreferenceTarget>(menu.map(item => [item.identity, item]));
    const windows = (['fullscreen', 'windowSize'] as const).flatMap(key => {
      const info = preferenceInfo(project, key);
      if (!info.visible) return [];
      const option = { identity: key, key, name: info.name, type: info.type, initial: info.initial, options: info.options };
      targets.set(key, option);
      return [option];
    });
    const windowKeys = new Set<string>();
    const byId = new Map(view.components.map(component => [component.id, component]));
    const controls: Record<string, ReturnType<typeof settingControl>> = Object.create(null);
    const layers = view.layers(view.rows.filter(row => !voices.hidden.has(row.component.id)), actions).filter(layer => {
      if (layer.button?.preferenceWrite) {
        const identity = layer.button.preferenceWrite.identity;
        if (!targets.has(identity)) {
          view.warn(byId.get(layer.id), '关联的玩家设置未开放，已停用操作');
          layer.button.disabled = true;
        } else windowKeys.add(identity);
      }
      if (layer.kind !== 'preference' && layer.kind !== 'preferenceChoice') return true;
      const component = byId.get(layer.id)!;
      try {
        const control = settingControl(project, component, targets, collect);
        if (!control.parameterId && control.identity) windowKeys.add(control.identity);
        controls[layer.id] = control;
        return true;
      } catch (error) {
        view.warn(component, '未显示，' + (error instanceof Error ? error.message : '请检查设置项'));
        return false;
      }
    });
    if (!layers.length || !Object.keys(controls).length && !layers.some(layer => layer.button && !layer.button.disabled && layer.button.action !== 'unsupported')) {
      view.warn(undefined, '没有可用的控件，已使用默认设置面板');
      return;
    }
    const uses = (action: GodotUiAction) => layers.some(layer => compiledButtonUses(layer.button, action));
    if (!uses('return') && !uses('close') && !uses('preferences')) view.warn(undefined, '没有返回按钮，试玩时可按 Esc 返回');
    let confirmation;
    if (guarded.some(uses)) {
      try { confirmation = prompt(); }
      catch (error) {
        for (const layer of layers) if (layer.button && guarded.some(action => compiledButtonUses(layer.button, action))) {
          layer.button = { ...layer.button, disabled: true };
          view.warn(byId.get(layer.id), '无法弹出确认框，操作已停用：' + (error instanceof Error ? error.message : '请检查确认页面'));
        }
      }
    }
    const voiceFields = voices.compile(layers, collect);
    const reset = uses('resetPreferences') ? Object.fromEntries(parametersResetWithSettings(project).map(item => [item.id, item.initial])) : undefined;
    const windowOptions = windows.filter(option => windowKeys.has(option.key));
    return { ...view.fields(), onShow: view.onShow(), width: project.width, height: project.height, ...godotPanelBackground(project, pageId, role, collect), layout: view.layout,
      layers, controls, confirmation, reset, ...voiceFields, ...(windowOptions.length ? { windowOptions } : {}) };
  });
}
