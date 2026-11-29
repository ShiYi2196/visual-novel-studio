import { z } from 'zod';
import { blueprintTypeNames } from './blueprint';
import { blueprintAssetKindNames } from './blueprint-asset-node';
import { componentBlueprintEventNames, componentBlueprintNodeAvailable, componentBlueprintPins, componentEventValueKeys, isComponentBlueprintNode } from './component-v2-blueprint';
import { componentDefinitionV2, componentFieldForPin } from './component-v2-contract';
import { componentEventTypes, componentFieldSchema, componentFieldTypes, componentIdentitySchema, componentMessageSchema, componentStateSchema } from './component-v2-schema';
import { blueprintPinSchema, type BlueprintGraph, type BlueprintNode, type Project } from './model';
import { sameProjectValue } from './project-history';
import { projectGraphs } from './project-resources';
import { uiEventInActiveInstance, uiGraphOnPage, uiPageComponents } from './ui-logic';
import { uiPage } from './ui-pages';
import type { BlueprintFragment } from './blueprint-clipboard';

const name = z.string().min(1).max(120);
const description = z.string().max(240).optional();
const owner = z.strictObject({ id: componentIdentitySchema, name, version: z.literal([1, 2]) });
const message = z.strictObject({ payloadType: componentMessageSchema.shape.payloadType, description });
const member = { id: z.string(), owner: owner.optional() };
const referenceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('state'), ...member, declaration: z.strictObject({
    name, description, type: componentStateSchema.shape.type, itemType: componentStateSchema.shape.itemType,
  }).optional() }),
  z.strictObject({ kind: z.literal('field'), ...member, declaration: z.strictObject({
    name, description, pinType: blueprintPinSchema.shape.dataType, required: z.boolean(), type: z.enum(componentFieldTypes).optional(),
    itemType: componentFieldSchema.shape.itemType, assetKind: componentFieldSchema.shape.assetKind, targetKind: componentFieldSchema.shape.targetKind,
    variableType: componentFieldSchema.shape.variableType, access: componentFieldSchema.shape.access,
    min: componentFieldSchema.shape.min, max: componentFieldSchema.shape.max, maxItems: componentFieldSchema.shape.maxItems,
    options: componentFieldSchema.shape.options, variableAccess: componentFieldSchema.shape.access, objectAccess: z.enum(['read', 'write']).optional(),
  }).optional() }),
  z.strictObject({ kind: z.literal('send'), ...member, declaration: message.optional(), allowed: z.boolean() }),
  z.strictObject({ kind: z.literal('receive'), id: z.string(), pageId: z.string().optional(), pageName: name.optional(), schemeId: z.string().optional(),
    available: z.boolean(), compatible: z.boolean(), declaration: message.optional(), publishers: z.array(z.strictObject({ owner, declaration: message })).max(512) }),
  z.strictObject({ kind: z.literal('event'), ...member, events: z.array(z.strictObject({
    id: componentIdentitySchema, type: z.enum(componentEventTypes), interval: z.number().finite().optional(), messageName: componentMessageSchema.shape.name.optional(),
    declaration: message.optional(), subscribed: z.boolean().optional(),
  })).max(64) }),
]);

export const blueprintComponentReferencesSchema = z.record(componentIdentitySchema, referenceSchema);
type Reference = z.infer<typeof referenceSchema>;
type Kind = Reference['kind'];

function memberAddress(node: BlueprintNode): { kind: Kind; id: string } | undefined {
  const text = (value: unknown) => typeof value === 'string' ? value : '';
  switch (node.type) {
    case 'getComponentState': case 'setComponentState': return { kind: 'state', id: text(node.properties.stateId) };
    case 'getInput': return { kind: 'field', id: text(node.properties.inputId) };
    case 'getComponentVariable': case 'setComponentVariable': return { kind: 'field', id: text(node.properties.fieldId) };
    case 'sendComponentMessage': return { kind: 'send', id: text(node.properties.message) };
    case 'eventComponentMessage': return { kind: 'receive', id: text(node.properties.message) };
    case 'getComponentEventValue': return { kind: 'event', id: text(node.properties.key) };
  }
}

