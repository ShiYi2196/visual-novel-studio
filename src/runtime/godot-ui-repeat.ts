import type { Diagnostic, Project, UiComponent } from '../core/model';
import type { uiPageControllerProjection } from '../core/ui-logic';
import { uiRecordActionProblem, uiRecordImageProblem, uiRepeatParts, uiRepeatProblem } from '../core/ui-repeat';
import { uiRepeatSpec } from '../core/ui-repeat-spec';
import { gameListEntry } from '../core/game-data';
import { projectGodotPage } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

type Projection = ReturnType<typeof uiPageControllerProjection>;
type Page = ReturnType<typeof projectGodotPage>;

const outside = new Set(['x', 'y', 'width', 'height', 'anchorX', 'anchorY', 'pivotX', 'pivotY', 'layoutOrder']);

export function repeatRowProjection(projection: Projection, row: UiComponent) {
  const parts = uiRepeatParts(projection.components, row);
  const ids = new Set(parts.map(part => part.id));
  const controls = Object.entries(row.propertyControls ?? {});
  const outer: UiComponent = { ...row, repeat: undefined, visibleWhen: undefined, enabledWhen: undefined, selectedWhen: undefined,
    propertyControls: Object.fromEntries(controls.filter(([key]) => outside.has(key))) };
  const inner: UiComponent = { ...row, repeat: undefined, parentId: undefined, childLayer: undefined, transformInput: undefined,
    x: 0, y: 0, width: 1, height: 1, layout: { ...row.layout, version: 1, anchorX: 0, anchorY: 0, pivotX: 0, pivotY: 0 },
    propertyControls: Object.fromEntries(controls.filter(([key]) => !outside.has(key))) };
  return {
    page: { ...projection, components: projection.components.filter(item => !ids.has(item.id) || item.id === row.id).map(item => item.id === row.id ? outer : item) },
    parts: parts.map(item => item.id === row.id ? inner : item),
  };
}

export function prepareRepeatRow(project: Project, pageId: string, row: UiComponent, original: UiComponent[], parts: UiComponent[],
  page: Page, requireMedia: GodotMediaRequest) {
  const problem = uiRepeatProblem(original, row) ?? parts.map(part => uiRecordActionProblem(original, part) ?? uiRecordImageProblem(original, part)).find(Boolean);
  if (problem) throw new Error(problem);
  const source = row.repeat!.source;
  const list = gameListEntry(source);
  const action = source === 'choices' ? 'choiceRow' : 'recordRow';
  const buttons = parts.filter(part => part.kind === 'button');
  if (list.action && (buttons.length !== 1 || buttons[0].recordAction !== 'activate' || buttons[0].confirmBeforeClick)) {
    throw new Error(`每一行需要一个执行“${list.action.name}”的按钮`);
  }
  const line = page.rows.find(item => item.component.id === row.id);
  const position = line && page.placement(line);
  if (!line || !position || line.state === 'disabled' || !line.geometry?.width || !line.geometry.height) throw new Error('列表行已隐藏、停用或没有显示空间');
  const spec = uiRepeatSpec(project, original, row);
  const warnings: Diagnostic[] = [];
  const media: Parameters<GodotMediaRequest>[] = [];
  const view = projectGodotPage(project, pageId, 'choice', (...args) => media.push(args), warnings, {}, undefined,
    { components: parts, problems: [] }, { forceLayout: true, row: source });
  const layers = view.layers(view.rows, new Set([action]));
  if (warnings.length) throw new Error(warnings[0].message);
  const button = layers.find(layer => layer.button?.action === action);
  if (!view.layout || !layers.length) throw new Error('请给列表行添加可见的内容');
  if (list.action && (!button || button.button?.disabled)) throw new Error(`列表行缺少可用的“${list.action.name}”按钮`);
  if (list.grows && (!spec.grow || !layers.some(layer => layer.id === spec.grow && layer.bindings?.text))) {
    throw new Error(source === 'choices' ? '选项行需要显示本行选项文字' : '回顾行需要显示记录的台词');
  }
  for (const args of media) requireMedia(...args);
  return { id: row.id, frame: position.frame, width: position.frame.width, height: position.frame.height,
    buttonId: button?.id, gap: row.repeat!.gap ?? 0, scrollbar: row.repeat!.scrollbar ?? false, growing: spec.grow,
    growth: spec.growChain,
    extent: spec.extent,
    startsAtEnd: list.startsAtEnd ?? false, thumbnailFit: row.list?.thumbnailFit ?? 'contain',
    layout: view.layout, layers };
}
