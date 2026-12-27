import { effectiveUiComponents, type Asset, type Project, type UiComponent } from './model';
import { componentFieldValueProblem, componentReferenceValueProblem } from './component-v2-contract';
import type { ComponentField, ComponentValue, BuiltinComponent } from './component-v2-schema';
import { uiComponentCatalog, uiComponentKinds, type UiComponentEventDefinition } from './ui-component-catalog';
import { uiProperties, uiPropertyApplies, type UiProperty } from './ui-properties';
import type { ProjectFormatVersion } from './project-format';
import { uiMountedBuiltinDescriptions, uiBuiltinAllowedPages, uiBuiltinCornerBadge, type UiBuiltinComponentDescription, type UiBuiltinFieldDescription, type UiBuiltinRenderRoute } from './ui-builtin-description';
import { uiScrollbarTargetSupports, uiScrollbarType } from './ui-scrollbar';
import { uiRepeatRow } from './ui-repeat';
import { isUiSystemPageRole, isUiSystemPresenterHost, uiSystemPresenterMountProblem, uiSystemPresenterType } from './ui-system-presenters';
import { isManagedListType } from './ui-managed-list-schema';
import { managedUiListProblems } from './ui-managed-list';
import { builtinUiPages } from './ui-page-catalog';

export { uiAttachableBuiltinDescriptions, uiBuiltinCornerBadge } from './ui-builtin-description';
export type { UiBuiltinComponentDescription, UiBuiltinFieldDescription, UiBuiltinPage, UiBuiltinRenderRoute } from './ui-builtin-description';

type UiBuiltinAdapterDescription = UiBuiltinComponentDescription & {
  editor: { route: UiBuiltinRenderRoute };
  player: { route: UiBuiltinRenderRoute };
};

function componentAssetKind(resource: Asset['kind'] | undefined): ComponentField['assetKind'] {
  switch (resource) {
    case 'image':
    case 'audio':
    case 'video':
    case 'font':
    case 'spine':
      return resource;
    default:
      return undefined;
  }
}

export function uiBuiltinPropertyField(property: UiProperty): UiBuiltinFieldDescription {
  const definition = uiProperties[property];
  const type: ComponentField['type'] = definition.resource ? 'asset' : definition.color ? 'color' : definition.options ? 'enum' : definition.type;
  return {
    type, name: definition.name, description: definition.description, defaultValue: definition.initial,
    ...(definition.min !== undefined ? { min: definition.min } : {}), ...(definition.max !== undefined ? { max: definition.max } : {}),
    ...(definition.options ? { options: Object.entries(definition.options).map(([value, label]) => ({ value, label })) } : {}),
    ...(componentAssetKind(definition.resource) ? { assetKind: componentAssetKind(definition.resource) } : {}), property,
    ...(definition.path.length ? { path: definition.path.join('.') } : {}), writable: definition.writable,
    prefabPublic: definition.writable && definition.path.length > 0,
  };
}

function describeUiBuiltinAdapter(kind: UiComponent['kind']): UiBuiltinAdapterDescription {
  const entry = uiComponentCatalog[kind];
  let fields: Readonly<Record<string, UiBuiltinFieldDescription>> | undefined;
  return {
    type: `ui.${kind}`, version: entry.version, name: entry.name, description: entry.description,
    get fields() {
      fields ??= Object.fromEntries((Object.keys(uiProperties) as UiProperty[]).filter(property => uiPropertyApplies({ id: 'builtin', page: entry.requiredPage ?? 'custom', kind, text: '', x: 0, y: 0, width: 1, height: 1 }, property)).map(property => [property, uiBuiltinPropertyField(property)]));
      return fields;
    },
    events: entry.events, allowedPages: uiBuiltinAllowedPages,
    minimumProjectFormat: entry.minimumProjectFormat,
    editor: { route: entry.route }, player: { route: entry.route },
  };
}

export const uiBuiltinAdapters = Object.fromEntries(uiComponentKinds.map(kind => [kind, describeUiBuiltinAdapter(kind)])) as
  Readonly<Record<UiComponent['kind'], UiBuiltinAdapterDescription>>;

export const uiBuiltinComponentDescriptions: ReadonlyMap<string, UiBuiltinComponentDescription> = new Map([
  ...Object.values(uiBuiltinAdapters).map(description => [description.type, description] as const),
  ...uiMountedBuiltinDescriptions.map(description => [description.type, description] as const),
]);
export function uiBuiltinDescription(type: string): UiBuiltinComponentDescription | undefined {
  return uiBuiltinComponentDescriptions.get(type);
}

export function uiBuiltinAdapter(kind: UiComponent['kind']): UiBuiltinAdapterDescription {
  return uiBuiltinAdapters[kind];
}

