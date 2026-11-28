import { effectiveUiComponents, effectiveUiTheme, type Asset, type Project, type UiComponent } from './model';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiAncestors } from './ui-hierarchy';
import { uiPageMediaAttachmentProblem, type UiPageAudio } from './ui-page-media-schema';
import { resolveUiComponentStates, type UiComponentState } from './ui-component-state';
import { uiPropertyControlInitial, uiPropertyControlSourceProblem } from './ui-property-control';

export const uiPageAudioName = '页面音乐';
export const uiDialogueIndicatorName = '对白继续提示';
export const uiPageSoundName = '页面交互音效';
export const uiTitleBackgroundSlot = 'main:background';
export const uiPageMediaNames = { pageAudio: uiPageAudioName, dialogueIndicator: uiDialogueIndicatorName, pageSound: uiPageSoundName } as const;
export const uiPageMediaFields = { audio: 'pageAudio', indicator: 'dialogueIndicator', sound: 'pageSound' } as const;
export type UiPageMediaKind = keyof typeof uiPageMediaFields;
export const isUiPageMedia = (component?: Partial<UiComponent>) => !!(component?.pageAudio || component?.dialogueIndicator || component?.pageSound);

export function uiPageMediaComponents(project: Project, pageId: string): UiComponent[] {
  return pageId.startsWith('ui:') ? effectiveUiComponents(project.ui).filter(component => 'ui:' + component.page === pageId)
    : project.ui.customPages.find(page => page.id === pageId)?.components ?? [];
}

export function pageAudioSetting(project: Project, pageId: string, components = uiPageMediaComponents(project, pageId)): { setting: UiPageAudio; componentId?: string } | undefined {
  const authored = components.find(component => component.pageAudio);
  if (authored) return { setting: authored.pageAudio!, componentId: authored.id };
  if (pageId !== 'ui:main') return;
  const theme = effectiveUiTheme(project.ui);
  return { setting: { version: 1, assetId: theme.menuMusicId, loop: true, volume: 1, fadeIn: theme.menuMusicFade ?? .3, fadeOut: 0, onClose: 'keep' } };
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

export function pageSoundDefinition(project: Project, pageId: string, components: readonly UiComponent[] = uiPageMediaComponents(project, pageId)) {
  const owner = components.find(component => component.pageSound);
  const theme = effectiveUiTheme(project.ui);
  const appearance = pageId.startsWith('ui:') ? theme.pages?.[pageId.slice(3) as UiComponent['page']]?.appearance
    : project.ui.customPages.find(page => page.id === pageId)?.appearance;
  const fallback = (field: 'hoverSoundId' | 'clickSoundId') => appearance?.[field] === '' ? undefined : appearance?.[field] ?? theme[field];
  const resolve = (field: 'hoverSoundId' | 'clickSoundId') => {
    const value = owner?.pageSound?.[field];
    return value === undefined ? fallback(field) : value ?? undefined;
  };
  return { componentId: owner?.id, enabled: { hoverSoundId: resolve('hoverSoundId'), clickSoundId: resolve('clickSoundId') },
    fallback: { hoverSoundId: fallback('hoverSoundId'), clickSoundId: fallback('clickSoundId') } };
}

export function pageSoundSetting(project: Project, pageId: string, components: readonly UiComponent[] = uiPageMediaComponents(project, pageId), states?: ReadonlyMap<string, UiComponentState>) {
  const sound = pageSoundDefinition(project, pageId, components);
  return !sound.componentId || (states ?? mediaDesignStates(project, components)).get(sound.componentId)?.active ? sound.enabled : sound.fallback;
}

function resolveIndicator(project: Project, components: UiComponent[], targetId?: string, states?: ReadonlyMap<string, UiComponentState>) {
  const authored = components.find(component => component.dialogueIndicator);
  if (authored) {
    const setting = authored.dialogueIndicator!;
    if (targetId && targetId !== setting.targetId || states && (!states.get(authored.id)?.paintable || !setting.targetId || !states.get(setting.targetId)?.paintable)) return {};
    const target = setting.targetId && resolveUiControllerPage(project, components, 'ui:say', states ? { active: component => states.get(component.id)?.active } : { deferActive: true }).components.find(component => component.id === setting.targetId);
    if (!target || target.kind !== 'text' || target.binding !== 'dialogue') return {};
    return setting;
  }
  const theme = effectiveUiTheme(project.ui);
  return { assetId: theme.continueIndicatorId, width: theme.continueIndicatorWidth };
}

export function dialogueIndicatorDefinition(project: Project, targetId?: string) {
  return resolveIndicator(project, uiPageMediaComponents(project, 'ui:say'), targetId);
}

export function dialogueIndicatorSetting(project: Project, targetId?: string, states?: ReadonlyMap<string, UiComponentState>) {
  const components = uiPageMediaComponents(project, 'ui:say');
  return resolveIndicator(project, components, targetId, components.some(component => component.dialogueIndicator) ? states ?? mediaDesignStates(project, components) : undefined);
}

export function dialogueIndicatorForTarget(project: Project, targetId?: string, states?: ReadonlyMap<string, UiComponentState>) {
  const components = uiPageMediaComponents(project, 'ui:say');
  if (!components.some(component => component.dialogueIndicator)) return resolveIndicator(project, components, targetId);
  return targetId ? resolveIndicator(project, components, targetId, states ?? mediaDesignStates(project, components)) : {};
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
  const check = (components: readonly UiComponent[], owner: Pick<Location, 'instanceId' | 'customPageId'>) => {
    for (const component of components.filter(isUiPageMedia)) {
      const asset = (id: string | null | undefined, kind: Asset['kind']) => {
        if (!id) return;
        const found = assets.get(id);
        if (found?.kind !== kind) problems.push({ ui: { page: component.page, componentId: component.id, ...owner }, message: `素材不存在或格式不匹配：${found?.name ?? id}` });
      };
      asset(component.pageAudio?.assetId, 'audio');
      asset(component.dialogueIndicator?.assetId, 'image');
      asset(component.pageSound?.hoverSoundId, 'audio');
      asset(component.pageSound?.clickSoundId, 'audio');
    }
  };
  check(project.ui.components, {});
  for (const instance of project.ui.instances ?? []) check(instance.components, { instanceId: instance.id });
  for (const page of project.ui.customPages) check(page.components, { customPageId: page.id });
  return problems;
}
