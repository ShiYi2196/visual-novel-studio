import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Asset, AssetCategory, Project } from '../../src/core/model';
import { containedPath, importAsset } from '../../src/desktop/project-store';
import { importSpineAsset } from '../../src/desktop/spine-import';
import { hungryLambCoverFile, hungryLambCoverSources } from './hungry-lamb-cover';

export type HungryLambAssetLoader = (root: 'project' | 'sprites' | 'sprite' | 'cover', relative: string, category?: AssetCategory) => Promise<Asset>;

const spriteAtlases = ['Assets/Texture2D/UI_Common.png', 'Assets/Texture2D/UI_CN.png'] as const;

function spriteRegion(description: string) {
  const [header, renderData] = description.split(/^  m_RD:\r?$/m);
  const primary = renderData?.split(/^  \S/m, 1)[0] ?? '';
  const rectangle = /^  m_Rect:\r?\n    serializedVersion: \d+\r?\n    x: (\d+)\r?\n    y: (\d+)\r?\n    width: (\d+)\r?\n    height: (\d+)\r?$/m.exec(header);
  const guid = /^    texture: \{fileID: 2800000, guid: ([a-f0-9]{32}), type: 3\}\r?$/m.exec(primary)?.[1];
  if (!rectangle || !guid || !/^    settingsRaw: 0\r?$/m.test(primary)) throw new Error('原版精灵的矩形、图集或打包方向不符，不能按此导出裁图。');
  const [left, bottom, width, height] = rectangle.slice(1).map(Number);
  return { guid, left, bottom, width, height };
}

function cropRegion({ left, bottom, width, height }: ReturnType<typeof spriteRegion>, sheet: PNG) {
  if (width < 1 || height < 1 || left + width > sheet.width || bottom + height > sheet.height) throw new Error('原版精灵超出了图集边界。');
  const result = new PNG({ width, height });
  PNG.bitblt(sheet, result, left, sheet.height - bottom - height, width, height, 0, 0);
  return PNG.sync.write(result);
}

export function cropHungryLambSprite(description: string, sheet: PNG, guid: string) {
  const region = spriteRegion(description);
  if (region.guid !== guid) throw new Error('原版精灵与指定图集不符。');
  return cropRegion(region, sheet);
}

export function hungryLambAssetLoader(project: Project, exportRoot: string, destination: string, workingDirectory: string) {
  const roots = { project: exportRoot, sprites: path.join(path.dirname(exportRoot), '界面复刻素材'), sprite: exportRoot, cover: workingDirectory };
  const sources = new Set<string>();
  const imports = new Map<string, Promise<Asset>>();
  let atlasIndex: Promise<Map<string, string>> | undefined;
  const bitmaps = new Map<string, Promise<PNG>>();
  const readSource = async (root: string, relative: string) => {
    const directory = await fs.realpath(root);
    const file = await fs.realpath(containedPath(directory, relative));
    return containedPath(directory, path.relative(directory, file));
  };
  const readAtlasIndex = async () => {
    const byGuid = new Map<string, string>();
    for (const sheet of spriteAtlases) {
      const meta = await readSource(exportRoot, `${sheet}.meta`).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
      if (!meta) continue;
      const guid = /^guid: ([a-f0-9]{32})\r?$/m.exec(await fs.readFile(meta, 'utf8'))?.[1];
      if (!guid) throw new Error(`原作界面图集缺少有效 GUID：${sheet}.meta`);
      if (byGuid.has(guid)) throw new Error(`原作界面图集 GUID 重复：${byGuid.get(guid)}、${sheet}`);
      byGuid.set(guid, sheet);
    }
    return byGuid;
  };
  const load: HungryLambAssetLoader = (root, relative, category) => {
    const absolute = containedPath(roots[root], relative);
    const previous = imports.get(absolute);
    if (previous) return previous;
    const importing = (async () => {
      const prefix = root === 'sprites' ? '界面复刻素材' : root === 'cover' ? '标题角色图层' : 'ExportedProject';
      let file = await readSource(roots[root], relative).catch(() => {
        throw new Error(`找不到本机原版素材：${prefix}/${relative}`);
      });
      if (root === 'sprite') {
        const region = spriteRegion(await fs.readFile(file, 'utf8'));
        const sheet = (await (atlasIndex ??= readAtlasIndex())).get(region.guid);
        if (!sheet) throw new Error(`精灵 ${relative} 的纹理 GUID ${region.guid} 未匹配到允许的本机 UI 图集：${spriteAtlases.join('、')}`);
        let bitmap = bitmaps.get(sheet);
        if (!bitmap) {
          bitmap = readSource(exportRoot, sheet).then(source => fs.readFile(source)).then(buffer => PNG.sync.read(buffer));
          bitmaps.set(sheet, bitmap);
        }
        const cropped = cropRegion(region, await bitmap);
        file = path.join(workingDirectory, path.basename(relative, '.asset') + '.png');
        await fs.writeFile(file, cropped, { flag: 'wx' });
        sources.add('ExportedProject/' + sheet);
        sources.add('ExportedProject/' + sheet + '.meta');
      }
      const asset = root === 'cover' && relative === hungryLambCoverFile
        ? await importSpineAsset(destination, file, await readSource(workingDirectory, 'title-actors.atlas'), { 'CG.png': await readSource(workingDirectory, 'CG.png') })
        : await importAsset(destination, file, { category });
      if (root === 'cover') {
        for (const resource of [...hungryLambCoverSources, 'Assets/MonoBehaviour/CG_SkeletonData.asset', 'Assets/Scenes/level0.unity']) sources.add(`ExportedProject/${resource}`);
      } else sources.add(`${prefix}/${relative}`);
      const existing = project.assets.find(item => item.id === asset.id);
      if (existing) return existing;
      project.assets.push(asset);
      return asset;
    })();
    imports.set(absolute, importing);
    return importing;
  };
  return { load, sources };
}