export function uiBuiltinRenderRoute(kind: UiComponent['kind'], target: 'editor' | 'player'): UiBuiltinRenderRoute {
  return uiBuiltinAdapters[kind][target].route;
}

export function uiBuiltinDefaultFields(description: UiBuiltinComponentDescription): Record<string, ComponentValue> {
  return Object.fromEntries(Object.entries(description.fields).flatMap(([id, field]) => field.defaultValue === undefined ? [] : [[id, structuredClone(field.defaultValue)]])) as Record<string, ComponentValue>;
}

export function createUiBuiltinMount(description: UiBuiltinComponentDescription, id: string) {
  return { id, builtin: { type: description.type, version: description.version, fields: uiBuiltinDefaultFields(description) }, graphId: '', event: 'show' as const, inputs: {} };
}

export function uiBuiltinAcceptsHost(description: UiBuiltinComponentDescription, owner: UiComponent): boolean {
  return description.attachable === true && description.allowedPages.includes(owner.page)
    && (!description.allowedHostKinds || description.allowedHostKinds.includes(owner.kind))
    && (isManagedListType(description.type) || description.type === uiScrollbarType ? !!owner.objectRoot && !owner.objectId : description.type === uiSystemPresenterType ? isUiSystemPresenterHost(owner) : !owner.objectRoot)
    && (description.type !== uiSystemPresenterType || owner.page === 'custom')
    && !owner.stageDisplay && !owner.audioSource && !owner.dialogueIndicator;
}

export function uiBuiltinUniqueness(mount: BuiltinComponent) {
  const role = mount.type === uiSystemPresenterType && isUiSystemPageRole(mount.fields.role) ? mount.fields.role : undefined;
  return { key: role ? `${mount.type}:${role}` : mount.type, role };
}

function projectHostComponents(project: Project, owner: UiComponent): readonly UiComponent[] {
  if (owner.page === 'custom') {
    const pages = project.ui.customPages;
    const page = pages.find(item => item.components.includes(owner)) ?? pages.find(item => item.components.some(component => component.id === owner.id));
    return page?.components ?? [];
  }
  const active = effectiveUiComponents(project.ui);
  if (active.includes(owner)) return active.filter(component => component.page === owner.page);
  const scheme = project.ui.instances?.find(instance => instance.components.includes(owner));
  const components = scheme ? effectiveUiComponents({ ...project.ui, activeInstanceId: scheme.id }) : project.ui.components.includes(owner) ? project.ui.components : active;
  return components.filter(component => component.page === owner.page);
}

function builtinHostComponents(project: Project, owner: UiComponent, pageComponents?: readonly UiComponent[]): readonly UiComponent[] {
  const peers = pageComponents ?? projectHostComponents(project, owner);
  if (peers.includes(owner)) return peers;
  return peers.some(component => component.id === owner.id)
    ? peers.map(component => component.id === owner.id ? owner : component)
    : [...peers, owner];
}

export function uiBuiltinFieldProblem(project: Project, owner: UiComponent, mount: BuiltinComponent, pageComponents?: readonly UiComponent[]): string | undefined {
  const description = uiBuiltinDescription(mount.type);
  if (!description) return `找不到内置组件描述“${mount.type}”。`;
  if (mount.version !== description.version) return `内置组件“${description.name}”需要版本 ${description.version}。`;
  if (!description.allowedPages.includes(owner.page)) return `内置组件“${description.name}”不支持此页面。`;
  if (!uiBuiltinAcceptsHost(description, owner)) return `内置组件“${description.name}”不支持此挂载对象。`;
  const { key, role } = uiBuiltinUniqueness(mount);
  if (mount.type === uiSystemPresenterType && !role) return '系统呈现只能添加到自定义页面的独立对象，并且必须选择有效的呈现用途。';
  const matches = owner.scriptBehaviors?.filter(behavior => behavior.builtin && uiBuiltinUniqueness(behavior.builtin).key === key) ?? [];
  if (matches.length > 1) return role ? '同一个对象不能重复添加相同的系统呈现用途。' : `同一个挂载对象只能添加一个“${description.name}”。`;
  if (isManagedListType(mount.type)) return !mount.list ? '缺少列表配置。' : managedUiListProblems(project, owner, mount.list, builtinHostComponents(project, owner, pageComponents))[0];
  for (const fieldId of Object.keys(mount.fields)) if (!Object.hasOwn(description.fields, fieldId)) return `字段“${fieldId}”不在内置组件“${description.name}”的描述中。`;
  if (description.editor.route === 'buttonSteps' && (typeof mount.fields.plan !== 'string' || !mount.fields.plan.trim())) return '点击步骤需要指定步骤方案。';
  const usesPage = role || Object.values(description.fields).some(field => {
    const type = field.type === 'list' ? field.itemType : field.type;
    return type === 'object' || type === 'component';
  });
  const peers = usesPage ? builtinHostComponents(project, owner, pageComponents) : pageComponents ?? [];
  if (mount.type === uiScrollbarType) {
    if (uiRepeatRow(peers, owner)) return '滚动条不能挂在重复行里。';
    if (mount.fields.target !== undefined) {
      const targets = peers.filter(component => component.id === mount.fields.target && component.page === owner.page);
      const target = targets.length === 1 ? targets[0] : undefined;
      const repeat = target && uiRepeatRow(peers, target);
      if (!target || !uiScrollbarTargetSupports(target, mount.fields.orientation !== 'horizontal') || repeat && repeat !== target) return '请选择同页支持该方向的滚动目标。';
    }
  }
  if (role) {
    const problem = uiSystemPresenterMountProblem(owner, peers, false);
    if (problem) return problem;
  }
  for (const [id, field] of Object.entries(description.fields)) {
    const value = mount.fields[id] ?? field.defaultValue;
    if (value === undefined) continue;
    if (role && id === 'role' && builtinUiPages[role].authoringRetired) continue;
    if (field.type === 'asset' && value === '') continue;
    const typeProblem = componentFieldValueProblem(field, value);
    if (typeProblem) return `字段“${field.name}”：${typeProblem}`;
    if (typeof value === 'string' && field.maxLength !== undefined && value.length > field.maxLength) return `字段“${field.name}”最多填写 ${field.maxLength} 个字符。`;
    const referenceProblem = mount.type === uiScrollbarType && id === 'target' ? undefined : componentReferenceValueProblem(project, peers, field, value, owner);
    if (referenceProblem) return `字段“${field.name}”：${referenceProblem}`;
  }
}

