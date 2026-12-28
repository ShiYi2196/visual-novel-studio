import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { GodotCanvasPageRequest } from '../core/godot-canvas';
import type { Project } from '../core/model';
import { canvasPageUpdate, compileCanvasPage, type CanvasPage } from '../runtime/godot-canvas-page';
import { godotMediaFormats } from '../runtime/godot-visuals';
import type { startCanvasProcess } from './godot-canvas-process';
import type { CanvasStoryMedia } from './godot-canvas-story';
import { copyGodotMedia } from './godot-restart-media';
import { prepareTitleSpine } from './godot-title-spine';
import { prepareGodotVideo, type GodotVideoInfo } from './godot-video';

type CanvasProcess = Pick<Awaited<ReturnType<typeof startCanvasProcess>>, 'root' | 'draw' | 'host'>;
type Workspace = { directory: string; assertCurrent(): void };
type AssetEntry = { kind: string; path: string; video?: GodotVideoInfo };
type SpineEntry = { animationData: Awaited<ReturnType<typeof prepareTitleSpine>> };
type Copy<T> = { directory: string; entry: T };

/** 透明视口读回的是预乘色，设计器的 ImageData 接收直通 RGBA。 */
function restoreColor(bytes: Uint8Array) {
  const pixels = new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3];
    if (alpha === 0 || alpha === 255) continue;
    const scale = 255 / alpha;
    pixels[index] *= scale;
    pixels[index + 1] *= scale;
    pixels[index + 2] *= scale;
  }
}

async function discard(directory: string) {
  // Windows 可能仍在关闭视频文件，残余副本随本次画布进程一起回收。
  await fs.rm(directory, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined);
}

/** 暂存的素材归本次画布进程所有。只有新帧确认后，才释放上一页仍在使用的副本。 */
export class CanvasPageMedia {
  private assets = new Map<string, Copy<AssetEntry>>();
  private spines = new Map<string, Copy<SpineEntry>>();
  private previous?: { project: Project; directory: string; changes: string; page: CanvasPage };

  async draw(process: CanvasProcess, workspace: Workspace, project: Project,
    request: Omit<GodotCanvasPageRequest, 'project'>, signal: AbortSignal, story: CanvasStoryMedia, forceMount = false) {
    const { directory } = workspace;
    const { sessionId, pageId, revision, states } = request;
    const { width, height } = project;
    // 时间轴停留在相同姿势时沿用已挂载的页面，只有局部属性参与图层编译。
    const { motion, ...preview } = request.preview ?? {};
    const changes = JSON.stringify([request.changes, preview, motion?.poses]);
    const previous = this.previous;
    const render = async (page: CanvasPage, payload: object) => {
      signal.throwIfAborted();
      workspace.assertCurrent();
      const frame = await process.draw({ sessionId, pageId, revision }, { ...payload, states }, width, height);
      signal.throwIfAborted();
      workspace.assertCurrent();
      if (page.scene.page.opening.presentation === 'overlay') restoreColor(frame.pixels);
      return frame;
    };
    // 续帧和按钮状态变化只需现有节点，不重复编译、采样或发送工程。
    if (!forceMount && previous?.project === project && previous.directory === directory
      && previous.page.scene.page.pageId === pageId && previous.changes === changes) {
      return render(previous.page, { layers: [] });
    }
    const page = compileCanvasPage(project, request);
    const catalog = new Map(project.assets.map(item => [item.id, item]));
    const assets = new Map<string, Copy<AssetEntry>>();
    const spines = new Map<string, Copy<SpineEntry>>();
    const entries = new Map<string, AssetEntry>();
    const created: string[] = [];
    async function staging() {
      signal.throwIfAborted();
      const folder = await fs.mkdtemp(path.join(process.root, 'page-'));
      created.push(folder);
      return folder;
    }
    try {
      for (const [id, kind] of page.media) {
        const asset = catalog.get(id);
        const extension = asset && path.extname(asset.path).slice(1).toLowerCase();
        if (asset?.kind !== kind || !extension || !godotMediaFormats[kind].includes(extension)) {
          throw new Error('画布素材缺失或格式不支持。');
        }
        const key = JSON.stringify([directory, project.id, asset]);
        let copy = this.assets.get(key);
        if (!copy) {
          const folder = await staging();
          const file = path.join(folder, 'source.' + extension);
          await copyGodotMedia(project, directory, asset, file, signal, false);
          const entry: AssetEntry = { kind, path: file.replaceAll('\\', '/') };
          if (kind === 'video') {
            const output = path.join(folder, 'movie.vnv');
            entry.video = await prepareGodotVideo(file, output, signal);
            entry.path = output.replaceAll('\\', '/');
            await fs.unlink(file);
          }
          copy = { directory: folder, entry };
        }
        assets.set(key, copy);
        entries.set(id, copy.entry);
      }
      const indices = new Map<string, number>();
      for (const layer of page.layers) {
        if (layer.kind !== 'spine' || !layer.assetId) continue;
        const key = JSON.stringify([directory, project.id, catalog.get(layer.assetId), layer.spine, layer.frame.width, layer.frame.height]);
        if (!indices.has(key)) {
          let copy = this.spines.get(key);
          if (!copy) {
            const folder = await staging();
            const animationData = await prepareTitleSpine(project, directory, layer, folder, 0, signal);
            copy = { directory: folder, entry: { animationData } };
          }
          indices.set(key, spines.size);
          spines.set(key, copy);
        }
        layer.spineIndex = indices.get(key);
      }
      const changed = created.length > 0 || assets.size !== this.assets.size || spines.size !== this.spines.size;
      const stage = page.scene.page.stage;
      const refreshStory = stage && (previous?.project !== project || previous.directory !== directory);
      const update = canvasPageUpdate(page, forceMount || changed || refreshStory ? undefined : previous?.page);
      const payload = update.scene ? { ...update, assets: Object.fromEntries(entries),
        pageSpines: Array.from(spines.values(), copy => copy.entry) } : update;
      const frame = update.scene && stage ? await story.withSample(process, workspace, project,
        { ...stage, routeChoices: {}, completed: true, visibility: { interface: false, hud: false } }, signal,
        sample => render(page, { ...payload, sample: { ...stage, ...sample } })) : await render(page, payload);
      for (const [key, copy] of this.assets) if (!assets.has(key)) await discard(copy.directory);
      for (const [key, copy] of this.spines) if (!spines.has(key)) await discard(copy.directory);
      this.assets = assets;
      this.spines = spines;
      this.previous = { project, directory, changes, page };
      return frame;
    } catch (error) {
      this.previous = undefined;
      for (const folder of created) await discard(folder);
      throw error;
    }
  }
}