const messagePageId = (graph: Pick<BlueprintGraph, 'uiPageId'>, node: BlueprintNode) =>
  (typeof node.properties.pageId === 'string' && node.properties.pageId) || graph.uiPageId;

export function componentReferencesMatchNodes(references: Record<string, Reference>, nodes: readonly BlueprintNode[], source: BlueprintFragment['source']): boolean {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const owner = Object.values(references).flatMap(reference => reference.kind !== 'receive' && reference.owner ? [reference.owner] : [])[0];
  if (owner && owner.id !== source.graphId) return false;
  return Object.entries(references).every(([id, reference]) => {
    const node = byId.get(id);
    if (!node) return false;
    const address = memberAddress(node);
    return !!address && address.kind === reference.kind && address.id === reference.id
      && (reference.kind === 'receive' || sameProjectValue(owner, reference.owner))
      && (node.type !== 'getInput' || reference.kind === 'field' && !!reference.owner)
      && (reference.kind !== 'receive' || reference.pageId === messagePageId({ uiPageId: source.pageId }, node));
  }) && nodes.every(node => (!isComponentBlueprintNode(node.type) && !(owner && node.type === 'getInput')) || Object.hasOwn(references, node.id));
}

const ownerOf = (graph: BlueprintGraph) => graph.componentDefinition && { id: graph.id, name: graph.name, version: graph.componentDefinition.version };
const summarize = (value?: string) => value?.replace(/\s+/g, ' ').trim().slice(0, 240) || undefined;
const messageOf = (item: { payloadType?: z.infer<typeof componentMessageSchema>['payloadType']; description?: string } | undefined) =>
  item && { payloadType: item.payloadType, description: summarize(item.description) };
type Publisher = Extract<Reference, { kind: 'receive' }>['publishers'][number];

function messagePublishers(project: Project) {
  const byName = new Map<string, Publisher[]>();
  for (const graph of projectGraphs(project)) {
    const definition = componentDefinitionV2(graph);
    if (!definition) continue;
    const owner = ownerOf(graph)!;
    for (const entry of definition.messages ?? []) {
      if (!definition.capabilities?.emits?.includes(entry.name)) continue;
      if (!byName.has(entry.name)) byName.set(entry.name, []);
      byName.get(entry.name)!.push({ owner, declaration: messageOf(entry)! });
    }
  }
  return byName;
}

