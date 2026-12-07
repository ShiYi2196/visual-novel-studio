import { effectiveUiComponents, effectiveUiTheme, variableAssetKind, type Asset, type Project, type UiComponent, type Variable, type VariableValue } from './model';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiAncestors } from './ui-hierarchy';
import { uiPageMediaAttachmentProblem, type UiDialogueIndicator } from './ui-page-media-schema';
import { resolveUiComponentStates, type UiComponentState } from './ui-component-state';
import { uiPropertyControlInitial, uiPropertyControlSourceProblem } from './ui-property-control';
import { isUiPageMedia, uiDialogueIndicatorName, uiPageMediaFields } from './ui-page-media-kind';

export { isUiPageMedia, uiDialogueIndicatorName, uiPageMediaFields, type UiPageMediaKind } from './ui-page-media-kind';

export const uiTitleBackgroundSlot = 'main:background';
export const uiPageMediaNames = { dialogueIndicator: uiDialogueIndicatorName } as const;

export function uiPageMediaComponents(project: Project, pageId: string): UiComponent[] {
  return pageId.startsWith('ui:') ? effectiveUiComponents(project.ui).filter(component => 'ui:' + component.page === pageId)
    : project.ui.customPages.find(page => page.id === pageId)?.components ?? [];
}

function mediaDesignStates(project: Project, components: readonly UiComponent[]) {
  const value = (component: UiComponent, property: 'active' | 'visible') => {
    const control = component.propertyControls?.[property];
    if (!control || uiPropertyControlSourceProblem(project, component, property, control)) return;
    const initial = uiPropertyControlInitial(project, control);
    return typeof initial === 'boolean' ? initial : undefined;
  };
  return resolveUiComponentStates(components, { active: component => value(component, 'active'), visible: component => value(component, 'visible') });
}

export function pageSoundSetting(project: Project, pageId: string) {
  const theme = effectiveUiTheme(project.ui);
  const appearance = pageId.startsWith('ui:') ? theme.pages?.[pageId.slice(3) as UiComponent['page']]?.appearance
    : project.ui.customPages.find(page => page.id === pageId)?.appearance;
  const fallback = (field: 'hoverSoundId' | 'clickSoundId') => appearance?.[field] === '' ? undefined : appearance?.[field] ?? theme[field];
  return { hoverSoundId: fallback('hoverSoundId'), clickSoundId: fallback('clickSoundId') };
}

type IndicatorSource = Pick<UiDialogueIndicator, 'assetId' | 'parameterId'>;
type IndicatorSetting = IndicatorSource & Pick<UiDialogueIndicator, 'targetId' | 'width'> & Partial<Pick<UiDialogueIndicator, 'version'>>;

export function acceptsDialogueIndicatorParameter(parameter: Variable): boolean {
  return !parameter.source && variableAssetKind(parameter) === 'image';
}

function dialogueIndicatorParameterProblem(parameterId: string, parameter?: Variable): string | undefined {
  if (!parameter) return `对白继续提示的图片参数已不存在（${parameterId}），请重新选择。`;
  if (!acceptsDialogueIndicatorParameter(parameter)) return `对白继续提示的来源“${parameter.name}”必须是图片参数，请重新选择。`;
}

export function dialogueIndicatorAsset(project: Project, setting: IndicatorSource, values?: Readonly<Record<string, VariableValue>>): Asset | undefined {
  let assetId: VariableValue | undefined = setting.assetId;
  if (setting.parameterId) {
    const parameter = project.variables.find(candidate => candidate.id === setting.parameterId);
    if (!parameter || !acceptsDialogueIndicatorParameter(parameter)) return;
    assetId = values && Object.hasOwn(values, parameter.id) ? values[parameter.id] : parameter.initial;
  }
  return typeof assetId === 'string' && assetId ? project.assets.find(asset => asset.id === assetId && asset.kind === 'image') : undefined;
}

export function dialogueIndicatorSourceSize(asset: Asset) {
  return { width: asset.width && asset.width > 0 ? asset.width : 32, height: asset.height && asset.height > 0 ? asset.height : 32 };
}

function resolveIndicator(project: Project, components: UiComponent[], targetId?: string, states?: ReadonlyMap<string, UiComponentState>, pageId = 'ui:say'): IndicatorSetting {
  const authored = components.find(component => component.dialogueIndicator);
  if (authored) {
    const setting = authored.dialogueIndicator!;
    if (targetId && targetId !== setting.targetId || states && (!states.get(authored.id)?.paintable || !setting.targetId || !states.get(setting.targetId)?.paintable)) return {};
    const target = setting.targetId && resolveUiControllerPage(project, components, pageId, states ? { active: component => states.get(component.id)?.active } : { deferActive: true }).components.find(component => component.id === setting.targetId);
    if (!target || target.kind !== 'text' || target.binding !== 'dialogue') return {};
    return setting;
  }
  const theme = effectiveUiTheme(project.ui);
  return { assetId: theme.continueIndicatorId, width: theme.continueIndicatorWidth };
}

