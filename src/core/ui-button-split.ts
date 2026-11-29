import { makeId, uiComponentLimit, type BlueprintGraph, type Project, type UiComponent } from './model';
import { requireProjectFormat, uiCaptionProjectFormat } from './project-format';
import { cloneData } from './project-mutation';
import { graphShape, projectReferences, undescribedIdentities, type ReferencePath } from './project-references';
import { projectGraphs } from './project-resources';
import { uiButtonTooltipFollowsText } from './ui-button-behavior-state';
import { assertUnlocked, templatePage, type TemplatePage } from './ui-component-templates';
import { uiAncestors, uiHierarchyDepthLimit } from './ui-hierarchy';
import { componentName } from './ui-names';
import { uiPageTheme } from './ui-page-settings';
import { uiPropertyDefault } from './ui-properties';
import { uiRepeatRow } from './ui-repeat';

type Style = NonNullable<UiComponent['style']>;
type SplitTarget = { page: TemplatePage; index: number; button: UiComponent; theme: ReturnType<typeof uiPageTheme> };

const rect = { x: 0, y: 0, width: 1, height: 1 };
const backgrounds = ['background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground'] as const;
const captionKeys = ['fontSize', 'fontAssetId', 'textColor', 'hoverTextColor', 'selectedTextColor', 'disabledTextColor', 'align',
  'outlineWidth', 'outlineColor', 'outlineOpacity', 'shadowX', 'shadowY', 'shadowBlur', 'shadowSpread', 'shadowColor', 'shadowOpacity'] as const;
const surfaceKeys = ['borderColor', 'borderWidth', 'radius'] as const;
const supportedStyle = new Set<string>([...backgrounds, ...captionKeys, ...surfaceKeys, 'opacity']);
const transparentStyle = Object.fromEntries(backgrounds.map(property => [property, '#00000000'])) as Style;

function pickStyle<Key extends keyof Style>(style: Style | undefined, keys: readonly Key[]): Partial<Pick<Style, Key>> {
  return Object.fromEntries(keys.flatMap(key => style?.[key] === undefined ? [] : [[key, style[key]]])) as Partial<Pick<Style, Key>>;
}

