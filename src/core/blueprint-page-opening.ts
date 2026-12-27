import type { BlueprintNode } from './model';
import { blueprintStaticInput, unknownBlueprintValue, type StaticValueContext } from './blueprint-static-values';
import { blueprintPageOpening, openingModalFromInput, uiPageOpeningProblem, type ResolvedUiPageOpening } from './ui-page-opening';
import { uiPageOpenProblem } from './ui-pages';

/** Both graph validation and execution paths must use the actual target's defaults. */
export function analyzeBlueprintPageOpening(context: StaticValueContext, node: BlueprintNode) {
  const { project, graph } = context;
  const pageId = blueprintStaticInput(context, node, 'pageId');
  const modal = blueprintStaticInput(context, node, 'modalMode') ?? 'page';
  // The pin default is a snapshot for display. Only an override or a wire supplies wait.
  const explicitWait = Object.hasOwn(node.properties, 'wait') || graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'wait');
  const wait = explicitWait ? blueprintStaticInput(context, node, 'wait') ?? true : undefined;
  const openings: ResolvedUiPageOpening[] = [];
  const result = { pageId, dynamicInput: modal === unknownBlueprintValue, openings };
  if (modal !== unknownBlueprintValue && !['page', 'modal', 'modeless', 'passthrough'].includes(String(modal))) {
    return { ...result, problem: '请选择有效的底层输入设置。' };
  }
  if (pageId === unknownBlueprintValue) return { ...result, problem: undefined };
  if (typeof pageId !== 'string' || !pageId) return { ...result, problem: '请选择有效的页面；内置模板和新增页面使用同一页面目录。' };
  if (wait !== undefined && wait !== unknownBlueprintValue && typeof wait !== 'boolean') return { ...result, problem: '等待关闭需要开关值。' };

  // Dynamic input may allow controls and may let the underlying page receive events.
  // Check the least restrictive validation case and preserve unknown modality in the path.
  const modalMode = modal === unknownBlueprintValue ? 'modal' : modal;
  let problem: string | undefined;
  for (const mode of wait === unknownBlueprintValue ? [true, false] : [wait]) {
    const opening = blueprintPageOpening(project, pageId, { pageOpening: node.pageOpening, properties: { modalMode, ...(mode === undefined ? {} : { wait: mode }) } });
    const reason = uiPageOpenProblem(project, pageId, opening.wait, openingModalFromInput(opening.input))
      ?? uiPageOpeningProblem(project, pageId, opening);
    if (reason) problem ??= reason;
    else openings.push(opening);
  }
  return { ...result, problem: openings.length ? undefined : problem };
}
