import { effectiveUiTheme, inheritanceReaches, uiComponentLimit, type Project, type UiComponent } from './model';
import { sameProjectValue } from './project-history';
import { cloneData } from './project-mutation';
import { stageController } from './stage-viewport';
import { templatePage } from './ui-component-templates';
import { componentName, uiStageDisplayName } from './ui-names';
import { addUiObjectPageMedia, addUiObjectStageDisplay, insertUiObject } from './ui-objects';
import { pageSoundSetting, uiPageMediaNames } from './ui-page-media';
import { localUiPageAppearance, setUiPageAppearance, uiPageAppearance } from './ui-page-settings';
import { uiPage } from './ui-pages';

export const uiPageFeatureNames = { ...uiPageMediaNames, stageDisplay: uiStageDisplayName };
export type UiPageFeature = keyof typeof uiPageFeatureNames;

export function uiPageFeatureComponents(components: readonly UiComponent[], feature: UiPageFeature): UiComponent[] {
  return components.filter(component => component[feature]);
}

function pageFeatureProblem(project: Project, pageId: string, feature: UiPageFeature) {
  const page = templatePage(project, pageId);
  if (!page) return '页面或界面方案已不存在，请重新选择。';
  if ((feature === 'dialogueIndicator' || feature === 'stageDisplay') && page.page !== 'say') return `${uiPageFeatureNames[feature]}只能添加到对话页面。`;
  if (page.local.length + 2 > uiComponentLimit) return '添加此功能需要两个位置，当前页面或方案的控件数量已达到上限。';
  if (page.components.some(component => component[feature])) return `本页已有${uiPageFeatureNames[feature]}。`;
}

export function uiPageFeatureAddProblem(project: Project, pageId: string, feature: UiPageFeature) {
  return pageFeatureProblem(project, pageId, feature);
}

const mediaKind = { pageAudio: 'audio', pageSound: 'sound', dialogueIndicator: 'indicator' } as const;

export function addUiPageFeature(project: Project, pageId: string, feature: UiPageFeature): UiComponent {
  const problem = pageFeatureProblem(project, pageId, feature);
  if (problem) throw new Error(problem);
  const page = templatePage(project, pageId)!;
  const start = page.local.length, schemaVersion = project.schemaVersion;
  try {
    const root = insertUiObject(project, pageId, undefined, {
      name: uiPageFeatureNames[feature], x: 0, y: 0,
      width: feature === 'stageDisplay' ? 1 : 0, height: feature === 'stageDisplay' ? 1 : 0,
      ...(feature === 'stageDisplay' ? { layer: Math.min(0, ...page.components.map((component, index) => component.layer ?? index)) - 1 } : {}),
    });
    if (feature === 'stageDisplay') return addUiObjectStageDisplay(project, pageId, root.id);
    const member = addUiObjectPageMedia(project, pageId, root.id, mediaKind[feature]);
    if (member.pageAudio && pageId === 'ui:main') {
      const theme = effectiveUiTheme(project.ui);
      member.pageAudio = { ...member.pageAudio, assetId: theme.menuMusicId || undefined, fadeIn: theme.menuMusicFade ?? .3, fadeOut: 0, onClose: 'keep' };
    }
    return member;
  } catch (error) {
    page.local.splice(start);
    project.schemaVersion = schemaVersion;
    throw error;
  }
}

const backdropFields = ['backgroundId', 'background', 'backgroundOpacity'] as const;
const appearanceFields = ['fontSize', 'fontAssetId', 'textColor', 'accent', 'hoverSoundId', 'clickSoundId'] as const;
export const legacyPageSoundFields = ['hoverSoundId', 'clickSoundId'] as const;
export type UiLegacyPageSetting = 'background' | 'appearance' | 'stageViewport' | 'showGraph' | 'native' | 'quickMenu' | 'motion';

function pageSettingsOwner(project: Project) {
  return project.ui.activeInstanceId ? project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId) : project.ui;
}

