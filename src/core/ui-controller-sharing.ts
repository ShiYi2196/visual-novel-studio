import { z } from 'zod';
import { gameDataKeys, uiPageSchema, variableAssetKind, type Project, type UiComponent, type Variable } from './model';
import { uiActionAvailable } from './ui-availability';
import { uiControllerChoices, uiControllerRouteKey } from './ui-controller-routes';
import { uiControllerPageIdSchema, uiControllerRouteLimit, uiControllerSchema, uiControllerSlotSource, uiControllerSlotSourceSchema, type UiController, type UiControllerSlotSource } from './ui-controller-schema';
import { blueprintResources } from './project-resources';
import { uiControllerPageDisplayProperties, uiControllerPageOutputType } from './ui-controller-page-ports';
import { uiPageInterface, uiPageInterfaceKnown } from './ui-page-interface';

const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const identity = { id: identifier, name: z.string().min(1).max(240) };
const dependencySchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...identity, kind: z.literal('variable'), type: z.enum(['number', 'boolean', 'string', 'image', 'video']), scope: z.enum(['project', 'player']), dataSource: z.enum(gameDataKeys).optional() }),
  z.strictObject({ ...identity, kind: z.literal('blueprint') }),
  z.strictObject({ ...identity, kind: z.literal('character') }),
  z.strictObject({ ...identity, kind: z.literal('pageInput'), pageId: uiControllerPageIdSchema, type: z.enum(['number', 'boolean', 'string', 'asset']) }),
  z.strictObject({ ...identity, kind: z.literal('pageOutput'), pageId: uiControllerPageIdSchema, type: z.enum(['number', 'boolean', 'string']) }),
]);
const logicSchema = z.strictObject({ format: z.literal('vns-ui-controller-logic'), version: z.literal(1), page: uiPageSchema,
  slots: z.array(uiControllerSlotSourceSchema).min(1).max(uiControllerRouteLimit), dependencies: z.array(dependencySchema).max(uiControllerRouteLimit * 2),
});
export type UiControllerLogic = z.infer<typeof logicSchema>;
export type UiControllerLogicDependency = z.infer<typeof dependencySchema>;
type DependencyKind = UiControllerLogicDependency['kind'];
type DependencyReference = { kind: 'variable' | 'blueprint' | 'character'; id: string } | { kind: 'pageInput' | 'pageOutput'; id: string; pageId: string };
const logicTextLimit = 512_000;

export function uiControllerDependencyKey(kind: DependencyKind, id: string, pageId?: string) { return pageId ? `${kind}:${JSON.stringify([pageId, id])}` : `${kind}:${id}`; }
export function uiControllerLogicDependencyKey(reference: DependencyReference) { return uiControllerDependencyKey(reference.kind, reference.id, 'pageId' in reference ? reference.pageId : undefined); }

function slotDependencies(slot: UiControllerSlotSource): DependencyReference[] {
  if (slot.kind === 'input' || slot.kind === 'display') return [{ kind: 'variable', id: slot.parameterId }];
  if (slot.kind === 'pageInput' || slot.kind === 'pageOutput') return [{ kind: slot.kind, id: slot.parameterId, pageId: slot.pageId }];
  if (slot.kind === 'action' && slot.blueprintId) return [{ kind: 'blueprint', id: slot.blueprintId }];
  if ((slot.kind === 'preference' || slot.kind === 'action') && slot.characterId) return [{ kind: 'character', id: slot.characterId }];
  return [];
}

function requireDependencies(logic: UiControllerLogic) {
  const references = logic.slots.flatMap(slotDependencies), needed = new Set(references.map(uiControllerLogicDependencyKey));
  const pages = new Set(references.flatMap(reference => 'pageId' in reference ? [reference.pageId] : []));
  if (pages.size > 1 || [...pages].some(id => logic.page === 'custom' ? id.startsWith('ui:') : id !== 'ui:' + logic.page)) throw new Error('分享文本的页面端口不属于同一来源页面。');
  for (const dependency of logic.dependencies) if (!needed.delete(uiControllerLogicDependencyKey(dependency))) throw new Error('分享文本包含重复或未使用的依赖声明。');
  if (needed.size) throw new Error('分享文本缺少部分依赖声明，未导入任何槽位。');
  const dependencies = new Map(logic.dependencies.map(dependency => [uiControllerLogicDependencyKey(dependency), dependency]));
  for (const slot of logic.slots) if (slot.kind === 'pageInput') {
    const dependency = dependencies.get(uiControllerDependencyKey(slot.kind, slot.parameterId, slot.pageId));
    if (dependency?.kind !== 'pageInput' || !uiControllerPageDisplayProperties(dependency.type).includes(slot.property)) throw new Error('分享文本的页面输入类型与显示属性不兼容。');
  }
  return logic;
}

