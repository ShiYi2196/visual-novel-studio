import type { Project } from '../core/model';
import { supportsCanvasPage, type GodotCanvasPageRequest } from '../core/godot-canvas';
import { dataTableProblems, referencedDataTables } from '../core/data-table';
import { applyUiRectChanges } from '../core/ui-arrange';
import { uiPageControllerProjection } from '../core/ui-logic';
import { uiTablePage } from '../core/ui-table-repeat';
import { uiPageInputValues } from '../core/ui-page-interface';
import { resolveUiPageOpening } from '../core/ui-page-opening';
import { projectDataTables } from './godot-data-tables';
import { projectGodotPage, type GodotUiAction } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

const actions = new Set<GodotUiAction>(['return', 'close']);

export function compileCanvasPage(source: Project, { pageId, changes }: Pick<GodotCanvasPageRequest, 'pageId' | 'changes'>) {
  const page = source.ui.customPages.find(item => item.id === pageId);
  if (!page || source.gameRuntime?.pageId === pageId || !supportsCanvasPage(page.components)) throw new Error('此页面需要使用设计画布。');
  const opening = resolveUiPageOpening(source, pageId);
  if (opening.presentation === 'overlay') throw new Error('叠加页面需要使用设计画布。');
  let project = source;
  if (changes.length) {
    const draft = { ...page, components: page.components.map(item => ({ ...item })) };
    project = { ...source, ui: { ...source.ui, customPages: source.ui.customPages.map(item => item === page ? draft : item) } };
    applyUiRectChanges(project, { page: 'custom', ownerId: pageId }, changes);
  }
  const inputs = uiPageInputValues(project, pageId);
  const variables = Object.fromEntries(project.variables.map(item => [item.id, item.initial]));
  const pageDefaults = Object.fromEntries((project.ui.pageVariables?.[pageId] ?? []).map(item => [item.id, item.initial]));
  const media = new Map<string, 'font' | 'image' | 'video'>();
  const requireMedia: GodotMediaRequest = (id, kind) => {
    if (kind !== 'audio') media.set(id, kind);
  };
  const projection = uiPageControllerProjection(project, pageId);
  const { templates, problems } = uiTablePage(project, page, projection.components);
  if (problems.length) throw new Error(problems[0].message);
  const used = new Set([...templates.values()].map(template => template.table.id));
  const tables = referencedDataTables(project.dataTables, used);
  const errors = dataTableProblems({ assets: project.assets, dataTables: tables });
  if (errors.length) throw new Error(errors[0].message);
  const dataTables = projectDataTables(tables, requireMedia);
  // 由播放器的动态布局计算裁剪与变换。拖动只替换布局数据，控件实例保持原位。
  const view = projectGodotPage(project, pageId, 'gamePage', requireMedia, [], variables, undefined, projection,
    { inputs, pageDefaults, forceLayout: true });
  if (view.problems.length) throw new Error(view.problems[0].message);
  const layers = view.layers(view.rows, actions);
  const { background, textColor, accent, fontSize, dialogueHeight, dialogueOpacity, fontAssetId } = view.theme;
  if (fontAssetId) requireMedia(fontAssetId, 'font');
  if (page.backgroundId) requireMedia(page.backgroundId, 'image');
  return {
    media, layers, layout: view.layout,
    scene: {
      name: project.name, width: project.width, height: project.height, variables, preferences: project.playerDefaults, dataTables,
      ui: { background, textColor, accent, fontSize, dialogueHeight, dialogueOpacity, fontAssetId },
      page: { pageId, inputs, pageDefaults, opening, background: page.backgroundId, backgroundColor: page.background },
    },
  };
}

export type CanvasPage = ReturnType<typeof compileCanvasPage>;

/** 只有挂载时决定的属性变化才需要重新建树。普通变换、文字、外观走稳定 ID。 */
export function canvasPageUpdate(next: CanvasPage, previous?: CanvasPage) {
  const shape = ({ scene, layers }: CanvasPage) => JSON.stringify([scene, layers.map(item => {
    // 重复行的运行实例使用带行号的 ID，模板变更时需重新展开。
    if (item.tableRepeat) return item;
    const { frame, text, value, style, button, ...layer } = item;
    return [layer, frame.layoutId, style.fontAssetId, button?.hideText, layer.kind === 'video' && style.imageFit];
  })]);
  if (!previous || shape(previous) !== shape(next)) {
    return { scene: next.scene, layout: next.layout, layers: next.layers };
  }
  const layers = next.layers.filter((item, index) => JSON.stringify(item) !== JSON.stringify(previous.layers[index]));
  const layout = JSON.stringify(previous.layout) === JSON.stringify(next.layout) ? undefined : next.layout;
  return { layout, layers };
}
