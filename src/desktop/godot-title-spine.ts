import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { AnimationState, AnimationStateData, AtlasAttachmentLoader, BlendMode, ClippingAttachment, MeshAttachment, Physics,
  RegionAttachment, Skeleton, SkeletonClipping, SkeletonJson, TextureAtlas, TextureAtlasRegion } from '@esotericsoftware/spine-webgl';
import type { Project } from '../core/model';
import { spinePlacement } from '../core/spine';
import { uiSpineSpeedProblem } from '../core/ui-spine';
import type { GodotUiLayer } from '../runtime/godot-ui-page';
import { GodotSpineCache, type SpineFrame } from './godot-spine-cache';
import { serveProjectAsset } from './project-asset-response';

export { GodotSpineCache };

export const maxTitleSpineBytes = 64 * 1024 * 1024;

function sample(skeleton: Skeleton, atlas: TextureAtlas, placement: ReturnType<typeof spinePlacement>) {
  const clipper = new SkeletonClipping();
  const batches: { page: number; vertices: number[]; indices: number[] }[] = [];
  const angle = placement.rotation * Math.PI / 180, cosine = Math.cos(angle), sine = Math.sin(angle);
  for (const slot of skeleton.drawOrder) {
    const part = slot.getAttachment();
    if (slot.bone.active && part instanceof ClippingAttachment) { clipper.clipStart(slot, part); continue; }
    if (slot.bone.active && slot.color.a && (part instanceof MeshAttachment || part instanceof RegionAttachment)) {
      if (slot.data.blendMode !== BlendMode.Normal || slot.darkColor) throw new Error('暂不支持该混合模式。');
      const count = part instanceof MeshAttachment ? part.worldVerticesLength : 8;
      if (count > 100_000) throw new Error('单个骨骼网格过大。');
      const world = new Float32Array(count);
      if (part instanceof MeshAttachment) part.computeWorldVertices(slot, 0, count, world, 0, 2);
      else part.computeWorldVertices(slot, world, 0, 2);
      const page = part.region instanceof TextureAtlasRegion ? atlas.pages.indexOf(part.region.page) : -1;
      if (page < 0) throw new Error('骨骼图集缺少对应的贴图。');
      const triangles = part instanceof MeshAttachment ? part.triangles : [0, 1, 2, 2, 3, 0];
      const clipped = clipper.isClipping();
      if (clipped) clipper.clipTrianglesUnpacked(world, triangles, triangles.length, part.uvs);
      const points = clipped ? clipper.clippedVertices : world, uvs = clipped ? clipper.clippedUVs : part.uvs;
      const indices = clipped ? clipper.clippedTriangles : triangles;
      if (indices.length) {
        let batch = batches.at(-1);
        if (!batch || batch.page !== page) { batch = { page, vertices: [], indices: [] }; batches.push(batch); }
        const offset = batch.vertices.length / 8;
        const tint = slot.color, color = part.color;
        for (let index = 0; index < points.length; index += 2) {
          const horizontal = points[index] * placement.scaleX, vertical = -points[index + 1] * placement.scaleY;
          batch.vertices.push(placement.x + horizontal * cosine - vertical * sine, placement.y + horizontal * sine + vertical * cosine,
            uvs[index], uvs[index + 1], tint.r * color.r, tint.g * color.g, tint.b * color.b, tint.a * color.a);
        }
        for (const index of indices) batch.indices.push(offset + index);
      }
    }
    clipper.clipEndWithSlot(slot);
  }
  return batches;
}

type SpineSource = Pick<GodotUiLayer, 'assetId' | 'spine'> & { frame: { width: number; height: number } };