function variableSignature(variable: Variable) { return {
  type: variable.type === 'asset' ? variableAssetKind(variable) : variable.type,
  scope: variable.persistent ? 'player' as const : 'project' as const,
  dataSource: variable.source,
}; }

export function uiControllerSingletonSlot(slot: UiControllerSlotSource): boolean {
  return slot.kind === 'stage' || slot.kind === 'stageDisplay' || slot.kind === 'view' || slot.kind === 'text' && ['title', 'speaker', 'dialogue', 'confirmation'].includes(slot.binding);
}

export function captureUiControllerLogic(project: Project, page: UiComponent['page'], controller: UiController, pageId = page === 'custom' ? '' : 'ui:' + page): UiControllerLogic {
  const slots = [...controller.routes.map(uiControllerSlotSource), ...(controller.openSlots ?? [])];
  if (!slots.length) throw new Error('还没有可分享的槽位。');
  const dependencies = new Map<string, UiControllerLogicDependency>();
  for (const reference of slots.flatMap(slotDependencies)) {
    const { id } = reference;
    const key = uiControllerLogicDependencyKey(reference);
    if (dependencies.has(key)) continue;
    let dependency: UiControllerLogicDependency | undefined;
    if (reference.kind === 'variable') {
      const item = project.variables.find(variable => variable.id === id);
      if (item) {
        const { type, scope, dataSource } = variableSignature(item);
        if (type && type !== 'audio') dependency = { kind: reference.kind, id, name: item.name || id, type, scope, dataSource };
      }
    } else if ('pageId' in reference) {
      const { kind } = reference;
      if (reference.pageId !== pageId) throw new Error('控制器中有不属于当前页面的端口，请修复后再分享。');
      const definition = uiPageInterface(project, pageId);
      if (definition && uiPageInterfaceKnown(definition)) {
        const item = (kind === 'pageInput' ? definition.inputs : definition.outputs).find(parameter => parameter.id === id);
        if (item) {
          const { dataType: type, name } = item;
          if (kind === 'pageInput' && (uiControllerPageOutputType(type) || type === 'asset')) dependency = { kind, id, pageId, name, type };
          if (kind === 'pageOutput' && uiControllerPageOutputType(type)) dependency = { kind, id, pageId, name, type };
        }
      }
    } else {
      const { kind } = reference;
      const item = (kind === 'blueprint' ? blueprintResources(project) : project.characters).find(item => item.id === id);
      if (item) dependency = { kind, id, name: item.name };
    }
    if (!dependency) throw new Error(`依赖「${id}」已不存在或不符合槽位类型，请修复后再分享。`);
    dependencies.set(key, dependency);
  }
  return requireDependencies(logicSchema.parse({ format: 'vns-ui-controller-logic', version: 1, page, slots, dependencies: [...dependencies.values()] }));
}

export function serializeUiControllerLogic(logic: UiControllerLogic): string {
  const text = JSON.stringify(requireDependencies(logicSchema.parse(logic)), null, 2);
  if (text.length > logicTextLimit) throw new Error('分享文本过长，请拆分控制器后再分享。');
  return text;
}

