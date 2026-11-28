import type { Project } from '../core/model';
import { extensionThemeNames, matchesThemeAsset, type ExtensionThemeSlot, type ExtensionThemeValue } from '../core/extension-theme';

export function themeValueSummary(project: Project, slot: ExtensionThemeSlot, setting: ExtensionThemeValue): string {
  if (slot === 'dialogueHeight') return setting.value === undefined ? '未设置高度' : `画面高度的 ${Number((setting.value * 100).toFixed(2))}%`;
  if (slot === 'dialogueOpacity') return setting.value === undefined ? '未设置不透明度' : `不透明度 ${Number((setting.value * 100).toFixed(2))}%`;
  const asset = project.assets.find(item => item.id === setting.assetId);
  const assetText = !setting.assetId ? '未设置素材' : !asset ? `找不到素材：${setting.assetId}` : !matchesThemeAsset(slot, asset) ? `${asset.name}（素材类型不符）` : asset.name;
  if (!setting.assetId && setting.value === undefined) return assetText;
  const number = setting.value, fallback = number === undefined;
  if (slot === 'menuMusic') return `${assetText} · 淡入 ${number ?? 0.3} 秒${fallback ? '（默认）' : ''}`;
  const width = number ?? asset?.width ?? 32;
  return `${assetText} · 宽度 ${width} 像素${fallback ? asset?.width !== undefined ? '（图片原宽）' : '（默认）' : ''}`;
}

export function ExtensionThemeDetails({ project, slot, setting, label }: { project: Project; slot: ExtensionThemeSlot; setting: ExtensionThemeValue; label?: string }) {
  return <p className="extension-carried" data-extension-theme-preview={slot}><strong>{label ?? extensionThemeNames[slot]}</strong>：{themeValueSummary(project, slot, setting)}</p>;
}

export function themeScope(slots: readonly ExtensionThemeSlot[]): string {
  const media = slots.some(slot => slot === 'menuMusic' || slot === 'continueIndicator');
  const dialogue = slots.some(slot => slot === 'dialogueHeight' || slot === 'dialogueOpacity');
  return ['主题项只更改作品的基础主题。',
    media ? '方案单独指定的音乐或图片仍优先；淡入时间和图标宽度由基础主题统一设置。' : '',
    dialogue ? '对白框高度和不透明度用于系统对白框；方案设置的对应值仍优先。自制控件的大小和外观由控件自己设置，玩家的不透明度设置仍然有效。' : '',
  ].join('');
}