function componentReferences(project: Project, graph: BlueprintGraph, nodes: readonly BlueprintNode[], include: (node: BlueprintNode) => boolean): Record<string, Reference> {
  const owner = ownerOf(graph), definition = componentDefinitionV2(graph);
  const pagePublishers = new Map<string, Set<string>>();
  let publishersByName: ReturnType<typeof messagePublishers> | undefined;
  const declarationFor = (name: string) => messageOf(definition?.messages?.find(item => item.name === name));
  function capture(node: BlueprintNode): Reference | undefined {
    const address = memberAddress(node);
    if (!address) return;
    const { kind, id } = address;
    if (kind === 'state') {
      const state = definition?.state?.find(item => item.id === id);
      return { kind, id, owner, declaration: state && { name: state.name, description: summarize(state.description), type: state.type, itemType: state.itemType } };
    }
    if (kind === 'field') {
      const pin = graph.exposedInputs.find(item => item.id === id), field = pin && componentFieldForPin(graph, pin);
      return { kind, id, owner, declaration: pin && { name: pin.name, description: summarize(field?.description ?? pin.description), pinType: pin.dataType,
        required: pin.required, type: field?.type, itemType: field?.itemType, assetKind: field?.assetKind, targetKind: field?.targetKind,
        variableType: field?.variableType, access: field?.access, min: field?.min, max: field?.max, maxItems: field?.maxItems, options: field?.options,
        variableAccess: definition?.capabilities?.variables?.find(item => item.fieldId === id)?.access,
        objectAccess: definition?.capabilities?.objects?.find(item => item.fieldId === id)?.access } };
    }
    if (kind === 'send') return { kind, id, owner, allowed: !!definition?.capabilities?.emits?.includes(id), declaration: declarationFor(id) };
    if (kind === 'event') return { kind, id, owner, events: (definition?.events ?? []).map(event => ({
      id: event.id, type: event.event, interval: event.intervalSeconds,
      ...(event.message ? { messageName: event.message, declaration: declarationFor(event.message), subscribed: !!definition?.capabilities?.receives?.includes(event.message) } : {}),
    })) };
    const pageId = messagePageId(graph, node), page = pageId ? uiPage(project, pageId) : undefined;
    const eventScheme = typeof node.properties.uiInstanceId === 'string' ? node.properties.uiInstanceId : '';
    const schemeId = page?.template ? graph.uiInstanceId || eventScheme || project.ui.activeInstanceId || 'base' : undefined;
    const scoped = !schemeId ? project : { ...project, ui: { ...project.ui, activeInstanceId: schemeId === 'base' ? undefined : schemeId } };
    const knownScheme = !schemeId || schemeId === 'base' || project.ui.instances?.some(instance => instance.id === schemeId);
    const available = !!page && !page.disabled && !!knownScheme && uiGraphOnPage(scoped, graph, page.id) && uiEventInActiveInstance(scoped, node);
    const scope = JSON.stringify([pageId, schemeId]);
    if (page && available && !pagePublishers.has(scope)) {
      const components = uiPageComponents(scoped, page.id).flatMap(component => component.scriptBehaviors ?? []);
      const stage = project.minigames.filter(game => game.mode === 'blueprint' && game.uiPageId === page.id).flatMap(game => game.stageObjects ?? []).flatMap(mount => mount.components);
      pagePublishers.set(scope, new Set([...components, ...stage].filter(mount => mount.enabled !== false).map(mount => mount.graphId)));
    }
    const mounted = pagePublishers.get(scope);
    const all = (publishersByName ??= messagePublishers(project)).get(id) ?? [];
    const declaration = all.length ? { payloadType: all[0].declaration.payloadType } : undefined;
    const compatible = all.every(item => item.declaration.payloadType === declaration?.payloadType);
    const publishers = all.filter(item => mounted?.has(item.owner.id)).sort((first, second) => first.owner.id.localeCompare(second.owner.id));
    return { kind, id, pageId, pageName: page?.name, schemeId, available, compatible, declaration, publishers };
  }
  const references: Record<string, Reference> = Object.create(null);
  for (const node of nodes) if (include(node)) {
    const reference = capture(node);
    if (reference) references[node.id] = reference;
  }
  return references;
}

export function captureBlueprintComponentReferences(project: Project, graph: BlueprintGraph, nodes: readonly BlueprintNode[]) {
  const references = componentReferences(project, graph, nodes, node => isComponentBlueprintNode(node.type) || node.type === 'getInput' && !!graph.componentDefinition);
  return JSON.parse(JSON.stringify(references)) as typeof references;
}

const referenceLabels: Record<Kind, string> = { state: '实例状态', field: '组件字段', send: '发送组件消息', receive: '接收页面消息', event: '组件事件数据' };
const nameAndId = (id: string, name?: string) => name && name !== id ? `「${name}」(${id.slice(0, 120)})` : `「${id.slice(0, 120) || '未选择'}」`;
const valueLabel = (type: keyof typeof blueprintTypeNames, itemType?: string) => `${blueprintTypeNames[type]}${itemType ? `／${Object.hasOwn(blueprintTypeNames, itemType) ? blueprintTypeNames[itemType as keyof typeof blueprintTypeNames] : itemType}` : ''}`;
const messageLabel = (declaration?: z.infer<typeof message>) => declaration ? `${declaration.payloadType ? valueLabel(declaration.payloadType) : '无载荷'}${declaration.description ? ' · ' + declaration.description : ''}` : '消息未声明';

