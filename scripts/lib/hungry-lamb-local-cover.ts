import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { extensionCoverMaxBytes } from '../../src/core/extension-cover';
import { effectiveUiComponents, effectiveUiTheme, type Asset, type Project, type UiSkin } from '../../src/core/model';
import { matches } from '../../src/core/preview-route';
import { saveSlotLayout } from '../../src/core/ui-collection-layout';
import { resolveUiControllerPage } from '../../src/core/ui-controller-routes';
import { resolveUiHierarchy } from '../../src/core/ui-hierarchy';
import { uiPointInPolygon, uiPolygonBounds, uiRectPolygon, uiTransformPoint, type UiLayoutGeometry, type UiPixelRect } from '../../src/core/ui-layout';
import { containedPath } from '../../src/desktop/project-store';

const coverWidth = 960, coverHeight = 540;
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function decodeSprite(bytes: Buffer, name: string) {
  if (bytes.length < 33 || !bytes.subarray(0, pngHeader.length).equals(pngHeader)) throw new Error(`封面素材“${name}”不是 PNG。`);
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16 * 1024 * 1024) throw new Error(`封面素材“${name}”的像素尺寸超出限制。`);
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset), end = offset + length + 12;
    if (end > bytes.length) break;
    if (!length && bytes.toString('ascii', offset + 4, offset + 8) === 'IEND') return PNG.sync.read(bytes.subarray(0, end));
    offset = end;
  }
  throw new Error(`封面素材“${name}”的 PNG 数据不完整。`);
}

async function readSprite(directory: string, asset: Asset) {
  if (asset.kind !== 'image' || asset.externalPath !== undefined || Object.keys(asset.externalFiles ?? {}).length || path.extname(asset.path).toLowerCase() !== '.png') {
    throw new Error(`封面素材“${asset.name}”必须是已复制到工程内的 PNG，不能使用外部文件。`);
  }
  const file = containedPath(directory, asset.path);
  const rejectLink = async () => {
    if (path.relative(file, await fs.realpath(file))) throw new Error(`封面素材“${asset.name}”的路径经过链接。`);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`封面素材“${asset.name}”不是工程内的普通文件。`);
    return stat;
  };
  const named = await rejectLink();
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.dev !== named.dev || before.ino !== named.ino || before.size < 33 || before.size > 32 * 1024 * 1024) {
      throw new Error(`封面素材“${asset.name}”为空、过大或路径已改变。`);
    }
    const bytes = Buffer.allocUnsafe(before.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error(`封面素材“${asset.name}”在读取时已改变。`);
      offset += bytesRead;
    }
    const after = await rejectLink();
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      throw new Error(`封面素材“${asset.name}”在读取时已改变。`);
    }
    return decodeSprite(bytes, asset.name);
  } finally { await handle.close(); }
}

function paintSprite(canvas: PNG, sprite: PNG, geometry: UiLayoutGeometry, rect: UiPixelRect,
  viewport: { scale: number; left: number; top: number }, opacity: number, fit: UiSkin['fit'] = 'stretch') {
  const inverse = geometry.inverse;
  if (!inverse || rect.width <= 0 || rect.height <= 0 || opacity <= 0) return;
  if (fit === 'nineSlice') throw new Error('此本机封面不支持九宫格裁切的题签或卡面。');
  const bounds = uiPolygonBounds(uiRectPolygon(rect).map(point => uiTransformPoint(geometry.renderMatrix, point)));
  const { scale, left, top } = viewport;
  const minColumn = Math.max(0, Math.floor(left + bounds.x * scale)), minRow = Math.max(0, Math.floor(top + bounds.y * scale));
  const maxColumn = Math.min(canvas.width, Math.ceil(left + (bounds.x + bounds.width) * scale));
  const maxRow = Math.min(canvas.height, Math.ceil(top + (bounds.y + bounds.height) * scale));
  const resize = fit === 'cover' ? Math.max(rect.width / sprite.width, rect.height / sprite.height) : Math.min(rect.width / sprite.width, rect.height / sprite.height);
  const pictureWidth = fit === 'stretch' ? rect.width : sprite.width * resize, pictureHeight = fit === 'stretch' ? rect.height : sprite.height * resize;
  const pictureLeft = rect.x + (rect.width - pictureWidth) / 2, pictureTop = rect.y + (rect.height - pictureHeight) / 2;
  const maxX = sprite.width - 1, maxY = sprite.height - 1, pixels = sprite.data;
  for (let row = minRow; row < maxRow; row++) for (let column = minColumn; column < maxColumn; column++) {
    const worldX = (column + .5 - left) / scale, worldY = (row + .5 - top) / scale;
    const localX = inverse[0] * worldX + inverse[2] * worldY + inverse[4], localY = inverse[1] * worldX + inverse[3] * worldY + inverse[5];
    if (localX < rect.x || localY < rect.y || localX >= rect.x + rect.width || localY >= rect.y + rect.height) continue;
    if (localX < pictureLeft || localY < pictureTop || localX >= pictureLeft + pictureWidth || localY >= pictureTop + pictureHeight) continue;
    if (geometry.clipPolygons.length && geometry.clipPolygons.some(polygon => !uiPointInPolygon({ x: worldX, y: worldY }, polygon))) continue;
    const sourceX = Math.max(0, Math.min(maxX, (localX - pictureLeft) * sprite.width / pictureWidth - .5));
    const sourceY = Math.max(0, Math.min(maxY, (localY - pictureTop) * sprite.height / pictureHeight - .5));
    const pixelX = Math.floor(sourceX), pixelY = Math.floor(sourceY), mixX = sourceX - pixelX, mixY = sourceY - pixelY;
    const upperLeft = (pixelY * sprite.width + pixelX) * 4, upperRight = upperLeft + (pixelX < maxX ? 4 : 0);
    const lowerLeft = upperLeft + (pixelY < maxY ? sprite.width * 4 : 0), lowerRight = lowerLeft + upperRight - upperLeft;
    const alphaScale = opacity / 255;
    const weightUL = (1 - mixX) * (1 - mixY) * pixels[upperLeft + 3] * alphaScale, weightUR = mixX * (1 - mixY) * pixels[upperRight + 3] * alphaScale;
    const weightLL = (1 - mixX) * mixY * pixels[lowerLeft + 3] * alphaScale, weightLR = mixX * mixY * pixels[lowerRight + 3] * alphaScale;
    const behind = 1 - weightUL - weightUR - weightLL - weightLR, destination = (row * canvas.width + column) * 4;
    for (let channel = 0; channel < 3; channel++) canvas.data[destination + channel] = Math.round(canvas.data[destination + channel] * behind +
      pixels[upperLeft + channel] * weightUL + pixels[upperRight + channel] * weightUR + pixels[lowerLeft + channel] * weightLL + pixels[lowerRight + channel] * weightLR);
  }
}

