import { promises as fs } from 'node:fs';
import path from 'node:path';
import { AtlasAttachmentLoader, MeshAttachment, MixBlend, MixDirection, Physics, Skeleton, SkeletonJson, TextureAtlas } from '@esotericsoftware/spine-webgl';
import { PNG } from 'pngjs';
import { z } from 'zod';
import { containedPath } from '../../src/desktop/project-store';

export const hungryLambCoverSources = ['Assets/TextAsset/CG.json', 'Assets/TextAsset/CG.atlas.txt', 'Assets/Texture2D/CG.png', 'Assets/Material/CG_Material.mat'] as const;
export const hungryLambCoverFile = 'title-actors.json';
export const hungryLambCoverPlacement = { fit: 'manual', originX: .5, originY: 1, scale: .3 } as const;

const optionalNumber = z.number().optional();
const name = z.string().min(1);
const timeKey = { time: z.number().nonnegative().optional(), curve: z.union([z.number(), z.literal('stepped')]).optional(), c2: optionalNumber, c3: optionalNumber, c4: optionalNumber };
const rotationKey = z.strictObject({ ...timeKey, angle: optionalNumber });
const axisKey = z.strictObject({ ...timeKey, x: optionalNumber, y: optionalNumber });
const deformKey = z.strictObject({ ...timeKey, vertices: z.array(z.number()).optional(), offset: z.int().nonnegative().optional() });
const mesh = z.strictObject({ type: z.literal('mesh'), uvs: z.array(z.number()), triangles: z.array(z.int().nonnegative()), vertices: z.array(z.number()),
  hull: z.int().nonnegative(), edges: z.array(z.int().nonnegative()).optional(), width: z.number().positive(), height: z.number().positive() });
const boneTimelines = z.strictObject({ rotate: z.array(rotationKey).min(1).optional(), translate: z.array(axisKey).min(1).optional(), scale: z.array(axisKey).min(1).optional() });
const coverSource = z.strictObject({
  skeleton: z.object({ spine: z.literal('3.8.99'), x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() }),
  bones: z.array(z.strictObject({ name, parent: name.optional(), x: optionalNumber, y: optionalNumber, length: optionalNumber, rotation: optionalNumber,
    scaleX: optionalNumber, scaleY: optionalNumber, color: z.string().optional(), transform: z.enum(['normal', 'noRotationOrReflection']).optional() })).min(1),
  ik: z.array(z.strictObject({ name, order: z.int().nonnegative().optional(), bones: z.array(name).min(1).max(2), target: name, bendPositive: z.boolean().optional() })).optional(),
  slots: z.array(z.strictObject({ name, bone: name, attachment: name.optional() })).min(1),
  skins: z.array(z.strictObject({ name, attachments: z.record(name, z.record(name, mesh)) })).min(1),
  animations: z.object({ idle: z.strictObject({ bones: z.record(name, boneTimelines), deform: z.record(name, z.record(name, z.record(name, z.array(deformKey).min(1)))) }) }),
});

type LegacyKey = z.infer<typeof rotationKey> & z.infer<typeof axisKey> & z.infer<typeof deformKey>;

function convertKeys(keys: LegacyKey[], kind: 'rotate' | 'translate' | 'scale' | 'deform') {
  const values = (key: LegacyKey) => kind === 'rotate' ? [key.angle ?? 0] : [key.x ?? (kind === 'scale' ? 1 : 0), key.y ?? (kind === 'scale' ? 1 : 0)];
  return keys.map((key, index) => {
    const { time = 0, offset, vertices } = key, next = keys[index + 1];
    const current = values(key), target = next ? values(next) : current;
    const fields = kind === 'rotate' ? { value: current[0] } : kind === 'deform' ? { offset, vertices } : { x: current[0], y: current[1] };
    if (!next) return { time, ...fields };
    const duration = (next.time ?? 0) - time;
    if (duration <= 0 || kind === 'rotate' && Math.abs(target[0] - current[0]) >= 180) throw new Error('标题待机包含不受支持的关键帧顺序或跨圈旋转。');
    if (key.curve === undefined || key.curve === 'stepped') return { time, ...fields, curve: key.curve };
    const firstTime = time + duration * key.curve, secondTime = time + duration * (key.c3 ?? 1);
    const firstMix = key.c2 ?? 0, secondMix = key.c4 ?? 1;
    const curve = kind === 'deform' ? [firstTime, firstMix, secondTime, secondMix] : current.flatMap((value, axis) => {
      const change = target[axis] - value;
      return [firstTime, value + change * firstMix, secondTime, value + change * secondMix];
    });
    return { time, ...fields, curve };
  });
}