function describe(reference: Reference): string {
  if (reference.kind === 'receive') {
    const publishers = reference.publishers.slice(0, 4).map(item => nameAndId(item.owner.id, item.owner.name) + (item.declaration.description ? `（${item.declaration.description}）` : ''));
    return `${nameAndId(reference.pageId ?? '', reference.pageName)}${reference.schemeId ? `／方案 ${reference.schemeId.slice(0, 120)}` : ''} · ${nameAndId(reference.id)} · ${messageLabel(reference.declaration)} · ${publishers.length ? '本页配置的发送组件：' + publishers.join('、') + (reference.publishers.length > publishers.length ? `等 ${reference.publishers.length} 项` : '') : '本页未配置发送组件'}`;
  }
  const scope = reference.owner ? `${nameAndId(reference.owner.id, reference.owner.name)}（第 ${reference.owner.version} 版） · ` : '无组件定义 · ';
  if (reference.kind === 'send') return scope + `${nameAndId(reference.id)} · ${messageLabel(reference.declaration)}${reference.allowed ? '' : ' · 未授权发送'}`;
  if (reference.kind === 'event') {
    const events = reference.events.slice(0, 6).map(event => `${componentBlueprintEventNames[event.type]}${event.messageName
      ? `(${event.messageName} · ${messageLabel(event.declaration)}${event.subscribed ? '' : ' · 未授权订阅'})` : event.interval === undefined ? '' : `(${event.interval} 秒)`}`);
    return scope + `${Object.hasOwn(componentEventValueKeys, reference.id) ? componentEventValueKeys[reference.id as keyof typeof componentEventValueKeys] : nameAndId(reference.id)} · ${events.length ? events.join('、') + (reference.events.length > events.length ? `等 ${reference.events.length} 项` : '') : '未声明事件'}`;
  }
  if (!reference.declaration) return scope + `${nameAndId(reference.id)} · 未声明`;
  if (reference.kind === 'state') {
    const state = reference.declaration;
    return scope + `${nameAndId(reference.id, state.name)} · ${valueLabel(state.type, state.itemType)}${state.description ? ' · ' + state.description : ''}`;
  }
  const field = reference.declaration;
  const access = field.variableAccess ?? (field.type === 'variable' ? field.access : field.objectAccess);
  const fieldType = field.type === 'variable' ? '作品变量' : field.type === 'enum' ? '选项' : field.type === 'color' ? '颜色' : field.type === 'object' ? '界面对象' : valueLabel(field.pinType, field.itemType);
  const kind = field.variableType ? valueLabel(field.variableType) : field.assetKind ? blueprintAssetKindNames[field.assetKind] : field.targetKind;
  const options = field.options?.slice(0, 4).map(option => nameAndId(option.value, option.label));
  const details = [access && (access === 'read' ? '只读' : access === 'write' ? '可修改' : '读写'), field.required && '必填',
    field.min !== undefined && `下限 ${field.min}`, field.max !== undefined && `上限 ${field.max}`, field.maxItems !== undefined && `最多 ${field.maxItems} 项`,
    options?.length && options.join('、') + (field.options!.length > options.length ? `等 ${field.options!.length} 项` : ''), field.description].filter(Boolean);
  return [scope + `${nameAndId(reference.id, field.name)} · ${fieldType}${kind ? '／' + kind : ''}`, ...details].join(' · ');
}