export const uiCornerBadgeStyle = { background: '#d94d5c', color: '#ffffff', labelRatio: .34, minimumFontSize: 8, paddingX: 4, paddingY: 2, gap: 3 } as const;

export function uiCornerBadgeForHost(project: Project, owner: UiComponent, target: 'editor' | 'player') {
  const attachment = owner.scriptBehaviors?.find(behavior => behavior.builtin && uiBuiltinDescription(behavior.builtin.type)?.[target].route === 'cornerBadge');
  const mount = attachment?.builtin;
  if (!attachment || !mount || attachment.enabled === false || uiBuiltinFieldProblem(project, owner, mount)) return;
  const fields = { ...uiBuiltinDefaultFields(uiBuiltinCornerBadge), ...mount.fields };
  const asset = project.assets.find(asset => asset.id === fields.asset && asset.kind === 'image');
  const label = typeof fields.label === 'string' ? fields.label.replace(/\s+/g, ' ').trim() : '';
  if (!asset && !label) return;
  const position = String(fields.position);
  return { mountId: attachment.id, asset, label, ratio: Number(fields.scale), top: position.startsWith('top'), right: position.endsWith('Right') };
}

export { uiBuiltinReferenceFields } from './ui-builtin-references';

export function uiBuiltinPrefabPublicFields(component: UiComponent) {
  return (component.scriptBehaviors ?? []).flatMap(behavior => {
    const builtin = behavior.builtin, description = builtin && uiBuiltinDescription(builtin.type);
    if (!builtin || !description || builtin.version !== description.version || !uiBuiltinAcceptsHost(description, component)) return [];
    return Object.entries(description.fields).flatMap(([fieldId, field]) => {
      const path = `scriptBehaviors.${description.type}.fields.${fieldId.replaceAll('_', 'U')}`;
      return uiBuiltinPrefabPublicField(component, path) ? [{ fieldId, path, name: `${description.name} · ${field.name}`, field, value: builtin.fields[fieldId] ?? field.defaultValue }] : [];
    });
  });
}

export function uiBuiltinPrefabPublicField(component: UiComponent | undefined, path: string) {
  const match = /^scriptBehaviors\.([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*)\.fields\.([a-z][a-z0-9U]*)$/.exec(path);
  if (!component || !match) return;
  const [, type, encodedField] = match, fieldId = encodedField.replaceAll('U', '_');
  const description = uiBuiltinDescription(type);
  if (!description || !uiBuiltinAcceptsHost(description, component) || !Object.hasOwn(description.fields, fieldId)) return;
  const field = description.fields[fieldId];
  if (!field.prefabPublic || !field.writable || field.type === 'list' || field.type === 'uiTransform') return;
  const matches = component.scriptBehaviors?.filter(item => item.builtin?.type === type) ?? [];
  const behavior = matches[0], builtin = behavior?.builtin;
  if (matches.length !== 1 || !builtin || builtin.version !== description.version) return;
  return { behavior, builtin, description, fieldId, field, value: builtin.fields[fieldId] ?? field.defaultValue };
}