export async function hungryLambLocalCover(project: Project, projectDirectory: string): Promise<Buffer> {
  const directory = path.resolve(projectDirectory);
  if (path.relative(directory, await fs.realpath(directory)) || !(await fs.lstat(directory)).isDirectory()) throw new Error('本机封面只能读取明确选择的工程目录，不能经过链接。');
  const parts = effectiveUiComponents(project.ui).filter(component => component.page === 'save');
  const page = resolveUiControllerPage(project, parts, 'ui:save');
  if (page.problems.length) throw new Error(`存档页接线无效：${page.problems[0].message}`);
  const variables = Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial]));
  const hierarchy = resolveUiHierarchy(page.components, { viewport: project, design: true,
    visible: component => component.saveMode !== 'load' && (!component.visibleWhen || matches(component.visibleWhen, variables)) });
  const theme = effectiveUiTheme(project.ui), background = theme.pages?.save?.background ?? theme.background;
  const canvas = new PNG({ width: coverWidth, height: coverHeight });
  canvas.data.fill(Buffer.from(background.slice(1, 7) + 'ff', 'hex'));
  const scale = Math.min(coverWidth / project.width, coverHeight / project.height);
  const viewport = { scale, left: (coverWidth - project.width * scale) / 2, top: (coverHeight - project.height * scale) / 2 };
  const assets = new Map(project.assets.map(asset => [asset.id, asset])), cache = new Map<string, PNG>();
  const image = async (id: string | undefined, role: string) => {
    const asset = id && assets.get(id);
    if (!asset) throw new Error(`未找到本机存档页的${role}图片，不能从无媒体结构包生成原外观封面。`);
    const existing = cache.get(asset.id);
    if (existing) return existing;
    const sprite = await readSprite(directory, asset);
    cache.set(asset.id, sprite);
    return sprite;
  };
  const roles = new Set<string>();
  for (const { component, visible, geometry } of hierarchy) {
    if (!visible || !geometry || geometry.clippedOut || !geometry.inverse || component.style?.opacity === 0) continue;
    const opacity = component.style?.opacity ?? 1;
    if (component.id === 'hl_save_background' || component.id === 'hl_save_title') {
      const role = component.id === 'hl_save_title' ? '存档题签' : '页面底纹';
      paintSprite(canvas, await image(component.assetId, role), geometry, { x: 0, y: 0, width: geometry.width, height: geometry.height }, viewport, opacity, component.style?.imageFit);
      roles.add(role);
    } else if (component.id === 'hl_save_slots' && component.kind === 'saveSlots') {
      const list = component.list;
      if (list?.columns !== 4 || list.rows !== 1 || (list.pageCount ?? 6) > 100) throw new Error('本机存档页不再使用一行四张书签，请核对封面布局。');
      const grid = saveSlotLayout(project, component, geometry);
      const empty = await image(list.emptyAssetId, '空存档'), card = await image(component.skin?.idle, '书签底板');
      const autoSkin = grid.fixedAuto ? list.autoSlotSkin : undefined;
      for (let index = 0; index < grid.columns; index++) {
        const area = { x: grid.gridLeft + index * (grid.cellWidth + grid.gapX), y: grid.gridTop, width: grid.cellWidth, height: grid.bodyHeight };
        const auto = index === 0 && autoSkin?.idle;
        paintSprite(canvas, auto ? await image(auto, '自动存档底板') : card, geometry, area, viewport, opacity, (auto ? autoSkin : component.skin)?.fit);
        paintSprite(canvas, empty, geometry, area, viewport, opacity);
      }
      roles.add('四列书签');
    }
  }
  for (const role of ['页面底纹', '四列书签', '存档题签']) if (!roles.has(role)) throw new Error(`存档页缺少可见的${role}，未生成本机封面。`);
  const result = PNG.sync.write(canvas, { colorType: 2, inputColorType: 6, deflateLevel: 9, deflateStrategy: 0 });
  if (result.length > extensionCoverMaxBytes) throw new Error('本机封面超过扩展目录允许的 2 MiB。');
  return result;
}
