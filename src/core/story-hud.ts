import { disabledGameRuntimeVisualRoots, gameRuntimeVisualPage } from './game-runtime';
import { hudProgressBinding, hudProgressValue, type HudNumberModifier } from './hud-progress';
import type { Condition, Diagnostic, Project, UiComponent, VariableValue } from './model';
import { matches, storyConditionReadable } from './preview-route';
import { inspectStoryHud } from './story-hud-inspection';
import { uiComponentFontSize, uiSkinAsset, uiStateColor, uiTextColor } from './ui';
import { uiActionAvailable } from './ui-availability';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiDesignPageSnapshot } from './ui-design-page-preview';
import { resolveUiHierarchy, type UiHierarchyRow } from './ui-hierarchy';
import { uiImageAsset, uiImagePaintsFill } from './ui-image';
import { uiDesignPreviewState } from './ui-inspector-preview';
import { uiLayoutProblem, type UiLayoutGeometry, type UiMatrix, type UiPixelRect } from './ui-layout';
import { componentName } from './ui-names';
import { uiPageTheme } from './ui-page-settings';
import { uiPropertyControlSnapshot, type UiPropertyControlSnapshot } from './ui-property-control-snapshot';
import { formatUiText, type UiTextFormat } from './ui-text-format';
import { pickTextShadow, type UiTextShadow } from './ui-text-effects';
import { uiValueSourceDesignContext } from './ui-value-source';

type Gate = { parameterId: string } | { condition: Condition };

export interface StoryHudItem {
  id: string;
  kind: 'text' | 'panel' | 'image' | 'progress' | 'button';
  rect: UiPixelRect;
  matrix?: UiMatrix;
  gates: Gate[];
  opacity: number;
  style: UiTextShadow & {
    background: string;
    fillColor?: string;
    textColor: string;
    fontSize: number;
    fontAssetId?: string;
    align: 'left' | 'center' | 'right';
    radius: number;
    borderWidth: number;
    borderColor: string;
    outlineWidth: number;
    outlineColor: string;
    imageFit: 'contain' | 'cover' | 'stretch' | 'nineSlice';
  };
  text?: string;
  parameterId?: string;
  format?: UiTextFormat;
  assetId?: string;
  value?: number;
  modifiers?: HudNumberModifier[];
}

export function storyHudVisible(item: StoryHudItem, values: Record<string, VariableValue>) {
  return item.gates.every(gate => 'condition' in gate ? matches(gate.condition, values) : values[gate.parameterId] === true);
}

export function storyHudText(item: StoryHudItem, values: Record<string, VariableValue>) {
  return item.parameterId ? formatUiText(values[item.parameterId], item.format) : item.text ?? '';
}

export function storyHudProgress(item: StoryHudItem, values: Record<string, VariableValue>) {
  return item.parameterId ? hudProgressValue({ parameterId: item.parameterId, modifiers: item.modifiers ?? [] }, values) : item.value ?? 0;
}

const visualKinds: ReadonlySet<UiComponent['kind']> = new Set(['text', 'panel', 'image', 'progress', 'button']);
type StoryHudRow = UiHierarchyRow & { component: UiComponent & { kind: StoryHudItem['kind'] }; geometry: UiLayoutGeometry };

function visibleMember(row: UiHierarchyRow): row is StoryHudRow {
  const { component, geometry } = row;
  return row.visible && !!geometry && !geometry.clippedOut && component.style?.opacity !== 0 && !component.objectRoot
    && !component.audioSource && !component.dialogueIndicator && visualKinds.has(component.kind);
}

function storyHudScene(project: Project, current?: Record<string, VariableValue>) {
  const page = gameRuntimeVisualPage(project);
  if (!page?.components.length) return;
  const pageId = page.id;
  const theme = uiPageTheme(project, pageId);
  const warnings: Diagnostic[] = [];
  const disabled = disabledGameRuntimeVisualRoots(project);
  const source = page.components.map(component => disabled.has(component.id)
    ? { ...component, active: false, propertyControls: undefined } : component);
  const parameters = new Map(project.variables.map(variable => [variable.id, variable]));
  const variables = { ...Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial])), ...current };
  const satisfied = (condition: Condition) => storyConditionReadable(condition, parameters) && matches(condition, variables);
  const context = uiValueSourceDesignContext(project, { pageId });
  const projection = resolveUiControllerPage(project, source, pageId, {
    active: component => component.propertyControls?.active
      ? uiPropertyControlSnapshot(project, component, variables, undefined, context).component.active : undefined,
  });
  const properties = new Map<string, UiPropertyControlSnapshot['values']>();
  const problems = new Map<string, string>();
  function unavailable(component: UiComponent, reason: string) {
    problems.set(component.id, reason);
    if (warnings.length < 100) warnings.push({
      severity: 'warning', code: 'preview.story.hud', ui: { page: 'custom', customPageId: pageId, componentId: component.id },
      message: `常驻画布「${componentName(component)}」使用了${reason}，本次剧情预览不显示此项。`,
      help: '请在常驻画布调整组件或数据来源。',
    });
    return { ...component, active: false };
  }
  const components = projection.components.map(authored => {
    if (authored.repeat || authored.stageDisplay || authored.recordImage) return unavailable(authored, '动态页面内容');
    if (!visualKinds.has(authored.kind)) return unavailable(authored, '专用控件');
    if (uiLayoutProblem(authored)) return unavailable(authored, '未知版本的布局');
    const inputs = uiControllerPageInputs(authored) && uiDesignPageSnapshot(project, authored).values;
    const snapshot = uiPropertyControlSnapshot(project, authored, variables, inputs, context);
    const { values } = snapshot;
    let { component } = snapshot;
    properties.set(component.id, values);
    if (component.binding && component.binding !== 'title') return unavailable(component, '其他页面的内容绑定');
    if (component.visibleWhen && !storyConditionReadable(component.visibleWhen, parameters)) {
      return unavailable(component, '无法读取的显示条件');
    }
    if (component.kind === 'progress' && component.propertyControls?.value && values.value === undefined) {
      const binding = hudProgressBinding(project, component);
      if (!binding) return unavailable(component, '失效的进度来源');
      component = { ...component, value: hudProgressValue(binding, variables) };
    }
    if (component.kind === 'button' && component.assetId && component.skin?.idle === undefined) {
      component = { ...component, skin: { ...component.skin, idle: component.assetId } };
    }
    for (const key of ['active', 'visible'] as const) {
      const control = component.propertyControls?.[key];
      if (!control) continue;
      if (typeof values[key] !== 'boolean') return unavailable(component, '失效的显隐来源');
      if (!current && control.parameterId && component[key] === false) component = { ...component, [key]: true };
    }
    return component;
  });
  const rows = resolveUiHierarchy(components, {
    viewport: project,
    playerOpacity: Number(project.playerDefaults?.dialogueOpacity ?? 1),
    visible: component => !current || !component.visibleWhen || matches(component.visibleWhen, variables),
    state: component => {
      const sampled = properties.get(component.id);
      const enabled = sampled?.enabled ?? (!component.propertyControls?.enabled && (!component.enabledWhen || satisfied(component.enabledWhen)));
      const selected = sampled?.selected ?? (component.selectedWhen && satisfied(component.selectedWhen));
      const available = !component.readOnly && (!component.action || uiActionAvailable(theme, component.action));
      return uiDesignPreviewState('idle', component, { enabled, selected }, available);
    },
  });
  return { rows, theme, warnings, components, disabled, variables, problems };
}