export function parseUiControllerLogic(text: string): UiControllerLogic {
  if (text.length > logicTextLimit) throw new Error('分享文本过长。');
  const source = text.trim(), fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]+?)\r?\n```$/i.exec(source);
  let json: unknown;
  try { json = JSON.parse(fenced?.[1] ?? source); }
  catch { throw new Error('请粘贴完整的控制器分享文本；内容不是有效的 JSON。'); }
  if (typeof json !== 'object' || !json || !('format' in json) || json.format !== 'vns-ui-controller-logic') throw new Error('这不是控制器逻辑分享文本。');
  if (!('version' in json) || json.version !== 1) throw new Error('不支持此控制器分享版本，请检查双方的编辑器版本。');
  const parsed = logicSchema.safeParse(json);
  if (!parsed.success) throw new Error('控制器分享内容无效或与此版本不兼容；不会导入任何槽位。');
  return requireDependencies(parsed.data);
}

export function uiControllerLogicCandidates(project: Project, page: UiComponent['page'], logic: UiControllerLogic, dependency: UiControllerLogicDependency, pageId = page === 'custom' ? '' : 'ui:' + page) {
  const { kind } = dependency;
  if (kind === 'character') return project.characters.map(({ id, name }) => ({ id, name }));
  const key = uiControllerLogicDependencyKey(dependency);
  const slots = logic.slots.filter(slot => slotDependencies(slot).some(ref => uiControllerLogicDependencyKey(ref) === key));
  const choices = new Set(uiControllerChoices(project, page, pageId).map(choice => choice.key));
  if (kind === 'pageInput' || kind === 'pageOutput') {
    const definition = uiPageInterface(project, pageId);
    if (!definition || !uiPageInterfaceKnown(definition)) return [];
    const parameters = kind === 'pageInput' ? definition.inputs : definition.outputs;
    return parameters.filter(parameter => parameter.dataType === dependency.type && slots.every(slot => (slot.kind === 'pageInput' || slot.kind === 'pageOutput') && slot.kind === kind
      && choices.has(uiControllerRouteKey({ ...slot, pageId, parameterId: parameter.id })))).map(({ id, name }) => ({ id, name }));
  }
  if (kind === 'blueprint') return blueprintResources(project).filter(graph => slots.every(slot => slot.kind === 'action' && choices.has(uiControllerRouteKey({ ...slot, blueprintId: graph.id })))).map(({ id, name }) => ({ id, name }));
  return project.variables.filter(variable => {
    const signature = variableSignature(variable);
    return signature.type === dependency.type && signature.scope === dependency.scope && signature.dataSource === dependency.dataSource
      && slots.every(slot => (slot.kind === 'input' || slot.kind === 'display') && choices.has(uiControllerRouteKey({ ...slot, parameterId: variable.id })));
  }).map(({ id, name }) => ({ id, name }));
}

export function mergeUiControllerLogic(project: Project, page: UiComponent['page'], controller: UiController | undefined, logic: UiControllerLogic, mapping: ReadonlyMap<string, string>, pageId = page === 'custom' ? '' : 'ui:' + page): UiController {
  logic = requireDependencies(logicSchema.parse(logic));
  if (page !== logic.page) throw new Error('控制器逻辑只能导入同类页面；系统页面与自定义页面不能混用。');
  const previous = controller ?? { version: 1 as const, routes: [] };
  if (previous.routes.length + (previous.openSlots?.length ?? 0) + logic.slots.length > uiControllerRouteLimit) throw new Error('导入后将超过控制器槽位上限，未导入任何槽位。');
  for (const dependency of logic.dependencies) {
    const target = mapping.get(uiControllerLogicDependencyKey(dependency));
    if (!target || !uiControllerLogicCandidates(project, page, logic, dependency, pageId).some(candidate => candidate.id === target)) throw new Error(`请为「${dependency.name}」明确选择兼容的本地依赖。`);
  }
  const mappedId = (kind: DependencyKind, id: string, sourcePageId?: string) => mapping.get(uiControllerDependencyKey(kind, id, sourcePageId))!;
  const occupied = new Set([...previous.routes, ...(previous.openSlots ?? [])].filter(uiControllerSingletonSlot).map(uiControllerRouteKey));
  const choices = new Set(uiControllerChoices(project, page, pageId).map(choice => choice.key));
  const openSlots = logic.slots.map(source => {
    let slot = source;
    if (slot.kind === 'input' || slot.kind === 'display') slot = { ...slot, parameterId: mappedId('variable', slot.parameterId) };
    if (slot.kind === 'pageInput' || slot.kind === 'pageOutput') slot = { ...slot, pageId, parameterId: mappedId(slot.kind, slot.parameterId, slot.pageId) };
    if (slot.kind === 'action' && slot.blueprintId) slot = { ...slot, blueprintId: mappedId('blueprint', slot.blueprintId) };
    if ((slot.kind === 'preference' || slot.kind === 'action') && slot.characterId) slot = { ...slot, characterId: mappedId('character', slot.characterId) };
    const key = uiControllerRouteKey(slot);
    const fixedPreference = slot.kind === 'action' && slot.action === 'setPlayerPreference' && uiActionAvailable(project.ui, slot.action);
    if (!choices.has(key) && !fixedPreference) throw new Error('分享文本包含当前页面不支持的槽位，未导入任何槽位。');
    if (uiControllerSingletonSlot(slot)) {
      if (occupied.has(key)) throw new Error('已有相同的系统专用槽位；请另选控制器或先处理重复项。未导入任何槽位。');
      occupied.add(key);
    }
    return slot;
  });
  return uiControllerSchema.parse({ ...previous, openSlots: [...(previous.openSlots ?? []), ...openSlots] });
}
