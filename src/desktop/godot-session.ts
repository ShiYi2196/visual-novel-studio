import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Diagnostic, Project } from '../core/model';
import { resolveGodotLineTiming } from '../runtime/godot-line-timing';
import type { compileGodotStory, GodotMedia } from '../runtime/godot-story';
import { copyGodotMedia, GodotRestartMedia, localRestartAsset } from './godot-restart-media';
import { mediaFailure } from './godot-media';
import { prepareTitleSpine, type GodotSpineCache } from './godot-title-spine';
import { prepareGodotVideo, type GodotVideoInfo } from './godot-video';
import type { GodotVideoCache } from './godot-video-cache';
import { createGodotPlayer, type GodotPlayer } from './godot-player';
export { godotExecutable, godotVersion } from './godot-player';

type Story = ReturnType<typeof compileGodotStory>;
type Restart = { videos?: GodotVideoCache; spine?: GodotSpineCache; previous?: GodotRestartMedia };
type MediaEntry = { kind: string; path: string; video?: GodotVideoInfo; imagePixels?: number };

export function godotQuickSave(userData: string, directory: string, projectId: string, book: Story['book'], mediaDigest: string) {
  const { sessionId, debug, breakpoints, name, lineId, interactionId, dataTables, ...content } = book;
  const location = path.resolve(directory);
  const identity = [process.platform === 'win32' ? location.toLowerCase() : location, projectId, book.entryId];
  if (book.title) identity.push(book.startup?.entry === 'newGame' ? 'newGame' : 'title');
  const key = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  const signature = createHash('sha256').update(JSON.stringify([key, content, mediaDigest])).digest('hex');
  return { file: path.resolve(userData, 'godot-preview-saves', key + '.vnsq').replaceAll('\\', '/'), signature };
}

