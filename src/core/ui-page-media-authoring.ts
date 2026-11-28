import { effectiveUiComponents, effectiveUiTheme, inheritanceReaches, type Project } from './model';
import { sameProjectValue } from './project-history';
import { cloneData } from './project-mutation';
import { resolveUiControllerPage } from './ui-controller-routes';
import { addUiObjectComponent, addUiObjectPageMedia, insertUiObject } from './ui-objects';
import { pageAudioSetting, pageSoundSetting, uiPageMediaComponents, uiPageSoundName, uiTitleBackgroundSlot } from './ui-page-media';

function dialogueTargets(project: Project, components = uiPageMediaComponents(project, 'ui:say')) {
  return resolveUiControllerPage(project, components, 'ui:say').components
    .filter(component => component.kind === 'text' && component.binding === 'dialogue');
}

function effectiveMediaForScheme(project: Project, type: 'audio' | 'indicator', instanceId: string) {
  const scoped = { ...project, ui: { ...project.ui, activeInstanceId: instanceId } };
  if (type === 'audio') {
    const setting = pageAudioSetting(scoped, 'ui:main')?.setting;
    return setting?.assetId ? { assetId: setting.assetId, fadeIn: setting.fadeIn } : undefined;
  }
  const components = uiPageMediaComponents(scoped, 'ui:say');
  const authored = components.find(component => component.dialogueIndicator)?.dialogueIndicator;
  const targets = dialogueTargets(scoped, components);
  if (authored) {
    if (authored.targetId && !targets.some(target => target.id === authored.targetId && target.objectId)) return { invalidTarget: authored.targetId };
    return authored.assetId && authored.targetId ? { assetId: authored.assetId, width: authored.width, targets: [authored.targetId] } : undefined;
  }
  const { continueIndicatorId: assetId, continueIndicatorWidth: width } = effectiveUiTheme(scoped.ui);
  return assetId ? { assetId, width, targets: targets.map(component => component.id) } : undefined;
}

function adoptLegacySound(project: Project, pageId: string): string {
  const candidate = cloneData(project);
  const { hoverSoundId, clickSoundId } = pageSoundSetting(candidate, pageId);
  if (uiPageMediaComponents(candidate, pageId).some(component => component.pageSound)) throw new Error('此页面已有页面交互音效组件，请在页面对象中编辑。');
  const owner = insertUiObject(candidate, pageId, undefined, { name: uiPageSoundName, width: 0, height: 0 });
  const member = addUiObjectPageMedia(candidate, pageId, owner.id, 'sound');
  member.pageSound = { version: 1, hoverSoundId: hoverSoundId ?? null, clickSoundId: clickSoundId ?? null };
  const active = project.ui.activeInstanceId, schemes = project.ui.instances ?? [];
  for (const scheme of schemes) {
    if (scheme.id === active || pageId.startsWith('ui:') && active && !inheritanceReaches(schemes, scheme.id, active, item => item.baseUiId)) continue;
    const scoped = (source: Project) => ({ ...source, ui: { ...source.ui, activeInstanceId: scheme.id } });
    if (!sameProjectValue(pageSoundSetting(scoped(project), pageId), pageSoundSetting(scoped(candidate), pageId))) throw new Error(`未转入：此操作会改变派生方案“${scheme.name}”的页面交互音效。请在该方案内单独设置。`);
  }
  Object.assign(project, candidate);
  return member.id;
}