export function uiLegacyPageSettings(project: Project, pageId: string) {
  const page = uiPage(project, pageId);
  if (!page) return;
  const custom = !page.template ? project.ui.customPages.find(item => item.id === pageId) : undefined;
  const settings = effectiveUiTheme(project.ui).pages?.[page.kind];
  const localSettings = pageSettingsOwner(project)?.pages?.[page.kind];
  const background = custom ? { background: custom.background, backgroundId: custom.backgroundId, backgroundOpacity: undefined } : settings;
  const localBackground = custom ? background : localSettings;
  const appearance = uiPageAppearance(project, pageId), localAppearance = localUiPageAppearance(project, pageId);
  const stage = pageId === 'ui:say' ? stageController(project) : undefined;
  const motion = custom ? custom.dialogMotion : settings?.dialogMotion;
  const showGraph = custom?.onShowBlueprintId;
  const native = page.template && settings?.layout !== 'custom';
  const quickMenuImplicit = pageId === 'ui:say' && native && settings?.showQuickMenu === undefined;
  const quickMenu = pageId === 'ui:say' && (settings?.showQuickMenu === true || quickMenuImplicit);
  const items: UiLegacyPageSetting[] = [];
  if (backdropFields.some(field => background?.[field] !== undefined)) items.push('background');
  if (appearanceFields.some(field => appearance[field] !== undefined)) items.push('appearance');
  if (pageId === 'ui:say' && (settings?.stageViewport || stage)) items.push('stageViewport');
  if (showGraph) items.push('showGraph');
  if (native) items.push('native');
  if (quickMenu) items.push('quickMenu');
  if (motion) items.push('motion');
  const local = new Set<UiLegacyPageSetting>();
  if (backdropFields.some(field => localBackground?.[field] !== undefined)) local.add('background');
  if (appearanceFields.some(field => localAppearance[field] !== undefined)) local.add('appearance');
  if (localSettings?.stageViewport !== undefined && pageId === 'ui:say') local.add('stageViewport');
  if (showGraph) local.add('showGraph');
  if (custom?.dialogMotion || page.template && localSettings?.dialogMotion) local.add('motion');
  return { items, local, background, appearance, stage, showGraph, motion, quickMenuImplicit, nativeInherited: localSettings?.layout !== 'native', quickMenuInherited: localSettings?.showQuickMenu !== true };
}

export function clearUiLegacyPageSetting(project: Project, pageId: string, setting: UiLegacyPageSetting) {
  const page = uiPage(project, pageId), info = uiLegacyPageSettings(project, pageId);
  if (!page || !info?.items.includes(setting)) return;
  if (setting === 'appearance') {
    if (!info.local.has(setting)) return;
    for (const field of appearanceFields) setUiPageAppearance(project, pageId, field, undefined);
    return;
  }
  if (!page.template) {
    const custom = project.ui.customPages.find(item => item.id === pageId)!;
    if (setting === 'background') { delete custom.background; delete custom.backgroundId; }
    if (setting === 'showGraph') delete custom.onShowBlueprintId;
    if (setting === 'motion') delete custom.dialogMotion;
    return;
  }
  const owner = pageSettingsOwner(project);
  if (!owner) throw new Error('界面方案已不存在，请重新选择。');
  if (setting === 'native' || setting === 'quickMenu') {
    const settings = (((owner.pages ??= {})[page.kind]) ??= {});
    if (setting === 'native') {
      settings.layout = 'custom';
      if (info.quickMenuImplicit) settings.showQuickMenu = true;
    }
    else settings.showQuickMenu = false;
    return;
  }
  const settings = owner.pages?.[page.kind];
  if (!settings) return;
  if (setting === 'background') for (const field of backdropFields) delete settings[field];
  if (setting === 'stageViewport') delete settings.stageViewport;
  if (setting === 'motion') delete settings.dialogMotion;
  if (!Object.keys(settings).length) delete owner.pages![page.kind];
  if (!Object.keys(owner.pages!).length) delete owner.pages;
}

export function canMoveLegacyUiPageSound(project: Project, pageId: string) {
  const local = localUiPageAppearance(project, pageId);
  return legacyPageSoundFields.some(field => local[field] !== undefined) && !pageFeatureProblem(project, pageId, 'pageSound');
}

export function moveLegacyUiPageSound(project: Project, pageId: string): string {
  if (!canMoveLegacyUiPageSound(project, pageId)) throw new Error('没有可转入的本页音效，或本页已有页面交互音效组件。');
  const candidate = cloneData(project), original = localUiPageAppearance(project, pageId);
  const member = addUiPageFeature(candidate, pageId, 'pageSound');
  for (const field of legacyPageSoundFields) {
    if (original[field] === undefined) continue;
    member.pageSound![field] = original[field] || null;
    setUiPageAppearance(candidate, pageId, field, undefined);
  }
  const active = project.ui.activeInstanceId, schemes = project.ui.instances ?? [];
  const affected = schemes.filter(scheme => scheme.id !== active && (!pageId.startsWith('ui:') || !active || inheritanceReaches(schemes, scheme.id, active, item => item.baseUiId)));
  for (const scheme of [{ id: active, name: '当前方案' }, ...affected]) {
    const scoped = (source: Project) => ({ ...source, ui: { ...source.ui, activeInstanceId: scheme.id } });
    if (!sameProjectValue(pageSoundSetting(scoped(project), pageId), pageSoundSetting(scoped(candidate), pageId))) {
      throw new Error(`未转入：会改变“${scheme.name}”中的页面音效。请保留原配置，在对应方案中分别设置。`);
    }
  }
  project.ui = candidate.ui;
  project.schemaVersion = candidate.schemaVersion;
  return member.id;
}

export function uiPageFeatureComponentLabel(components: readonly UiComponent[], component: UiComponent, feature: UiPageFeature, multiple: boolean) {
  if (!multiple) return uiPageFeatureNames[feature];
  const object = components.find(item => item.id === component.objectId);
  return `${uiPageFeatureNames[feature]} · ${componentName(object ?? component)}`;
}