export async function prepareTitleSpine(project: Project, directory: string, item: SpineSource, root: string, serial: number,
  signal: AbortSignal, cache?: GodotSpineCache) {
  signal.throwIfAborted();
  const asset = project.assets.find(candidate => candidate.id === item.assetId);
  if (asset?.kind !== 'spine' || !asset.spine) throw new Error('找不到骨骼素材。');
  const settings = { ...item.spine }, speed = settings.speed ?? 1;
  if (uiSpineSpeedProblem(speed)) throw new Error('骨骼播放速度无效。');
  cache?.select(project.id, directory);
  const generation = cache?.generation;
  const read = async (file: string) => {
    const response = await serveProjectAsset(project, directory, asset, file, new Request('studio-asset://godot/spine', { signal }));
    if (!response.ok || Number(response.headers.get('content-length')) > maxTitleSpineBytes) {
      await response.body?.cancel();
      throw new Error('无法读取骨骼文件或文件过大。');
    }
    return Buffer.from(await response.arrayBuffer());
  };
  const atlasBytes = await read(asset.spine.atlasPath);
  const atlas = new TextureAtlas(atlasBytes.toString('utf8'));
  const skeletonBytes = await read(asset.path);
  const data = new SkeletonJson(new AtlasAttachmentLoader(atlas)).readSkeletonData(skeletonBytes.toString('utf8').replace(/^\uFEFF/, ''));
  const skeleton = new Skeleton(data), state = new AnimationState(new AnimationStateData(data));
  if (settings.skin) { skeleton.setSkinByName(settings.skin); skeleton.setSlotsToSetupPose(); }
  const motion = settings.animation ?? data.animations[0]?.name;
  const track = motion ? state.setAnimation(0, motion, settings.loop ?? true) : undefined;
  const duration = track && settings.autoplay !== false && speed ? track.animationEnd - track.animationStart : 0;
  const frameCount = Math.max(1, Math.ceil(duration * 24));
  if (frameCount > 720 || atlas.pages.length > 8) throw new Error('骨骼动画超过 30 秒或图集过大。');
  const { width, height } = item.frame;
  const placement = spinePlacement(asset, settings, width, height);
  const key = cache && createHash('sha256').update(JSON.stringify([
    atlasBytes.length, skeletonBytes.length, asset.id, asset.path, asset.width, asset.height, asset.spine, settings, width, height,
  ])).update(atlasBytes).update(skeletonBytes).digest('hex');
  const resize = settings.fit === 'manual'
    ? { width, height, originX: settings.originX ?? 0.5, originY: settings.originY ?? 0.5 }
    : { width, height, boundsWidth: asset.spine.bounds.width, boundsHeight: asset.spine.bounds.height };
  const prefix = path.join(root, `title-${serial}`).replaceAll('\\', '/');
  const textures: string[] = [];
  for (const page of atlas.pages) {
    const entry = asset.spine.pages.find(image => image.name === page.name);
    if (!entry || !/\.(png|webp|jpg|jpeg)$/i.test(entry.path)) throw new Error('骨骼图集图片不可用。');
    const file = `${prefix}-${textures.length}${path.extname(entry.path)}`;
    await fs.writeFile(file, await read(entry.path), { flag: 'wx', signal });
    textures.push(file);
  }
  const file = `${prefix}.vnsmesh`;
  const result = (frames: SpineFrame[]) => ({ file, frames, textures, duration, speed, animation: motion ?? '', loop: settings.loop ?? true, resize });
  if (cache && key && cache.generation === generation) {
    const cached = await cache.restore(key, file, signal);
    if (cached) return result(cached);
  }
  const frames: SpineFrame[] = [], chunks: Buffer[] = [];
  let offset = 0;
  for (let frame = 0; frame < frameCount; frame++) {
    if (frame % 12 === 0) await new Promise<void>(resolve => setImmediate(resolve));
    signal.throwIfAborted();
    const delta = frame ? duration / frameCount : 0;
    state.update(delta); state.apply(skeleton); skeleton.update(delta); skeleton.updateWorldTransform(Physics.update);
    const batches = sample(skeleton, atlas, placement);
    frames.push(batches.map(batch => {
      const points = Buffer.from(Float32Array.from(batch.vertices).buffer), indices = Buffer.from(Int32Array.from(batch.indices).buffer);
      const record = { page: batch.page, offset, vertices: points.length, indices: indices.length };
      offset += points.length + indices.length;
      if (offset > maxTitleSpineBytes) throw new Error('骨骼动画采样数据超过 64 MB。');
      chunks.push(points, indices);
      return record;
    }));
  }
  const mesh = Buffer.concat(chunks);
  await fs.writeFile(file, mesh, { flag: 'wx', signal });
  signal.throwIfAborted();
  if (cache && key && cache.generation === generation) cache.remember(key, mesh, frames);
  return result(frames);
}
