import { choiceListMetrics } from '../core/choice-list-metrics';
import type { Diagnostic, Project, UiComponent } from '../core/model';
import { dialogueLayout, uiComponentFontSize } from '../core/ui';
import { collectionPixelRect } from '../core/ui-collection-layout';
import { uiTranslate } from '../core/ui-layout';
import { uiPageControllerProjection } from '../core/ui-logic';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { repeatRowProjection, prepareRepeatRow } from './godot-ui-repeat';
import type { Frame } from './godot-ui-frame';
import type { GodotUiEvents } from './godot-ui-events';
import { godotUiSkin, projectGodotPage, type GodotUiAction, type GodotUiLayer } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

function choiceLayouts(frame: Frame, component: UiComponent, fontSize: number) {
  const { width, height } = frame.clip;
  const layouts = [];
  let count = 1;
  for (;;) {
    const { gap, itemHeight, itemWidth, capacity, maxScroll } = choiceListMetrics(width, height, count, fontSize, component.list);
    const caption = component.list?.caption ? collectionPixelRect(component.list.caption, itemWidth, itemHeight)
      : { x: 12, y: 6, width: Math.max(1, itemWidth - 24), height: Math.max(1, itemHeight - 12) };
    layouts.push({ capacity, overflow: maxScroll > 0, itemWidth, itemHeight, gap, caption, fontSize: Math.min(fontSize, itemHeight - 12) });
    if (maxScroll > 0) return layouts;
    count = capacity + 1;
  }
}

export function godotChoiceList(project: Project, component: UiComponent, frame: Frame,
  projection: ReturnType<typeof projectGodotPage>, requireMedia: GodotMediaRequest, repeat?: ReturnType<typeof prepareRepeatRow>) {
  const { theme } = projection;
  const fontSize = uiComponentFontSize(component, theme, project.width, project.height);
  const fontAssetId = component.style?.fontAssetId ?? theme.fontAssetId;
  const bindings = projection.visualBindings(component);
  const reflow = !repeat && (typeof frame.layoutId === 'string' || bindings.fontSize) ? {
    fontSize: component.style?.fontSize ?? theme.fontSize,
    gapY: component.list?.gapY, itemHeight: component.list?.itemHeight, caption: component.list?.caption,
  } : undefined;
  const skin = { ...component.skin, ...godotUiSkin(component.skin, requireMedia, bindings) };
  if (!repeat && fontAssetId) requireMedia(fontAssetId, 'font');
  return { skin, bindings: Object.keys(bindings).length ? bindings : undefined,
    layouts: repeat ? [] : choiceLayouts(frame, component, fontSize), reflow, repeat,
    style: { textColor: theme.textColor, background: '#283133', align: 'center', ...component.style, fontAssetId, fontSize } };
}

function menuNarration(project: Project, requireMedia: GodotMediaRequest, warnings: Diagnostic[]) {
  if (!project.nodes.some(node => node.kind === 'choice' && node.prompt)) return;
  const pageId = presentedUiPageId(project, 'ui:say');
  const projection = projectGodotPage(project, pageId, 'narration', requireMedia, warnings);
  const { theme, rows, problems } = projection;
  if (!uiPage(project, pageId)?.disabled && !problems.length && rows.some(row => row.component.binding === 'dialogue' && projection.placement(row))) {
    const layers = projection.layers(rows);
    if (layers.some(layer => layer.prompt)) return { layers, layout: projection.layout };
  }
  const { margin, paddingTop, top, dialogueHeight } = dialogueLayout(project.width, project.height, theme);
  const { textColor, fontSize, fontAssetId, background } = theme;
  if (fontAssetId) requireMedia(fontAssetId, 'font');
  const layers: GodotUiLayer[] = [{ id: 'prompt', kind: 'text', opacity: [], prompt: true, inset: { x: margin, y: paddingTop }, style: { textColor, fontSize, fontAssetId, background, playerOpacity: true },
    frame: { matrix: uiTranslate(0, top), width: project.width, height: dialogueHeight, clip: { x: 0, y: 0, width: project.width, height: dialogueHeight } } }];
  return { layers, layout: undefined };
}

export function prepareGodotChoice(project: Project, requireMedia: GodotMediaRequest, warnings: Diagnostic[], useDialogue = false, events?: GodotUiEvents) {
  const pageId = presentedUiPageId(project, 'ui:choice');
  const page = uiPage(project, pageId);
  if (!page || page.disabled) return;
  const original = uiPageControllerProjection(project, pageId);
  const lists = original.components.filter(component => component.kind === 'choiceList' && !component.objectRoot || component.repeat?.source === 'choices');
  const source = lists[0];
  const row = source?.repeat?.source === 'choices' ? repeatRowProjection(original, source) : undefined;
  const projection = projectGodotPage(project, pageId, 'choice', requireMedia, warnings, {}, events, row?.page ?? original, { forceLayout: !!row });
  const fallback = (reason: string, componentId?: string): undefined => {
    projection.warn(projection.components.find(item => item.id === componentId), `${reason}，Godot 将使用默认选项`);
  };
  const { problems, rows } = projection;
  if (problems.length) return fallback(`控制器配置有误，${problems[0].message}`, problems[0].ownerId);
  if (!lists.length && page.template) return;
  if (lists.length !== 1) return fallback('需要一个明确的选项列表');
  const index = rows.findIndex(row => row.component.id === source.id);
  const list = row ? rows.find(item => item.component.id === source.parentId) : rows[index];
  const placement = list && projection.placement(list);
  if (!list || !placement || list.state === 'disabled') return fallback('的列表已隐藏、停用或超出显示范围', source.id);
  if (placement.gates || list.component.enabledWhen) return fallback('的列表带有动态显隐或操作条件', source.id);
  let repeat: ReturnType<typeof prepareRepeatRow> | undefined;
  if (row) {
    try { repeat = prepareRepeatRow(project, pageId, source, original.components, row.parts, projection, requireMedia); }
    catch (error) { return fallback(error instanceof Error ? error.message : String(error), source.id); }
  }
  const { component } = list;
  const appearance = godotChoiceList(project, component, placement.frame, projection, requireMedia, repeat);
  const narration = useDialogue ? undefined : menuNarration(project, requireMedia, warnings);
  const blueprintOnly = new Set<GodotUiAction>();
  return { ...projection.fields(), width: project.width, height: project.height, layout: projection.layout, ...projection.sounds(component), onShow: projection.onShow(),
    list: { id: source.id, ...placement, ...appearance },
    narration: narration?.layers ?? [], narrationLayout: narration?.layout,
    before: projection.layers(rows.slice(0, index), blueprintOnly),
    after: projection.layers(rows.slice(index + 1), blueprintOnly) };
}
