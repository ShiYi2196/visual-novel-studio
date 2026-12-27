import { z } from 'zod';
import type { Asset, Diagnostic, Project } from './model';

const iconAppearance = {
  iconBackgroundMode: z.enum(['transparent', 'solid']).default('transparent'),
  iconBackground: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#202731'),
  // The editor displays a percentage; keep it representable without an artistic zoom limit.
  iconScale: z.number().positive().max(Number.MAX_VALUE / 100).default(1),
  iconX: z.number().min(-1).max(1).default(0),
  iconY: z.number().min(-1).max(1).default(0),
};

export const exportSettingsSchema = z.object({
  platform: z.enum(['windows', 'web', 'android']).nullable().default('windows'),
  fileName: z.string().max(80).default(''),
  directory: z.string().max(2048).default(''),
  iconAssetId: z.string().optional(),
  windows: z.object({
    ...iconAppearance,
    engine: z.preprocess(value => value === 'renpy' ? 'godot' : value, z.literal('godot')).default('godot'),
    format: z.enum(['zip', 'pck', 'exe']).optional(),
  }).prefault({}),
  android: z.object({
    ...iconAppearance,
    iconBackgroundMode: z.enum(['transparent', 'solid']).default('solid'),
    format: z.enum(['apk', 'aab']).default('apk'),
    signing: z.enum(['temporary', 'fixed']).optional(),
    certificateSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    packageName: z.string().max(180).default(''),
    versionCode: z.number().finite().default(1),
    orientation: z.enum(['landscape', 'portrait', 'auto']).default('landscape'),
    internet: z.boolean().default(false),
  }).prefault({}),
  web: z.object({ titleStart: z.boolean().optional() }).optional(),
});
export type ExportSettings = z.infer<typeof exportSettingsSchema>;
export type ExportPlatform = ExportSettings['platform'];
export type ExportEngine = ExportSettings['windows']['engine'];
export const exportPlatformRequired = '已保留原导出设置，请在「游戏导出」中选择发布平台。';
export const exportPlatformNames = { windows: 'Windows', web: 'Web', android: 'Android' } as const;
export const androidSigningNotice = '仅用于测试。每次导出都使用新的临时签名，重新安装需先卸载旧包，卸载会清除本地存档。';
export const androidFixedSigningNotice = '覆盖更新请沿用原包名、原签名文件，并提高 Android 版本号。不能覆盖以前用临时签名安装的版本。';
export const androidSigningRequired = '请在「游戏导出」中选择固定签名文件并验证密码。';
export type IconAppearance = Pick<ExportSettings['windows'], keyof typeof iconAppearance>;

export function windowsReleaseFormat(settings: ExportSettings) {
  return settings.windows.format === 'exe' ? 'exe' : 'pck';
}

export function isGameIconAsset(asset: Asset) {
  return asset.kind === 'image' && /\.png$/i.test(asset.path);
}

export function gameIconOptions(appearance: IconAppearance) {
  return {
    scale: appearance.iconScale, x: appearance.iconX, y: appearance.iconY,
    background: appearance.iconBackgroundMode === 'solid' ? appearance.iconBackground : undefined,
  };
}

export const maxGameIconSide = 4096;

/** Browser-safe path handling for the combined directory/name control. */
export function joinExportLocation(directory: string, fileName: string): string {
  if (!directory) return fileName;
  const separator = directory.includes('\\') || /^[a-z]:/i.test(directory) && !directory.includes('/') ? '\\' : '/';
  return directory.replace(/[\\/]+$/, '') + separator + fileName;
}

export function splitExportLocation(location: string): Pick<ExportSettings, 'directory' | 'fileName'> {
  const value = location.trim(), at = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'));
  if (at < 0) return { directory: '', fileName: value };
  let directory = value.slice(0, at);
  if (!directory || /^[a-z]:$/i.test(directory)) directory += value[at];
  return { directory, fileName: value.slice(at + 1) };
}

const reservedWindowsName = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

export function exportSettings(project: Pick<Project, 'id' | 'exportSettings'> & { name?: string }): ExportSettings {
  const settings = exportSettingsSchema.parse(project.exportSettings ?? {});
  const defaultName = (project.name ?? project.id).trim().replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || project.id;
  const fileName = settings.fileName.trim() || (reservedWindowsName.test(defaultName) ? '_' + defaultName : defaultName);
  return { ...settings, fileName };
}

export function exportDiagnostics(project: Project, settings = exportSettings(project)): Diagnostic[] {
  if (settings.platform === null) return [{ severity: 'error', message: exportPlatformRequired }];
  const diagnostics: Diagnostic[] = [];
  if (!/^\d+\.\d+\.\d+$/.test(project.version)) {
    diagnostics.push({ severity: 'error', message: '游戏版本请使用三段数字，例如 1.0.0。' });
  }
  if (!/^[\p{L}\p{N}_-]{1,80}$/u.test(settings.fileName) || reservedWindowsName.test(settings.fileName)) {
    diagnostics.push({ severity: 'error', message: '导出名称可使用中文、字母、数字、下划线或短横线，不能使用 Windows 保留名称。' });
  }
  if (settings.platform === 'android') {
    const { packageName, versionCode, format } = settings.android;
    if (format !== 'apk') diagnostics.push({ severity: 'error', message: '暂不支持 AAB，请将 Android 安装包格式改为 APK。' });
    if (packageName.trim() && !/^[A-Za-z][A-Za-z0-9_]*(?:[.][A-Za-z][A-Za-z0-9_]*)+$/.test(packageName.trim())) {
      diagnostics.push({ severity: 'error', message: 'Android 包名至少包含两段，用点分隔；每段以英文字母开头，只可包含英文字母、数字和下划线。也可留空自动生成。' });
    }
    if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2100000000) {
      diagnostics.push({ severity: 'error', message: 'Android 版本号必须是 1 至 2100000000 之间的整数。' });
    }
  }
  if (settings.iconAssetId) {
    const asset = project.assets.find(item => item.id === settings.iconAssetId);
    if (!asset || !isGameIconAsset(asset)) {
      const reason = asset ? '游戏图标需要 PNG 图片' : '游戏图标素材已丢失';
      diagnostics.push({ severity: 'error', code: 'release.godot.icon', assetId: settings.iconAssetId,
        message: reason + '，请重新选择素材或恢复默认图标。' });
    }
  }
  return diagnostics;
}
