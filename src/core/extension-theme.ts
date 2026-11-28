import type { Asset, UiTheme } from './model';
import { object, use } from './reference-shapes';

export const extensionThemeSlots = ['menuMusic', 'continueIndicator', 'dialogueHeight', 'dialogueOpacity'] as const;
export type ExtensionThemeSlot = typeof extensionThemeSlots[number];
export const extensionThemeNames = { menuMusic: '标题音乐', continueIndicator: '对白继续图标', dialogueHeight: '对白框高度', dialogueOpacity: '对白框不透明度' } as const;
export const extensionThemeAssetKinds = { menuMusic: 'audio', continueIndicator: 'image', dialogueHeight: undefined, dialogueOpacity: undefined } as const;
export const extensionThemeIds = { menuMusic: 'theme_menu_music', continueIndicator: 'theme_continue_indicator', dialogueHeight: 'theme_dialogue_height', dialogueOpacity: 'theme_dialogue_opacity' } as const;
export type ExtensionThemeValue = { assetId?: string; value?: number };
export const themeSettingShape = object({ assetId: use('asset') });

export function isMediaThemeSlot(slot: ExtensionThemeSlot): slot is 'menuMusic' | 'continueIndicator' {
  return slot === 'menuMusic' || slot === 'continueIndicator';
}

const fields = {
  menuMusic: ['menuMusicId', 'menuMusicFade'],
  continueIndicator: ['continueIndicatorId', 'continueIndicatorWidth'],
} as const;

const fileTypes = { audio: /\.(ogg|opus|wav|mp3|flac)$/i, image: /\.(png|jpe?g|webp|avif)$/i };

export function matchesThemeAsset(slot: ExtensionThemeSlot, asset: Pick<Asset, 'kind' | 'path' | 'spine'>) {
  const kind = extensionThemeAssetKinds[slot];
  return !!kind && asset.kind === kind && !asset.spine && fileTypes[kind].test(asset.path);
}

export function validThemeNumber(slot: ExtensionThemeSlot, value: number | undefined) {
  if (slot === 'dialogueHeight' || slot === 'dialogueOpacity') return value !== undefined && Number.isFinite(value) && value <= 1 && (slot === 'dialogueHeight' ? value > 0 : value >= 0);
  return value === undefined || Number.isFinite(value) && (slot === 'menuMusic' ? value >= 0 : value > 0);
}

export function readThemeSetting(ui: UiTheme, slot: ExtensionThemeSlot): ExtensionThemeValue {
  if (slot === 'dialogueHeight' || slot === 'dialogueOpacity') return { value: ui[slot] };
  const [assetKey, valueKey] = fields[slot], assetId = ui[assetKey], value = ui[valueKey];
  return { ...(assetId === undefined ? {} : { assetId }), ...(value === undefined ? {} : { value }) };
}

export function writeThemeSetting(ui: UiTheme, slot: ExtensionThemeSlot, setting: ExtensionThemeValue): void {
  if (slot === 'dialogueHeight' || slot === 'dialogueOpacity') {
    if (setting.assetId !== undefined || !validThemeNumber(slot, setting.value)) throw new Error(`${extensionThemeNames[slot]}的数值无效。`);
    ui[slot] = setting.value!;
    return;
  }
  const [assetKey, valueKey] = fields[slot];
  if (setting.assetId === undefined) delete ui[assetKey]; else ui[assetKey] = setting.assetId;
  if (setting.value === undefined) delete ui[valueKey]; else ui[valueKey] = setting.value;
}