export async function createGodotSession(userData?: string, releaseId?: string, embedded?: { host: GodotPlayer; id: string }) {
  if (releaseId && embedded) throw new Error('发布时必须使用独立播放器。');
  const host = embedded?.host ?? await createGodotPlayer();
  const { root, player, dispose } = embedded ? await host.createRun(embedded.id) : host;
  const book = path.join(root, 'story.json');
  let media: GodotRestartMedia | undefined;
  async function prepare(resources: string, project: Project, directory: string, story: Story, signal: AbortSignal, progress?: (message: string) => void, restart?: Restart) {
    signal.throwIfAborted();
    const cache = releaseId ? undefined : restart;
    const videoCache = cache?.videos;
    videoCache?.select(project.id, directory);
    cache?.spine?.select(project.id, directory);
    const owner = path.resolve(directory);
    const copies = cache ? new GodotRestartMedia(root, project.id, owner) : undefined;
    if (!embedded) await host.preparePlayer(resources);
    if (embedded && embedded.id !== story.book.sessionId) throw new Error('内嵌试玩会话已变更。');
    await copies?.begin(cache?.previous);
    const assets = new Map<string, MediaEntry>();
    const mediaHash = createHash('sha256');
    const diagnostics: Diagnostic[] = [];
    const entries = Array.from(story.media);
    const videos = entries.filter(([, entry]) => entry.asset.kind === 'video');
    let videoIndex = 0;
    const outputFile = ({ asset, extension }: GodotMedia, index: number) => copies && localRestartAsset(asset)
      ? copies.file(asset, extension) : path.join(root, `media-${index}.${extension}`);
    async function prepareAsset(item: GodotMedia, index: number): Promise<{ hash: string; entry: MediaEntry }> {
      const { asset, extension } = item;
      signal.throwIfAborted();
      if (asset.kind === 'video') progress?.(`正在处理视频（${++videoIndex}/${videos.length}）「${asset.name}」…`);
      const file = outputFile(item, index);
      const hash = copies && localRestartAsset(asset)
        ? await copies.prepare(asset, file, signal)
        : await copyGodotMedia(project, directory, asset, file, signal, !!(userData || releaseId || videoCache && asset.kind === 'video'));
      if (asset.kind === 'video') {
        const output = path.join(root, `media-${index}.vnv`);
        const key = extension + ':' + hash;
        const cached = await videoCache?.restore(key, output, signal);
        if (cached) progress?.(`已复用视频（${videoIndex}/${videos.length}）「${asset.name}」`);
        const video = cached ?? await prepareGodotVideo(file, output, signal);
        if (!cached) await videoCache?.remember(key, output, video, signal);
        await fs.unlink(file);
        return { hash, entry: { kind: 'video', path: output.replaceAll('\\', '/'), video } };
      }
      const { width = 0, height = 0 } = asset;
      const imagePixels = asset.kind === 'image' && width > 0 && height > 0 &&
        Number.isSafeInteger(width) && Number.isSafeInteger(height) && Number.isSafeInteger(width * height) ? width * height : undefined;
      return { hash, entry: { kind: asset.kind, path: file.replaceAll('\\', '/'), imagePixels } };
    }
    for (let offset = 0; offset < entries.length;) {
      signal.throwIfAborted();
      const start = offset++;
      if (localRestartAsset(entries[start][1].asset)) {
        while (offset < entries.length && offset - start < 4 && localRestartAsset(entries[offset][1].asset)) offset++;
      }
      const batch = entries.slice(start, offset);
      const completed = await Promise.allSettled(batch.map(([, item], index) => prepareAsset(item, start + index)));
      signal.throwIfAborted();
      for (const [index, result] of completed.entries()) {
        const [id, { asset, extension, location, galleryOnly }] = batch[index];
        if (result.status === 'fulfilled') {
          const { hash, entry } = result.value;
          assets.set(id, entry);
          if (userData || releaseId) mediaHash.update(JSON.stringify([id, asset.kind, extension, hash]));
          const { video } = entry;
          if (video) mediaHash.update(JSON.stringify(['video-1', video.width, video.height, video.fps, video.duration, video.frames.length, !!video.audio]));
          continue;
        }
        if (galleryOnly) {
          const file = outputFile(batch[index][1], start + index);
          if ((result.reason as NodeJS.ErrnoException)?.code !== 'EEXIST') await fs.rm(file, { force: true });
          story.warnings.push({ assetId: id, severity: 'warning', code: 'preview.godot.gallery', message: `收藏图片「${asset.name}」无法读取，已跳过该图片。` });
          continue;
        }
        const reason = mediaFailure(result.reason);
        const task = asset.kind === 'video' ? '处理视频' : '读取';
        diagnostics.push({ ...location, assetId: id, severity: 'error', code: 'preview.godot.media', message: `无法${task}「${asset.name}」。${reason}` });
        break;
      }
      if (diagnostics.length) break;
    }
    signal.throwIfAborted();
    if (!diagnostics.length) {
      await copies?.finish();
      const title = story.book.title && { ...story.book.title, items: [...story.book.title.items] };
      const pageSpines = story.book.pageSpines?.map(item => ({ ...item }));
      const layers = [...title?.items ?? [], ...pageSpines ?? []];
      for (const [index, item] of layers.entries()) {
        if ('kind' in item && (item.kind !== 'spine' || item.spineIndex !== undefined)) continue;
        try {
          const animationData = await prepareTitleSpine(project, directory, item, root, index, signal, cache?.spine);
          if ('kind' in item && title) title.items[index] = Object.assign({ ...item }, { animationData });
          else Object.assign(item, { animationData });
        } catch (error) {
          signal.throwIfAborted();
          const target = 'kind' in item ? '标题' : '页面';
          story.warnings.push({ severity: 'warning', code: 'kind' in item ? 'preview.godot.title.spine' : 'preview.godot.page.spine', assetId: item.assetId,
            message: target + '骨骼动画无法播放，已跳过动画。' + (error instanceof Error ? error.message : String(error)) });
        }
      }
      const preparedBook = videos.length ? resolveGodotLineTiming(story.book, assets) : story.book;
      const quickSave = releaseId ? { signature: createHash('sha256').update(JSON.stringify([releaseId, { ...preparedBook, dataTables: undefined }, mediaHash.digest('hex')])).digest('hex') }
        : userData ? godotQuickSave(userData, directory, project.id, preparedBook, mediaHash.digest('hex')) : undefined;
      const staged = embedded ? book + '.pending' : book;
      await fs.writeFile(staged, JSON.stringify({ ...preparedBook, title, pageSpines, quickSave, assets: Object.fromEntries(assets) }), { flag: 'wx', signal });
      if (embedded) {
        signal.throwIfAborted();
        await fs.rename(staged, book);
      }
      media = copies;
    }
    return diagnostics;
  }
  return { root, book, player, prepare, dispose, get media() { return media; } };
}

export type GodotSession = Awaited<ReturnType<typeof createGodotSession>>;
