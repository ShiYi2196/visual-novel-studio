import type { Diagnostic, Project, UiComponent, VariableValue } from '../core/model';
import { uiPageControllerProjection } from '../core/ui-logic';
import { uiPageTheme } from '../core/ui-page-settings';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { systemUiPrefabSource } from '../core/ui-system-prefabs';
import { prepareGodotPanel, type GodotPanelEvents } from './godot-panel';
import { compiledButtonUses } from './godot-ui-click-plan';
import { godotPanelBackground, projectGodotPage, type GodotUiLayer } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

export function staffText(component: UiComponent): UiComponent {
  return component.kind === 'staffRoll'
    ? { ...component, kind: 'text', style: { ...component.style, align: component.style?.align ?? 'center' } }
    : component;
}

function hasStaffText(layer: GodotUiLayer) {
  if (layer.kind !== 'text' || layer.actionOwner || layer.binding === 'tooltip') return false;
  const text = layer.bindings?.text?.initial ?? layer.text;
  const color = layer.bindings?.textColor?.initial ?? layer.style.textColor;
  if (typeof text !== 'string' || !text.trim() || /^#[0-9a-f]{6}00$/i.test(String(color))) return false;
  if (layer.gates?.some(gate => !gate.initial)) return false;
  return !layer.opacity.some(source => 'source' in source ? source.source.initial === 0 : 'parameterId' in source && source.initial === 0);
}

export function prepareGodotStaffPage(project: Project, values: Record<string, VariableValue>, requireMedia: GodotMediaRequest,
  warnings: Diagnostic[], uiEvents?: GodotPanelEvents) {
  const pageId = presentedUiPageId(project, 'ui:staff');
  const page = uiPage(project, pageId);
  const assigned = project.ui.systemPageDefaults?.staff;
  const warn = (message: string, componentId?: string) => {
    if (warnings.length < 100) warnings.push({ severity: 'warning', code: 'preview.godot.staff', message,
      ui: { page: page?.kind ?? 'staff', componentId, ...(page && !page.template ? { customPageId: pageId } : {}) } });
  };
  if (!page || page.disabled || page.openProblem || assigned && assigned !== pageId) {
    warn('制作人员页面已停用或无法打开，请检查页面的系统用途和默认页面。');
    return;
  }

  try {
    const projection = uiPageControllerProjection(project, pageId);
    const problem = projection.problems[0];
    if (problem) {
      warn(`页面「${page.name}」的制作人员控制器配置有误，${problem.message}`, problem.ownerId);
      return;
    }
    const theme = uiPageTheme(project, pageId);
    const native = page.template && theme.pages?.staff?.layout !== 'custom' && !projection.components.length;
    const authored = native ? systemUiPrefabSource(project, 'staff', pageId, { accent: theme.accent, background: '#00000000' }).components : projection.components;
    const rolls = authored.filter(component => component.kind === 'staffRoll');
    const components = authored.map(staffText);
    const events = native ? undefined : uiEvents;
    return prepareGodotPanel(requireMedia, events, collect => {
      const view = projectGodotPage(project, pageId, 'staff', collect, warnings, values, events, { ...projection, components });
      const layers = view.layers(view.rows, new Set(['return', 'close']));
      if (rolls.length > 1) {
        warn(`页面「${page.name}」有多个制作人员名单，请保留一个名单控件。`, rolls[1].id);
        return;
      }
      const roll = rolls[0];
      if (!layers.some(layer => (!roll || layer.id === roll.id) && hasStaffText(layer))) {
        warn(`页面「${page.name}」没有可显示的制作人员名单，请检查文字、可见性和显示区域。`, roll?.id);
        return;
      }
      for (const layer of layers) {
        if (layer.button?.action === 'unsupported') layer.button.disabled = true;
      }
      const hasReturn = layers.some(layer => !layer.button?.disabled && (compiledButtonUses(layer.button, 'return') || compiledButtonUses(layer.button, 'close')));
      if (!hasReturn) warn(`页面「${page.name}」缺少可用的返回按钮，可按 Esc 返回。`);
      const background = godotPanelBackground(project, pageId, 'staff', collect);
      return { ...view.fields(), onShow: view.onShow(), width: project.width, height: project.height, layout: view.layout,
        ...background,
        layers: layers.map(layer => layer.id === roll?.id ? { ...layer, kind: 'staffRoll' as const } : layer) };
    });
  } catch (error) {
    warn(`无法打开制作人员页面「${page.name}」，${error instanceof Error ? error.message : String(error)}`);
    return;
  }
}