export function dialogueIndicatorDefinition(project: Project, targetId?: string, pageId = 'ui:say') {
  return resolveIndicator(project, uiPageMediaComponents(project, pageId), targetId, undefined, pageId);
}

function currentIndicator(project: Project, setting: IndicatorSetting, values?: Readonly<Record<string, VariableValue>>) {
  return setting.parameterId ? { ...setting, assetId: dialogueIndicatorAsset(project, setting, values)?.id } : setting;
}

export function dialogueIndicatorSetting(project: Project, targetId?: string, states?: ReadonlyMap<string, UiComponentState>, pageId = 'ui:say', values?: Readonly<Record<string, VariableValue>>) {
  const components = uiPageMediaComponents(project, pageId);
  return currentIndicator(project, resolveIndicator(project, components, targetId, components.some(component => component.dialogueIndicator) ? states ?? mediaDesignStates(project, components) : undefined, pageId), values);
}

export function dialogueIndicatorForTarget(project: Project, targetId?: string, states?: ReadonlyMap<string, UiComponentState>, pageId = 'ui:say', values?: Readonly<Record<string, VariableValue>>) {
  const components = uiPageMediaComponents(project, pageId);
  if (!components.some(component => component.dialogueIndicator)) return resolveIndicator(project, components, targetId, undefined, pageId);
  return targetId ? currentIndicator(project, resolveIndicator(project, components, targetId, states ?? mediaDesignStates(project, components), pageId), values) : {};
}

export function uiPageMediaProblems(components: readonly UiComponent[]): { componentId: string; message: string }[] {
  const problems: { componentId: string; message: string }[] = [];
  for (const field of Object.values(uiPageMediaFields)) {
    const groups = new Map<string, UiComponent[]>();
    for (const component of components.filter(item => item[field])) groups.set(component.page, [...groups.get(component.page) ?? [], component]);
    for (const group of groups.values()) if (group.length > 1) for (const component of group) problems.push({ componentId: component.id, message: `同一页面只能有一个${uiPageMediaNames[field]}组件，请保留一个明确的来源。` });
  }
  for (const component of components.filter(isUiPageMedia)) {
    const attachmentProblem = uiPageMediaAttachmentProblem(component);
    if (attachmentProblem) problems.push({ componentId: component.id, message: attachmentProblem });
    if (uiAncestors(components, component.id).some(parent => parent.repeat)) problems.push({ componentId: component.id, message: '页面媒体组件不能放在重复记录内。' });
    if (component.dialogueIndicator?.targetId) {
      const target = components.find(item => item.id === component.dialogueIndicator!.targetId && item.page === component.page);
      if (!target?.objectId || target.kind !== 'text') problems.push({ componentId: component.id, message: '对白继续提示的目标必须是同页对象上的文字组件。' });
    }
  }
  return problems;
}

export function uiPageMediaAssetProblems(project: Project) {
  type Location = { page: UiComponent['page']; componentId: string; instanceId?: string; customPageId?: string };
  const problems: { ui: Location; message: string }[] = [];
  const assets = new Map(project.assets.map(asset => [asset.id, asset]));
  const parameters = new Map(project.variables.map(parameter => [parameter.id, parameter]));
  const check = (components: readonly UiComponent[], owner: Pick<Location, 'instanceId' | 'customPageId'>) => {
    for (const component of components.filter(isUiPageMedia)) {
      const ui = { page: component.page, componentId: component.id, ...owner };
      const asset = (id: string | null | undefined, kind: Asset['kind']) => {
        if (!id) return;
        const found = assets.get(id);
        if (found?.kind !== kind) problems.push({ ui, message: `素材不存在或格式不匹配：${found?.name ?? id}` });
      };
      asset(component.dialogueIndicator?.assetId, 'image');
      const indicatorParameterId = component.dialogueIndicator?.parameterId;
      if (indicatorParameterId) {
        const message = dialogueIndicatorParameterProblem(indicatorParameterId, parameters.get(indicatorParameterId));
        if (message) problems.push({ ui, message });
      }
    }
  };
  check(project.ui.components, {});
  for (const instance of project.ui.instances ?? []) check(instance.components, { instanceId: instance.id });
  for (const page of project.ui.customPages) check(page.components, { customPageId: page.id });
  return problems;
}
