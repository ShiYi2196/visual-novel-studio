/**
 * 按数据重复: a panel with `repeat` is one row of a list. The game draws it once
 * for every record of a list it keeps (core/game-data.ts), top to bottom, inside
 * the panel that contains it, which becomes the area the rows scroll in.
 *
 * The row is built from ordinary controls. While a row is drawn, the values the
 * list offers describe that row's record, so a text following 「记录的台词」
 * shows a different line in every row. Everything else about a control is
 * shared by all rows: there is one control, drawn many times.
 *
 * A row is as tall as it was designed, except that the text showing the list's
 * growing value gets the lines it needs and controls hidden for a record give
 * their place back, exactly as the layout already does for one control.
 */
import { effectiveUiComponents, type GameListKey, type Project, type UiComponent } from './model';
import { gameDataEntry, gameListEntry } from './game-data';
import { uiAncestors, uiSubtreeIds } from './ui-hierarchy';
import { resolveUiLayout, uiLayoutValues } from './ui-layout';
import { projectUiObjectComponents } from './ui-object-projection';
import { systemRowLists, systemRowPageSizeLimit } from './ui-system-list-schema';
import { uiValueSourceAtoms } from './ui-value-stack-schema';

export const uiRepeatPartKinds: ReadonlySet<UiComponent['kind']> = new Set(['panel', 'text', 'image', 'progress', 'button']);
export function uiSystemRepeat(source?: GameListKey): source is typeof systemRowLists[number] {
  return systemRowLists.some(key => key === source);
}
export function uiRepeatPageSize(row: UiComponent): number | undefined {
  const source = row.repeat?.source;
  if (!uiSystemRepeat(source)) return;
  return Math.max(1, Math.min(systemRowPageSizeLimit, row.repeat?.pageSize ?? (source === 'saveSlots' ? 6 : 9)));
}
const kindNames: Partial<Record<UiComponent['kind'], string>> = { panel: '面板', text: '文字', image: '图片', progress: '进度条' };

/** The controls a control is laid out with: its page under the active scheme, or its custom page. */
export function uiRepeatSiblings(project: Project, componentId: string): UiComponent[] {
  for (const page of project.ui.customPages ?? []) if (page.components.some(component => component.id === componentId)) return page.components;
  const effective = effectiveUiComponents(project.ui), found = effective.find(component => component.id === componentId);
  return found ? effective.filter(component => component.page === found.page) : [];
}

/** The repeated row a control belongs to: itself, or the nearest one around it. */
export function uiRepeatRow(components: readonly UiComponent[], component: UiComponent): UiComponent | undefined {
  return component.repeat ? component : uiAncestors(components, component.id).find(ancestor => ancestor.repeat);
}

/** The list whose records the control can read, if it sits in a repeated row. */
export function uiRepeatSource(project: Project, component: UiComponent): GameListKey | undefined {
  const siblings = uiRepeatSiblings(project, component.id);
  return siblings.length ? uiRepeatRow(siblings, component)?.repeat?.source : undefined;
}

/** The row and everything inside it, in the order the controls are declared. */
export function uiRepeatParts(components: readonly UiComponent[], row: UiComponent): UiComponent[] {
  const ids = uiSubtreeIds(components, row.id);
  return components.filter(component => ids.has(component.id));
}

/** The text that makes its row taller: the first one showing the list's growing value. */
export function uiRepeatGrowingText(project: Pick<Project, 'variables'>, components: readonly UiComponent[], row: UiComponent): UiComponent | undefined {
  const grows = row.repeat && gameListEntry(row.repeat.source).grows;
  if (!grows) return;
  const parameters = new Set(project.variables.filter(variable => variable.source === grows).map(variable => variable.id));
  return uiRepeatParts(components, row).find(part => {
    if (part.id === row.id || !(part.kind === 'text' || part.kind === 'button' && !part.skin?.hideText)) return false;
    const control = part.propertyControls?.text;
    return control?.stack ? uiValueSourceAtoms(control.stack.base).some(atom => atom.kind === 'row' && atom.field === grows || atom.kind === 'variable' && parameters.has(atom.variableId)) : parameters.has(control?.parameterId ?? '');
  });
}

export function uiRepeatGrowthChain(components: readonly UiComponent[], row: UiComponent, growing: UiComponent): UiComponent[] {
  const ancestors = uiAncestors(components, growing.id), boundary = ancestors.findIndex(component => component.id === row.id);
  const chain = [growing, ...ancestors.slice(0, boundary < 0 ? ancestors.length : boundary)];
  if (growing.objectId === row.id) chain.push(row);
  return chain.filter(component => !component.objectId);
}

/** How far down the row its contents reach as designed, as a share of the row's
 * height. What is left below them stays under the contents of every row. */
export function uiRepeatExtent(components: readonly UiComponent[], row: UiComponent, viewport: { width: number; height: number }): number {
  components = projectUiObjectComponents(components);
  const geometry = resolveUiLayout(components, viewport), height = geometry.get(row.id)?.height ?? 0;
  if (!(height > 0)) return 1;
  let bottom = 0;
  for (const part of components) {
    if (part.parentId !== row.id || part.childLayer === 'background') continue;
    const found = geometry.get(part.id);
    if (!found) continue;
    // The child's overflow is in its own coordinates; its local matrix carries it into the row's.
    const { x, y, width, height: tall } = found.overflow, matrix = found.localMatrix;
    for (const [px, py] of [[x, y], [x + width, y], [x, y + tall], [x + width, y + tall]]) bottom = Math.max(bottom, matrix[1] * px + matrix[3] * py + matrix[5]);
  }
  return Math.max(0, Math.min(1, bottom / height));
}

