import type { IrValue } from '../core/blueprints/ir';
import type { StoryPageSlot } from '../core/blueprints/lowering';
import type { BlueprintGraph, BlueprintValue, Diagnostic, Project, UiPageParameter, VariableValue } from '../core/model';
import { uiPageContractProblem, uiPageInputProblem, uiPageInputValues, uiPageInterface, uiPageNodeContractId, uiPageNodePageId,
  uiPageNodePins, uiPageParameterDefault } from '../core/ui-page-interface';
import { blueprintPageOpening, openingModalFromInput, uiPageOpeningProblem } from '../core/ui-page-opening';
import { uiPageOpenProblem } from '../core/ui-pages';
import { prepareGodotCalledPage } from './godot-game-page';
import type { GodotUiHandlers } from './godot-ui-button';
import type { GodotMediaRequest } from './godot-visuals';

type Page = ReturnType<typeof prepareGodotCalledPage>['page'];
type Variant = { page: Page; fixed: Record<string, BlueprintValue> };
const portTypes = (ports: UiPageParameter[] = []) => Object.fromEntries(ports.map(port => [port.id, port.dataType]));

export function godotStoryPages(project: Project, requireMedia: GodotMediaRequest, warnings: Diagnostic[],
  variables: Record<string, VariableValue>, events: GodotUiHandlers, include: (page: Page) => void) {
  const calls = new Map<string, { name: string; variants: Variant[] }>();
  const sources = new Map<string, { pageId: string; opening: ReturnType<typeof blueprintPageOpening> }>();
  let count = 0;

  function bind(graph: BlueprintGraph) {
    const slots = new Map<string, StoryPageSlot>();
    for (const node of graph.nodes) {
      if (node.type !== 'showUiPage') continue;
      const pageId = uiPageNodePageId(graph, node);
      const page = project.ui.customPages.find(item => item.id === pageId);
      if (!page) throw new Error('「打开页面」需要指定一个自定义页面。');
      const opening = blueprintPageOpening(project, pageId, node);
      const problem = uiPageOpenProblem(project, pageId, opening.wait, openingModalFromInput(opening.input))
        ?? uiPageOpeningProblem(project, pageId, opening) ?? uiPageContractProblem(project, pageId, uiPageNodeContractId(graph, node));
      if (problem) throw new Error(`页面「${page.name}」${problem}`);
      const pins = uiPageNodePins(project, graph, node);
      if (!pins || pins.length !== node.pins.length || pins.some(pin => !node.pins.some(item => item.id === pin.id && item.dataType === pin.dataType && item.direction === pin.direction))) {
        throw new Error(`页面「${page.name}」的连接点已变化，请重新选择页面。`);
      }
      const definition = uiPageInterface(project, uiPageNodeContractId(graph, node));
      const key = `page_${sources.size}`;
      sources.set(key, { pageId, opening });
      calls.set(key, { name: page.name, variants: [] });
      slots.set(node.id, { key, pageId, inputs: portTypes(definition?.inputs), outputs: portTypes(definition?.outputs) });
    }
    return slots.size ? slots : undefined;
  }

  function prepare(key: string, argumentsById: Record<string, IrValue | undefined>) {
    const source = sources.get(key), call = calls.get(key);
    if (!source || !call) throw new Error('找不到页面打开节点。');
    const { pageId, opening } = source;
    const supplied: Record<string, BlueprintValue> = {}, fixed: Record<string, BlueprintValue> = {};
    const ports = uiPageInterface(project, pageId)?.inputs ?? [];
    for (const port of ports) {
      const linked = Object.hasOwn(argumentsById, port.id);
      const value = linked ? argumentsById[port.id] : uiPageParameterDefault(port);
      const dynamic = ['number', 'string', 'boolean', 'uiTransform'].includes(port.dataType);
      if (!linked && port.required && port.defaultValue === undefined) throw new Error(`缺少页面输入「${port.name}」。`);
      if (!dynamic && value === undefined) throw new Error(`页面输入「${port.name}」需要固定的资源引用。`);
      const initial = value === undefined ? uiPageParameterDefault(port) : value;
      const issue = uiPageInputProblem(project, pageId, port, initial);
      if (issue) throw new Error(issue);
      supplied[port.id] = initial as BlueprintValue;
      if (!dynamic) fixed[port.id] = supplied[port.id];
    }
    if (call.variants.some(item => Object.entries(fixed).every(([id, value]) => item.fixed[id] === value))) return;
    if (++count > 512) throw new Error('页面调用组合超过 512 个，请减少不同的资源输入。');
    const inputs = uiPageInputValues(project, pageId, supplied);
    const owner = `${key}:${call.variants.length}`;
    const { page } = prepareGodotCalledPage(project, owner, { pageId, inputs, outputs: [] }, requireMedia, warnings, variables, events, opening);
    call.variants.push({ page, fixed });
    include(page);
  }

  return { bind, prepare, calls };
}

export type GodotStoryPages = ReturnType<typeof godotStoryPages>;