export function resolveStoryHudPreview(project: Project, values: Record<string, VariableValue>) {
  const scene = storyHudScene(project, values);
  if (!scene) return;
  const rows = scene.rows.filter(visibleMember);
  return { theme: scene.theme, rows, inspect: () => inspectStoryHud(project, scene, rows) };
}

export type StoryHudScene = NonNullable<ReturnType<typeof resolveStoryHudPreview>>;

function visibilityGates(component: UiComponent, components: ReadonlyMap<string, UiComponent>) {
  const gates: Gate[] = [];
  let part: UiComponent | undefined = component;
  while (part) {
    const { active, visible } = part.propertyControls ?? {};
    if (visible?.parameterId) gates.push({ parameterId: visible.parameterId });
    if (part.visibleWhen) gates.push({ condition: part.visibleWhen });
    if (active?.parameterId) gates.push({ parameterId: active.parameterId });
    part = part.parentId ? components.get(part.parentId) : undefined;
  }
  return gates.reverse();
}

export function prepareStoryHud(project: Project) {
  const items: StoryHudItem[] = [];
  const scene = storyHudScene(project);
  if (!scene) return { items, warnings: [] as Diagnostic[] };
  const { rows, warnings, theme } = scene;
  const components = new Map(rows.map(({ component }) => [component.id, component]));
  for (const { component, geometry: box, state } of rows.filter(visibleMember)) {
    const { kind, style = {} } = component;
    const text = component.propertyControls?.text;
    const hasText = kind === 'text' || kind === 'button' && !component.skin?.hideText;
    const assetId = kind === 'image' ? uiImageAsset(component, state) : kind === 'button' ? uiSkinAsset(component.skin, state) : undefined;
    const fontAssetId = hasText ? style.fontAssetId ?? theme.fontAssetId : undefined;
    const outlineAlpha = Math.round((style.outlineOpacity ?? 1) * (style.outlineColor?.length === 9 ? parseInt(style.outlineColor.slice(7), 16) : 255));
    const background = kind === 'button' ? assetId ? '#00000000' : uiStateColor(component, state, theme.accent)
      : kind === 'image' && !uiImagePaintsFill(component) ? '#00000000' : style.background ?? (kind === 'progress' ? '#283133' : '#00000000');
    const rect = { x: box.renderMatrix[4], y: box.renderMatrix[5], width: box.width, height: box.height };
    items.push({ id: component.id, kind, rect, matrix: box.renderMatrix, opacity: style.opacity ?? 1, gates: visibilityGates(component, components),
      style: { background, textColor: uiTextColor(component, theme, state), align: style.align ?? (kind === 'button' ? 'center' : 'left'),
        ...(hasText ? pickTextShadow(style) : {}),
        ...(kind === 'progress' ? { fillColor: style.selectedBackground ?? theme.accent } : {}),
        fontSize: uiComponentFontSize(component, theme, project.width, project.height),
        ...(fontAssetId ? { fontAssetId } : {}), radius: style.radius ?? 0, borderWidth: style.borderWidth ?? 0,
        borderColor: style.borderColor ?? '#000000', outlineWidth: style.outlineWidth ?? 0,
        outlineColor: (style.outlineColor ?? '#000000').slice(0, 7) + outlineAlpha.toString(16).padStart(2, '0'),
        imageFit: kind === 'button' ? component.skin?.fit ?? 'stretch' : style.imageFit ?? 'contain' },
      ...(hasText ? { text: component.binding === 'title' ? project.name : component.text, parameterId: text?.parameterId, format: text?.format } : {}),
      ...(kind === 'progress' ? { value: component.value ?? 0, ...hudProgressBinding(project, component) } : {}),
      ...(assetId ? { assetId } : {}),
    });
  }
  return { items, warnings };
}