export function convertHungryLambIdle(input: unknown) {
  const parsed = coverSource.safeParse(input);
  if (!parsed.success) throw new Error(`仅支持原作 CG 3.8.99 / idle 的骨骼、网格和曲线：${parsed.error.issues[0].path.join(' / ')}。`);
  const { skeleton, bones, slots, skins, ik, animations: { idle } } = parsed.data;
  const tracks = Object.fromEntries(Object.entries(idle.bones).map(([bone, motion]) => [bone, {
    ...(motion.rotate && { rotate: convertKeys(motion.rotate, 'rotate') }), ...(motion.translate && { translate: convertKeys(motion.translate, 'translate') }),
    ...(motion.scale && { scale: convertKeys(motion.scale, 'scale') }),
  }]));
  const attachments = Object.fromEntries(Object.entries(idle.deform).map(([skin, bySlot]) => [skin,
    Object.fromEntries(Object.entries(bySlot).map(([slot, byMesh]) => [slot,
      Object.fromEntries(Object.entries(byMesh).map(([attachment, keys]) => [attachment, { deform: convertKeys(keys, 'deform') }]))])),
  ]));
  return { skeleton: { ...skeleton, spine: '4.2.0' }, bones: bones.map(({ transform, ...bone }) => ({ ...bone, ...(transform && { inherit: transform }) })),
    slots, skins, ...(ik && { ik }), animations: { idle: { bones: tracks, attachments } } };
}

const width = 1920, height = 1080;

function drawCover(skeleton: Skeleton, texture: PNG) {
  const output = new PNG({ width, height });
  const drawn = new Uint16Array(width * height);
  let layer = 0;
  for (const slot of skeleton.drawOrder) {
    const mesh = slot.getAttachment();
    if (!mesh) continue;
    if (!(mesh instanceof MeshAttachment)) throw new Error('原版标题中出现未识别的绘制单元。');
    layer++;
    const positions = new Float32Array(mesh.worldVerticesLength);
    mesh.computeWorldVertices(slot, 0, positions.length, positions, 0, 2);
    // Title/BG/Spine uses a bottom-center pivot, .3 local scale, and .01 * 100 canvas units.
    for (let index = 0; index < positions.length; index += 2) {
      positions[index] = width * hungryLambCoverPlacement.originX + positions[index] * hungryLambCoverPlacement.scale;
      positions[index + 1] = height * hungryLambCoverPlacement.originY - positions[index + 1] * hungryLambCoverPlacement.scale;
    }
    const { uvs, triangles } = mesh;
    for (let index = 0; index < triangles.length; index += 3) {
      const first = triangles[index] * 2, second = triangles[index + 1] * 2, third = triangles[index + 2] * 2;
      const left = positions[first], top = positions[first + 1];
      const ax = positions[second] - left, ay = positions[second + 1] - top;
      const bx = positions[third] - left, by = positions[third + 1] - top;
      const area = ax * by - ay * bx;
      if (Math.abs(area) < .0001) continue;
      const minX = Math.max(0, Math.floor(left + Math.min(0, ax, bx))), maxX = Math.min(width, Math.ceil(left + Math.max(0, ax, bx)));
      const minY = Math.max(0, Math.floor(top + Math.min(0, ay, by))), maxY = Math.min(height, Math.ceil(top + Math.max(0, ay, by)));
      for (let row = minY; row < maxY; row++) for (let column = minX; column < maxX; column++) {
        const destination = row * width + column;
        if (drawn[destination] === layer) continue;
        const dx = column + .5 - left, dy = row + .5 - top;
        const mixA = (dx * by - dy * bx) / area, mixB = (ax * dy - ay * dx) / area, mixBase = 1 - mixA - mixB;
        if (Math.min(mixA, mixB, mixBase) < -.000001) continue;
        const texX = Math.max(0, Math.min(texture.width - 1, (uvs[first] * mixBase + uvs[second] * mixA + uvs[third] * mixB) * texture.width - .5));
        const texY = Math.max(0, Math.min(texture.height - 1, (uvs[first + 1] * mixBase + uvs[second + 1] * mixA + uvs[third + 1] * mixB) * texture.height - .5));
        const sampleX = Math.floor(texX), sampleY = Math.floor(texY), fractionX = texX - sampleX, fractionY = texY - sampleY;
        const topLeft = (sampleY * texture.width + sampleX) * 4, nextX = sampleX + 1 < texture.width ? 4 : 0, nextY = sampleY + 1 < texture.height ? texture.width * 4 : 0;
        const pixel = destination * 4;
        const sample = (channel: number) => (1 - fractionY) * ((1 - fractionX) * texture.data[topLeft + channel] + fractionX * texture.data[topLeft + nextX + channel]) +
          fractionY * ((1 - fractionX) * texture.data[topLeft + nextY + channel] + fractionX * texture.data[topLeft + nextX + nextY + channel]);
        const alpha = sample(3);
        if (alpha <= 0) continue;
        const behind = 1 - alpha / 255;
        for (let channel = 0; channel < 3; channel++) output.data[pixel + channel] = Math.min(255, Math.round(sample(channel) + output.data[pixel + channel] * behind));
        output.data[pixel + 3] = Math.min(255, Math.round(alpha + output.data[pixel + 3] * behind));
        drawn[destination] = layer;
      }
    }
  }
  for (let index = 0; index < output.data.length; index += 4) {
    const alpha = output.data[index + 3];
    if (!alpha || alpha === 255) continue;
    for (let channel = 0; channel < 3; channel++) output.data[index + channel] = Math.min(255, Math.round(output.data[index + channel] * 255 / alpha));
  }
  return output;
}