function incompatibility(graph: BlueprintGraph, node: BlueprintNode, current: Reference, original: Reference | undefined): string | undefined {
  if (isComponentBlueprintNode(node.type) && !componentBlueprintNodeAvailable(graph, node.type)) return node.type === 'eventComponentMessage' ? '目标必须是页面事件图。' : '目标必须是第二版组件的蓝图实现。';
  if (!current.id) return;
  if (current.kind === 'receive' && !current.available) return '消息入口不属于目标图的页面或方案。';
  if (current.kind === 'receive' && !current.compatible) return '目标作品同名消息的载荷类型不一致。';
  if (current.kind === 'receive' && !current.declaration) return '目标作品没有声明可发送的同名消息。';
  if (current.kind === 'send' && (!current.allowed || !current.declaration)) return '目标组件未声明或未授权发送该消息。';
  if (current.kind === 'field' && (node.type === 'getComponentVariable' || node.type === 'setComponentVariable')) {
    if (current.declaration?.type !== 'variable' || !current.declaration.variableAccess) return '目标组件没有授权的同标识作品变量字段。';
    if (node.type === 'setComponentVariable' && (current.declaration.access !== 'readWrite' || current.declaration.variableAccess !== 'readWrite')) return '目标变量字段只读，不能写入。';
  }
  if (current.kind === 'field' && !current.declaration) return '目标图没有声明该输入字段。';
  if (current.kind === 'state' && !current.declaration) return '目标组件没有声明该实例状态。';
  if (current.kind === 'state' && original?.kind === 'state' && original.declaration && current.declaration &&
    (original.declaration.type !== current.declaration.type || original.declaration.itemType !== current.declaration.itemType)) return '实例状态的类型或列表项类型不兼容。';
  if (current.kind === 'field' && original?.kind === 'field' && original.declaration && current.declaration &&
    (original.declaration.pinType !== current.declaration.pinType || original.declaration.itemType !== current.declaration.itemType ||
      (node.type !== 'getInput' && original.declaration.variableType !== current.declaration.variableType))) return '组件字段的引脚、变量或列表项类型不兼容。';
  if ((current.kind === 'send' || current.kind === 'receive') && original?.kind === current.kind && current.declaration && original.declaration &&
    current.declaration.payloadType !== original.declaration.payloadType) return '消息的载荷类型不兼容。';
  const pin = node.pins.find(pin => pin.id === 'value');
  if (current.kind === 'state' && pin?.dataType !== current.declaration?.type) return '实例状态的引脚类型不兼容。';
  if (current.kind === 'field' && pin?.dataType !== (node.type === 'getInput' ? current.declaration?.pinType : current.declaration?.variableType ?? 'any')) return '组件字段的引脚类型不兼容。';
  if ((current.kind === 'send' || current.kind === 'receive') && pin?.dataType !== current.declaration?.payloadType) return '消息的载荷引脚不兼容。';
  if (current.kind === 'event') {
    if (!Object.hasOwn(componentEventValueKeys, current.id)) return '目标组件事件没有此数据项。';
    const expected = componentBlueprintPins(undefined, graph, node)?.find(pin => pin.id === 'value');
    if (expected && pin?.dataType !== expected.dataType) return '组件事件数据的引脚类型不兼容。';
  }
}

export function reviewBlueprintComponentReferences(project: Project, graph: BlueprintGraph, fragment: BlueprintFragment) {
  const originals = fragment.version === 5 || fragment.version === 6 || fragment.version === 7 ? fragment.componentReferences : undefined;
  const sameProject = fragment.source.projectId === project.id, sameGraph = sameProject && fragment.source.graphId === graph.id;
  const source = sameProject ? projectGraphs(project).find(candidate => candidate.id === fragment.source.graphId) : undefined;
  const current = componentReferences(project, graph, fragment.nodes, node => isComponentBlueprintNode(node.type) ||
    node.type === 'getInput' && (!!originals?.[node.id] || !!graph.componentDefinition || !!source?.componentDefinition));
  const warnings = new Set<string>(), conflicts = new Set<string>();
  for (const node of fragment.nodes) {
    const reference = current[node.id];
    if (!reference) continue;
    const original = originals?.[node.id];
    const problem = incompatibility(graph, node, reference, original);
    const header = `「${node.name}」：${referenceLabels[reference.kind]}`;
    const names = `来源：${original ? describe(original) : '片段未记录所属组件或页面的契约'}；目标：${describe(reference)}。`;
    if (problem) conflicts.add(`${header}。${names}${problem}`);
    else if (!original || !sameGraph || !sameProjectValue(original, reference)) warnings.add(`${header}。${names}${!original ? '请显式核对作用域后再粘贴。' : '继续粘贴会使用目标的声明。'}`);
  }
  return { warnings: [...warnings], conflicts: [...conflicts], references: current };
}