function recordAt(project: Project, path: ReferencePath): unknown {
  let value: unknown = project;
  for (const key of path) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function projectUseProblem(project: Project, pageId: string, id: string): string | undefined {
  const graphs = new Set(projectGraphs(project));
  for (const { kind, role, id: target, path } of projectReferences(project)) {
    if (kind === 'graph' && role === 'define') {
      const candidate = recordAt(project, path.slice(0, -1)) as Partial<BlueprintGraph> | undefined;
      if (Array.isArray(candidate?.nodes) && Array.isArray(candidate?.links)) graphs.add(candidate as BlueprintGraph);
    }
    if (kind !== 'component' || target !== id || role !== 'use') continue;
    if (path[0] === 'contentBrowser' || path[0] === 'extensions' && path[1] === 'credits') continue;
    if (path[0] === 'ui' && path[1] === 'animations') return '界面动画仍引用此按钮。请先移除对应轨道，或选择只包装。';
    const nodeIndex = path.lastIndexOf('nodes');
    if ((path[0] === 'blueprints' || path[0] === 'timelinePresets') && nodeIndex >= 0 && path.at(-2) === 'properties' && path.at(-1) === 'componentId') {
      const node = recordAt(project, path.slice(0, nodeIndex + 2)) as BlueprintGraph['nodes'][number] | undefined;
      if (node?.type === 'eventClick' || node?.type === 'eventButton') continue;
    }
    return `此按钮仍被工程数据“${path.join('.')}”引用，不能确认拆分后保留其用途。请先解除该引用，或选择只包装。`;
  }
  for (const graph of graphs) {
    if (undescribedIdentities(graph, graphShape, new Set([id])).length) return `蓝图“${graph.name}”含无法识别用途的按钮标识。请先调整，或选择只包装。`;
    if (graph.uiPageId && graph.uiPageId !== pageId) continue;
    const nodes = new Map(graph.nodes.map(node => [node.id, node]));
    for (const link of graph.links) {
      const destination = nodes.get(link.toNodeId);
      if (link.toPinId !== 'componentId' && !destination?.pins.some(pin => pin.id === link.toPinId && pin.dataType === 'component')) continue;
      const source = nodes.get(link.fromNodeId);
      if (source?.type === 'literal' && typeof source.properties.value === 'string' && source.properties.value !== id) continue;
      return `蓝图“${graph.name}”中的“${destination?.name ?? '未知节点'}”使用动态控件目标，无法确认是否引用此按钮。请先调整，或选择只包装。`;
    }
  }
  if (project.runtimeExtensions?.length) return '工程包含高级运行时代码，无法确认它是否会访问旧按钮外观。请选择只包装。';
}

function splitTarget(project: Project, pageId: string, id: string): SplitTarget {
  const page = templatePage(project, pageId);
  if (!page) throw new Error('页面或界面方案已不存在，请重新选择。');
  const button = page.components.find(component => component.id === id);
  if (!button || button.kind !== 'button' || button.objectId || button.objectRoot) throw new Error('请选择当前页面上的旧版独立按钮。');
  assertUnlocked(page, button);
  const index = page.local.findIndex(component => component.id === id);
  if (index < 0) throw new Error('此按钮继承自另一界面方案，请切回来源方案。');
  const lists = page.page === 'custom' ? [page.local] : [project.ui.components, ...(project.ui.instances ?? []).map(scheme => scheme.components)];
  if (page.page !== 'custom' && (lists.some(list => list !== page.local && list.some(component => component.id === id))
    || project.ui.instances?.some(scheme => scheme.hiddenComponentIds?.includes(id)))) throw new Error('其他界面方案仍覆盖或隐藏此按钮，请先整理继承关系。');
  if (page.page !== 'custom' && (project.ui.instances?.length ?? 0) > 0) throw new Error('此系统页面参与界面方案继承，暂不能无损拆分，请选择只包装。');
  if (project.ui.prefabInstances?.some(instance => instance.rootId === id || Object.values(instance.ids).includes(id))) throw new Error('此按钮属于关联预制体，请先解除关联。');
  const ancestors = uiAncestors(page.components, id);
  if (ancestors.length + 2 > uiHierarchyDepthLimit) throw new Error(`拆分后的对象层级不能超过 ${uiHierarchyDepthLimit} 层。`);
  if (button.editor?.hidden || ancestors.some(parent => parent.editor?.hidden)) throw new Error('此按钮或父对象在编辑器中隐藏，请先显示。');
  if (button.template || button.templatePart || button.templateFontSize !== undefined || ancestors.some(parent => parent.template || parent.templatePart)) throw new Error('此按钮属于旧版模板结构，请保留原模板。');
  if (button.repeat || button.recordAction || uiRepeatRow(page.components, button)) throw new Error('此按钮参与重复记录，请保留现有结构。');
  if (lists.some(list => list.some(component => component.parentId === id || component.objectId === id))) throw new Error('此按钮仍有子项，文字和子项的布局无法无损拆分。');
  if (button.layout || button.inheritState || ancestors.some(parent => parent.kind !== 'panel' || parent.layout)) throw new Error('此按钮使用复杂布局或从父对象继承交互状态，请选择只包装。');
  if (button.width <= 0 || button.height <= 0 || ancestors.some(parent => parent.width <= 0 || parent.height <= 0)) throw new Error('按钮或父对象没有有效的显示区域，请先调整尺寸。');
  if (button.visibleWhen || button.enabledWhen || button.selectedWhen || button.saveMode || button.style?.playerOpacity) throw new Error('此按钮使用条件、存读档用途或玩家不透明度，请选择只包装。');
  if (button.binding || button.parameterId || button.assetParameterId || Object.keys(button.propertyControls ?? {}).length) throw new Error('此按钮使用系统内容或属性绑定，请先解除关联。');
  if (button.controller || button.scriptBehaviors?.length) throw new Error('此按钮已挂载页面逻辑、组件或旧版脚本，请选择只包装。');
  if (button.assetId || button.imageEffects || Object.entries(button.skin ?? {}).some(([key, value]) => key !== 'hideText' && value !== undefined)) throw new Error('此按钮使用底图、皮肤或图片效果，请选择只包装。');
  if (button.skin?.hideText || !button.text.trim()) throw new Error('此按钮没有显示中的文字，不需要拆分文字组件。');
  if (Object.entries(button.style ?? {}).some(([key, value]) => !supportedStyle.has(key) && value !== undefined)) throw new Error('此按钮使用不能无损转移的文字或外观设置，请选择只包装。');
  if (button.tooltip === undefined && uiButtonTooltipFollowsText(button) && button.text.length > 200) throw new Error('原按钮从文字生成的悬停提示过长，请先单独设置悬停提示。');
  if (page.local.length + 3 > uiComponentLimit) throw new Error('当前页面或方案没有足够的控件位置来拆分按钮。');
  const problem = projectUseProblem(project, pageId, id);
  if (problem) throw new Error(problem);
  return { page, index, button, theme: uiPageTheme(project, pageId) };
}

export function uiButtonSplitProblem(project: Project, pageId: string, id: string): string | undefined {
  try { splitTarget(project, pageId, id); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function splitLegacyUiButton(project: Project, pageId: string, id: string): UiComponent {
  const { page, index, button, theme } = splitTarget(project, pageId, id);
  const source = cloneData(button), ownerId = makeId('ui_object');
  const name = componentName(source).slice(0, 120);
  const { parentId, layer, childLayer, editor, inheritState, style, text, ...input } = source;
  const root: UiComponent = { id: ownerId, page: source.page, kind: 'panel', objectRoot: true, text: '', name,
    parentId, layer, childLayer, editor, inheritState, style: style?.opacity === undefined ? undefined : { opacity: style.opacity }, x: source.x, y: source.y, width: source.width, height: source.height };
  const base = { ...rect, page: source.page, objectId: ownerId };
  const resolvedBackgrounds = Object.fromEntries(backgrounds.map(property => [property, uiPropertyDefault(project, button, property, undefined, undefined, theme)])) as Style;
  const panel: UiComponent = { ...base, id: makeId('ui'), kind: 'image', name: '图像', text: '', style: { ...resolvedBackgrounds, ...pickStyle(style, surfaceKeys) } };
  const caption: UiComponent = { ...base, id: makeId('ui'), kind: 'text', name: '文字', text, style: { ...pickStyle(style, captionKeys), align: style?.align ?? 'center', textBox: 'caption' } };
  const click: UiComponent = { ...input, ...base, name: '点击交互', text: '', skin: { hideText: true }, style: transparentStyle };
  if (uiButtonTooltipFollowsText(button)) click.tooltip ??= text;
  else if (button.buttonBehaviors?.tooltipFromText === undefined && button.buttonBehaviors?.tooltip !== false) click.buttonBehaviors = { ...click.buttonBehaviors, tooltipFromText: false };

  page.local[index] = root;
  page.local.push(panel, caption, click);
  requireProjectFormat(project, uiCaptionProjectFormat);
  return root;
}