function adoptLegacyTitleBackground(project: Project): string {
  const candidate = cloneData(project), pageId = 'ui:main', theme = effectiveUiTheme(candidate.ui);
  const assetId = theme.menuBackgroundId;
  if (!assetId) throw new Error('此方案没有可转入的旧标题背景。');
  if (!candidate.assets.some(asset => asset.id === assetId && asset.kind === 'image')) throw new Error('标题背景素材已丢失或不是图片，请先修复素材。');
  const components = uiPageMediaComponents(candidate, pageId);
  if (components.some(component => component.kind === 'image' && component.nativeSlot === uiTitleBackgroundSlot)) throw new Error('此方案已有从旧配置转入的标题背景，请直接编辑标题页对象。');
  const layers = effectiveUiComponents(candidate.ui).flatMap((component, index) => component.page === 'main' ? [component.layer ?? index] : []);
  const layer = (layers.length ? Math.min(...layers) : 0) - 1;
  const owner = insertUiObject(candidate, pageId, undefined, { name: '标题背景', x: 0, y: 0, width: 1, height: 1, layer });
  const member = addUiObjectComponent(candidate, pageId, owner.id, 'image', { assetId, nativeSlot: uiTitleBackgroundSlot, style: { imageFit: 'cover' } });
  const active = project.ui.activeInstanceId, schemes = project.ui.instances ?? [];
  if (active) {
    const scheme = candidate.ui.instances?.find(item => item.id === active);
    if (!scheme) throw new Error('当前界面方案已不存在，请重新选择。');
    scheme.parameters = { ...scheme.parameters, menuBackgroundId: '' };
  } else delete candidate.ui.menuBackgroundId;
  for (const scheme of schemes) {
    if (scheme.id === active || active && !inheritanceReaches(schemes, scheme.id, active, item => item.baseUiId)) continue;
    const scoped = (source: Project) => ({ ...source, ui: { ...source.ui, activeInstanceId: scheme.id } });
    const before = effectiveUiTheme(scoped(project).ui), after = effectiveUiTheme(scoped(candidate).ui);
    const installed = uiPageMediaComponents(scoped(candidate), pageId).some(component => component.id === member.id);
    const previousImage = before.pages?.main?.layout === 'custom' ? undefined : before.menuBackgroundId || undefined;
    const nextImage = installed ? assetId : after.pages?.main?.layout === 'custom' ? undefined : after.menuBackgroundId || undefined;
    if (previousImage !== nextImage) throw new Error(`未转入：此操作会改变派生方案“${scheme.name}”的标题背景。请在该方案内单独设置。`);
  }
  Object.assign(project, candidate);
  return member.id;
}

export function adoptLegacyUiPageMedia(project: Project, type: 'audio' | 'indicator' | 'sound' | 'background', targetPageId?: string): string {
  if (type === 'sound') return adoptLegacySound(project, targetPageId ?? 'ui:main');
  if (type === 'background') return adoptLegacyTitleBackground(project);
  const pageId = type === 'audio' ? 'ui:main' : 'ui:say';
  const candidate = cloneData(project), theme = effectiveUiTheme(candidate.ui);
  const components = uiPageMediaComponents(candidate, pageId);
  if (components.some(component => type === 'audio' ? component.pageAudio : component.dialogueIndicator)) throw new Error('此页面已有对应组件，请在页面对象中编辑。');
  const target = type === 'indicator' ? dialogueTargets(candidate, components).find(component => component.objectId) : undefined;
  if (type === 'indicator' && !target) throw new Error('请先在对话页添加文字组件，并让对白逻辑指定它为台词目标，再转入继续提示。');
  const owner = insertUiObject(candidate, pageId, undefined, { name: type === 'audio' ? '标题音乐' : '对白提示' });
  const member = addUiObjectPageMedia(candidate, pageId, owner.id, type);
  if (type === 'audio') member.pageAudio = { version: 1, assetId: theme.menuMusicId || undefined, volume: 1, loop: true, fadeIn: theme.menuMusicFade ?? .3, fadeOut: .3, onClose: 'stop' };
  else member.dialogueIndicator = { version: 1, assetId: theme.continueIndicatorId || undefined, width: theme.continueIndicatorWidth, targetId: target!.id };
  const active = project.ui.activeInstanceId, schemes = project.ui.instances ?? [];
  const affected = schemes.find(scheme => scheme.id !== active
    && (!active || inheritanceReaches(schemes, scheme.id, active, item => item.baseUiId))
    && !sameProjectValue(effectiveMediaForScheme(project, type, scheme.id), effectiveMediaForScheme(candidate, type, scheme.id)));
  if (affected) throw new Error(`未转入：此操作会改变派生方案“${affected.name}”的${type === 'audio' ? '标题音乐' : '对白继续提示'}。旧配置仍保留，可在派生方案内单独设置。`);
  Object.assign(project, candidate);
  return member.id;
}
