import { PNG } from 'pngjs';
import type { ExportCheck } from '../core/bridge';
import { gameIconOptions, isGameIconAsset, maxGameIconSide, type ExportSettings, type IconAppearance } from '../core/export-settings';
import { prepareIconSource, renderIconPixels } from '../core/icon-layout';
import type { Asset, Diagnostic, Project } from '../core/model';
import { checkMediaHeader, mediaFailure } from './godot-media';
import { pngMetadataAsync } from './image-metadata-worker-pool';
import { externalAssetFile, networkShare } from './network-asset-access';
import { serveProjectAsset } from './project-asset-response';

export const windowsIconSizes = [16, 32, 48, 64, 128, 256] as const;
const invalidPng = '无法解码 PNG 图片，请检查文件是否完整，或重新保存为 PNG。';
export interface ReleaseIcon {
  assetId: string;
  images: Buffer[];
  windowImage: Buffer;
}

interface IconResult {
  check: ExportCheck['checks'][number];
  diagnostic?: Diagnostic;
  icon?: ReleaseIcon;
}

async function readIcon(project: Project, directory: string, asset: Asset) {
  const request = new Request('studio-asset://godot/icon');
  const response = await serveProjectAsset(project, directory, asset, asset.path, request);
  let bytes: Buffer;
  try {
    if (!response.ok) throw new Error('图片文件不可用，请重新选择。');
    const length = Number(response.headers.get('content-length'));
    checkMediaHeader(asset.path, 'image', response.headers.get('content-type'), length);
    if (length > 32 * 1024 * 1024) throw new Error('图片文件超过 32 MB，请缩小后重新选择。');
    bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== length) throw new Error('读取时图片已改变，请重新检查。');
  } finally {
    if (!response.bodyUsed) await response.body?.cancel();
  }
  if (bytes.length < 33 || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') throw new Error(invalidPng);
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > maxGameIconSide || height > maxGameIconSide) {
    throw new Error('图片宽度和高度需在 1 至 ' + maxGameIconSide + ' 像素之间。');
  }
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (!length && bytes.toString('ascii', offset + 4, offset + 8) === 'IEND') {
      return { bytes: bytes.subarray(0, offset + 12), width, height };
    }
    offset += length + 12;
  }
  throw new Error(invalidPng);
}

function renderReleaseIcon(assetId: string, source: PNG, appearance: IconAppearance): ReleaseIcon {
  const prepared = prepareIconSource(source);
  const options = gameIconOptions(appearance);
  const images = windowsIconSizes.map(size => {
    const image = new PNG({ width: size, height: size });
    renderIconPixels(prepared, image, 256, 0, options);
    return PNG.sync.write(image);
  });
  return { assetId, images, windowImage: images[images.length - 1] };
}

export async function prepareReleaseIcon(project: Project, directory: string, settings: ExportSettings, phase: 'check' | 'export'): Promise<IconResult | undefined> {
  const asset = project.assets.find(item => item.id === settings.iconAssetId);
  if (!asset || !isGameIconAsset(asset)) return;
  const label = '游戏图标', id = 'godotIcon';
  try {
    const external = externalAssetFile(asset);
    if (phase === 'check' && external && networkShare(external)) {
      return { check: { id, label, status: 'info', detail: '网络图片「' + asset.name + '」将在导出时确认并读取。' } };
    }
    const { bytes, width, height } = await readIcon(project, directory, asset);
    const detail = asset.name + ' · PNG · ' + width + ' × ' + height + ' 像素';
    let icon: ReleaseIcon | undefined;
    try {
      if (phase === 'check') await pngMetadataAsync(bytes);
      else icon = renderReleaseIcon(asset.id, PNG.sync.read(bytes), settings.platform === 'android' ? settings.android : settings.windows);
    } catch { throw new Error(invalidPng); }
    return { check: { id, label, status: 'ready', detail }, icon };
  } catch (error) {
    const message = '无法使用游戏图标「' + asset.name + '」。' + mediaFailure(error);
    return { check: { id, label, status: 'missing', detail: '请更换 PNG 图片或恢复默认图标。' },
      diagnostic: { severity: 'error', code: 'release.godot.icon', assetId: asset.id, message } };
  }
}