async function coverFiles(exportRoot: string) {
  const root = await fs.realpath(exportRoot);
  const paths = await Promise.all(hungryLambCoverSources.map(async relative => {
    const file = await fs.realpath(containedPath(root, relative));
    return containedPath(root, path.relative(root, file));
  }));
  const [source, originalAtlas, bytes, material] = await Promise.all([fs.readFile(paths[0], 'utf8'), fs.readFile(paths[1], 'utf8'), fs.readFile(paths[2]), fs.readFile(paths[3], 'utf8')]);
  if (!/^\s*_StraightAlphaInput: 0\s*$/m.test(material) || /^\s*pma:/m.test(originalAtlas)) throw new Error('原作标题材质的预乘透明度配置与图集不符。');
  const atlasText = originalAtlas.trimStart().replace(/^CG\.png\r?\n/, 'CG.png\npma: true\n');
  const atlas = new TextureAtlas(atlasText), page = atlas.pages[0];
  if (atlas.pages.length !== 1 || page.name !== 'CG.png' || !page.pma || bytes.length < 24 || bytes.toString('ascii', 12, 16) !== 'IHDR'
    || page.width !== bytes.readUInt32BE(16) || page.height !== bytes.readUInt32BE(20)) throw new Error('原版封面人物图集与配置不匹配。');
  return { rig: convertHungryLambIdle(JSON.parse(source)), atlasText, atlas, bytes };
}

export async function renderHungryLambCover(exportRoot: string, seconds = 0): Promise<PNG> {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error('标题采样时间需要非负的有限秒数。');
  const { rig, atlas, bytes } = await coverFiles(exportRoot);
  const data = new SkeletonJson(new AtlasAttachmentLoader(atlas)).readSkeletonData(rig), skeleton = new Skeleton(data);
  data.animations[0].apply(skeleton, -1, seconds, true, [], 1, MixBlend.setup, MixDirection.mixIn);
  skeleton.updateWorldTransform(Physics.none);
  return drawCover(skeleton, PNG.sync.read(bytes));
}

export async function prepareHungryLambCover(exportRoot: string, workingDirectory: string): Promise<string> {
  const { rig, atlasText, bytes } = await coverFiles(exportRoot);
  const filename = path.join(workingDirectory, hungryLambCoverFile);
  await fs.mkdir(workingDirectory, { recursive: true });
  await fs.writeFile(path.join(workingDirectory, 'title-actors.atlas'), atlasText, { flag: 'wx' });
  await fs.writeFile(path.join(workingDirectory, 'CG.png'), bytes, { flag: 'wx' });
  await fs.writeFile(filename, JSON.stringify(rig), { flag: 'wx' });
  return filename;
}