/** Why the game could not draw this row as a list; the first reason only. */
export function uiRepeatProblem(components: readonly UiComponent[], row: UiComponent): string | undefined {
  if (!row.repeat) return;
  const name = row.name || (row.objectRoot ? '按数据重复的对象' : '按数据重复的面板');
  if (row.kind !== 'panel') return `「${name}」不是面板，不能按数据重复。请取消重复，或把内容放进一个面板再重复那个面板。`;
  if (row.repeat.source === 'choices' && row.page !== 'choice') return `「${name}」读取当前剧情选项，需要放在系统选项页。`;
  if (row.repeat.source === 'choices' && row.repeat.limit !== undefined) return `「${name}」不能限制当前选项的显示条数，以免玩家无法选择被隐藏的路线。`;
  const list = gameListEntry(row.repeat.source);
  if (uiSystemRepeat(list.key) && (row.page !== list.page || row.repeat.limit !== undefined)) return `「${name}」要放在对应的系统页面，并设置每页条数而非限制总条数。`;
  if (row.repeat.pageSize !== undefined && !uiSystemRepeat(list.key)) return `「${name}」的数据来源不支持分页。`;
  const byId = new Map(components.map(component => [component.id, component])), area = row.parentId ? byId.get(row.parentId) : undefined;
  if (!area || area.kind !== 'panel') return row.objectRoot ? `请为「${name}」指定一个父对象或旧版面板作为列表显示区域。它自己是其中的一行。` : `「${name}」要放在另一个面板里：外面的面板决定这个列表显示在哪里、有多大，它自己是其中的一行。`;
  if (uiAncestors(components, row.id).some(ancestor => ancestor.repeat)) return `「${name}」已经在另一个按数据重复的面板里，列表里不能再套列表。`;
  const layout = uiLayoutValues(row);
  if (layout.rotation !== 0 || layout.scaleX !== 1 || layout.scaleY !== 1) return `「${name}」是列表的一行，不能旋转、缩放或镜像；行里的控件可以。`;
  if (uiLayoutValues(area).scroll !== 'none') return `「${area.name || '外面的面板'}」不需要再开启滚动：按数据重复的列表自己会滚动。请把它的滚动改为“不滚动”。`;
  for (const part of uiRepeatParts(components, row)) {
    const partName = part.id === row.id ? name : part.name || kindNames[part.kind] || '控件';
    if (part.stageDisplay) return `「${partName}」是演出显示组件，请放在按数据重复的列表行外。`;
    if (uiLayoutValues(part).scroll !== 'none') return `「${partName}」是按数据重复的一行或在行里，不能单独滚动；整个列表会一起滚动。`;
    if (part.action || part.blueprintId || Object.values(part.events ?? {}).some(Boolean) || part.scriptBehaviors?.length || part.shortcut) return `「${partName}」位于重复列表内，请使用点击交互的“本行操作”，移除普通点击动作、事件蓝图和快捷键。组件挂载和旧版脚本挂载须移到行外。`;
    if (part.id === row.id) continue;
    if (part.repeat) return `「${partName}」在「${name}」里，列表里不能再套列表。`;
    if (!uiRepeatPartKinds.has(part.kind)) return `「${name}」的每一行目前只能放面板、文字、图片、进度条和记录操作按钮；请把「${partName}」移到行外。`;
    if (part.kind === 'button' && !gameListEntry(row.repeat.source).action) return `「${name}」的数据暂不提供记录操作；请把「${partName}」按钮移到行外。`;
    if (part.binding) return `「${partName}」显示的是页面自带的内容，不能放在按数据重复的行里；请改用普通文字并让它跟随游戏数据。`;
  }
}

export function uiRecordActionProblem(components: readonly UiComponent[], component: UiComponent): string | undefined {
  if (!component.recordAction) return;
  const row = uiRepeatRow(components, component);
  if (component.kind !== 'button' || !row?.repeat || gameListEntry(row.repeat.source).action?.id !== component.recordAction) return `「${component.name || '控件'}」的本行操作需要放在提供此操作的重复列表内，并使用按钮。`;
}

export function uiRecordImageProblem(components: readonly UiComponent[], component: UiComponent): string | undefined {
  if (!component.recordImage) return;
  const row = uiRepeatRow(components, component);
  if (component.kind !== 'image' || !uiSystemRepeat(row?.repeat?.source) || component.assetParameterId || component.propertyControls?.image) return `「${component.name || '控件'}」的本行缩略图需要放在支持缩略图的重复行内，不能同时绑定图片参数。`;
}

export function uiHasSystemRepeat(components: readonly UiComponent[], source: 'saveSlots' | 'galleryEntries', mode?: 'save' | 'load'): boolean {
  const page = gameListEntry(source).page;
  const peers = components.filter(component => component.page === page);
  const available = (component: UiComponent) => [component, ...uiAncestors(peers, component.id)].every(part => !part.disabled && (!part.saveMode || part.saveMode === mode));
  return peers.some(row => row.repeat?.source === source && !uiRepeatProblem(peers, row)
    && uiRepeatParts(peers, row).some(component => component.recordAction === 'activate' && available(component) && !uiRecordActionProblem(peers, component)));
}

/** Why a control cannot read a record's value: the value belongs to a list the control is not a row of. */
export function uiRepeatDataProblem(project: Pick<Project, 'variables'>, components: readonly UiComponent[], component: UiComponent, parameterId: string): string | undefined {
  const variable = project.variables.find(item => item.id === parameterId), list = variable?.source && gameDataEntry(variable.source).list;
  if (!variable || !list) return;
  if (uiRepeatRow(components, component)?.repeat?.source === list) return;
  return `「${variable.name}」是${gameListEntry(list).name}里一条记录的内容，只有按「${gameListEntry(list).name}」重复的面板里的控件才读得到。`;
}

