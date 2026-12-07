import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { AtlasAttachmentLoader, MeshAttachment, MixBlend, MixDirection, Physics, Skeleton, SkeletonJson, TextureAtlas, type SkeletonData } from '@esotericsoftware/spine-webgl';
import { PNG } from 'pngjs';
import { assetFiles, createProject, type Asset, type UiComponent } from '../src/core/model';
import { spinePlacement } from '../src/core/spine';
import { convertHungryLambIdle, hungryLambCoverFile, hungryLambCoverPlacement, hungryLambCoverSources, prepareHungryLambCover } from '../scripts/lib/hungry-lamb-cover';
import { hungryLambAssetLoader, type HungryLambAssetLoader } from '../scripts/lib/hungry-lamb-source';
import { applyHungryLambTitle } from '../scripts/lib/hungry-lamb-title';
import { samplePageAudio } from '../scripts/lib/sample-audio-source';

function sourceFixture() {
  const sources = new Map<string, Asset>();
  const load: HungryLambAssetLoader = async (root, relative, category) => {
    const asset: Asset = { id: `sample_${sources.size}`, name: relative, category, path: `assets/${relative.split('/').at(-1)}`,
      kind: category === 'sound' || category === 'bgm' ? 'audio' : category === 'font' ? 'font' : 'image' };
    if (category === 'spine') {
      asset.kind = 'spine';
      asset.spine = { version: '4.2.0', atlasPath: 'assets/rig.atlas', pages: [{ name: 'page.png', path: 'assets/page.png', width: 4, height: 4 }],
        bounds: { x: -5, y: 0, width: 10, height: 20 }, skins: ['default'], animations: [{ name: 'idle', duration: 4 }] };
    }
    sources.set(`${root}/${relative}`, asset);
    return asset;
  };
  return { sources, load };
}

test('本机标题把城镇、人物、书法分层且六个真实图像按钮保留各自的位置、动作和反馈', async () => {
  const project = createProject('标题对照');
  const untouched: UiComponent = { id: 'mine', page: 'say', kind: 'text', text: '', x: 0, y: 0, width: 1, height: 1 };
  project.ui.components.push(untouched);
  const story = structuredClone(project.nodes);
  const { sources, load } = sourceFixture();
  await applyHungryLambTitle(project, async (...args) => { const asset = await load(...args); project.assets.push(asset); return asset; });
  const controls = project.ui.components.filter(component => component.page === 'main');
  const asset = (name: string) => { const source = sources.get(name); assert.ok(source, name); return source.id; };
  const titleSprite = (name: string) => asset(`sprites/Title/${name}.png`);
  assert.deepEqual(controls.slice(0, 3).map(control => control.assetId), [titleSprite('封面'), asset('cover/title-actors.json'), titleSprite('title_logo')]);
  const actors = controls[1];
  assert.deepEqual([actors.kind, actors.x, actors.y, actors.width, actors.height], ['spine', 0, 0, 1, 1]);
  assert.deepEqual(actors.spine, { fit: 'manual', originX: .5, originY: 1, scale: .3, animation: 'idle', autoplay: true, loop: true, speed: 1 });
  assert.deepEqual(spinePlacement(sources.get('cover/title-actors.json')!, actors.spine!, 1920, 1080), { x: 960, y: 1080, scaleX: .3, scaleY: .3, rotation: 0 });
  const town = controls[0];
  assert.deepEqual([town.x * 1920, town.y * 1080, town.width * 1920, town.height * 1080], [-120, 0, 2160, 1080]);
  assert.equal(town.style?.imageFit, 'stretch');
  assert.equal(sources.has('sprites/Title/title_bg_shadow.png'), false);
  assert.equal(samplePageAudio(project)?.assetId, asset('project/Assets/AudioClip/明末千里行.ogg'));
  for (const [index, [action, name, sprite, suffix, left, top]] of ([
    ['start', '从头开始', 'start', '_1', 193, 576], ['load', '继续旅途', 'continue', '', 193, 670],
    ['flowchart', '思绪整理', 'load', '_1', 193, 764], ['gallery', '驻足回想', 'extra', '_1', 193, 858],
    ['preferences', '设置', 'sys', '', 1706, 994], ['quit', '退出', 'exit', '', 1811, 994],
  ] as const).entries()) {
    const control = controls[index + 3];
    assert.deepEqual([control.kind, control.action, control.name, control.x, control.y], ['button', action, name, left / 1920, top / 1080]);
    assert.ok(control.skin);
    assert.equal(control.skin.idle, titleSprite(`title_button_${sprite}_normal${suffix}`));
    assert.equal(control.skin.hover, titleSprite(`title_button_${sprite}_click${suffix}`));
    assert.equal(control.skin.pressed, control.skin.hover);
    assert.equal(control.skin.hideText, true);
    assert.equal(control.clickSoundId, asset('project/Assets/AudioClip/Click_New.ogg'));
  }
  assert.ok(project.ui.components.includes(untouched));
  assert.deepEqual(project.nodes, story);
});

test('缺失原版人物时拒绝形成缺人标题，保留原先页面', async () => {
  const project = createProject();
  project.ui.pages = { main: { layout: 'native' } };
  const before = structuredClone(project.ui), { load } = sourceFixture();
  await assert.rejects(applyHungryLambTitle(project, async (root, relative, category) => {
    if (root === 'cover') throw new Error('人物动画不可用');
    return load(root, relative, category);
  }), /人物动画不可用/);
  await assert.rejects(applyHungryLambTitle(project, (root, relative, category) => load(root, relative, root === 'cover' ? 'ui' : category)), /idle 骨骼动画/);
  assert.deepEqual(project.ui, before);
});

test('缺少单个按钮的悬停图也必须报告来源，不以占位按钮替换原页', async () => {
  const project = createProject(), before = structuredClone(project.ui), { load } = sourceFixture();
  await assert.rejects(applyHungryLambTitle(project, (root, relative, category) => {
    if (relative === 'Title/title_button_start_click_1.png') throw new Error(`未找到 ${relative}`);
    return load(root, relative, category);
  }), /Title\/title_button_start_click_1\.png/);
  assert.deepEqual(project.ui, before);
});

function syntheticCover() {
  const points = [0, 0, 4, 0, 4, 4, 0, 4];
  const quad = { type: 'mesh', uvs: [0, 0, 1, 0, 1, 1, 0, 1], triangles: [0, 1, 2, 2, 3, 0], vertices: points, hull: 4, width: 4, height: 4 };
  const weighted = { ...quad, vertices: Array.from({ length: 4 }, (_, index) => [1, 1, points[index * 2], points[index * 2 + 1], 1]).flat() };
  const curve = { curve: .2, c2: .8, c3: .8, c4: 1.2 };
  const deform = [{ time: .5, curve: .2, c2: .2, c3: .8, c4: .2 }, { time: 1.5, offset: 2, vertices: [8, -4], curve: 'stepped' }, { time: 2.5 }];
  return { skeleton: { spine: '3.8.99', x: -20, y: -20, width: 40, height: 40, audio: 'C:/private/audio', images: '/private/images' },
    bones: [{ name: 'root', x: 3, y: 1 }, { name: 'carrier', parent: 'root', x: 10, y: 6 }, { name: 'tilt', parent: 'carrier', rotation: 10, transform: 'noRotationOrReflection' }],
    slots: [{ name: 'cloth', bone: 'carrier', attachment: 'tile' }, { name: 'weighted', bone: 'carrier', attachment: 'tile' }],
    skins: [{ name: 'default', attachments: { cloth: { tile: quad }, weighted: { tile: weighted } } }],
    animations: { oldDemo: { events: [{ time: 25 }] }, idle: { bones: {
      carrier: { translate: [{ ...curve }, { time: 2, x: 16, y: -8, curve: 'stepped' }, { time: 3 }, { time: 4 }], scale: [{}, { time: 2, x: 2, y: .5 }, { time: 4 }] },
      tilt: { rotate: [{ ...curve, angle: -30 }, { time: 2, angle: 30 }, { time: 4, angle: -30 }] },
    }, deform: { default: { cloth: { tile: deform }, weighted: { tile: deform } } } } } };
}

const testAtlas = 'CG.png\nsize: 4,4\nfilter: Linear,Linear\ntile\nbounds:0,0,4,4\n';
function readRig(source: unknown, text: string) {
  const reader = new SkeletonJson(new AtlasAttachmentLoader(new TextureAtlas(text)));
  return reader.readSkeletonData(convertHungryLambIdle(source));
}
function atTime(data: SkeletonData, seconds: number) {
  const skeleton = new Skeleton(data);
  data.findAnimation('idle')!.apply(skeleton, -1, seconds, true, [], 1, MixBlend.setup, MixDirection.mixIn);
  skeleton.updateWorldTransform(Physics.none);
  return skeleton;
}
function worldMeshes(skeleton: Skeleton) {
  return skeleton.drawOrder.flatMap(slot => {
    const attachment = slot.getAttachment();
    if (!attachment) return [];
    assert.ok(attachment instanceof MeshAttachment);
    const points = new Float32Array(attachment.worldVerticesLength);
    attachment.computeWorldVertices(slot, 0, points.length, points, 0, 2);
    return [{ name: slot.data.name, points, uvs: attachment.uvs, triangles: attachment.triangles }];
  });
}
const close = (actual: number, expected: number, tolerance = .0001) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} 与 ${expected} 的差超过 ${tolerance}`);

test('3.8 原曲线在两个轴、旋转、缩放上分别插值；稀疏变形、蒙皮网格、阶梯保持和循环均被真实播放器采用', () => {
  const source = syntheticCover(), original = structuredClone(source), converted = convertHungryLambIdle(source), data = readRig(source, testAtlas);
  assert.deepEqual(source, original);
  assert.doesNotMatch(JSON.stringify(converted), /private|oldDemo/);
  assert.equal(converted.bones[2].inherit, 'noRotationOrReflection');
  assert.deepEqual(data.animations.map(animation => [animation.name, animation.duration]), [['idle', 4]]);
  const middle = atTime(data, 1), carrier = middle.findBone('carrier')!, tilt = middle.findBone('tilt')!;
  close(carrier.worldX, 27); close(carrier.worldY, 0); close(carrier.scaleX, 1.5); close(carrier.scaleY, .75); close(tilt.rotation, 32.5);
  const moving = worldMeshes(middle);
  assert.equal(moving.length, 2);
  for (const { points } of moving) { close(points[2], 36.3); close(points[3], -.825); }
  const hold = atTime(data, 2.25);
  close(hold.findBone('carrier')!.worldX, 29);
  close(hold.findSlot('cloth')!.deform[2], 12); close(hold.findSlot('weighted')!.deform[2], 8);
  assert.deepEqual(worldMeshes(atTime(data, 4)), worldMeshes(atTime(data, 0)));
  assert.deepEqual(worldMeshes(atTime(data, 9)), moving);
});

test('遇到未知版本、未转换轨道或方向含糊的旋转即停止，不把首帧充当动画', () => {
  const source = syntheticCover(), idle = source.animations.idle;
  for (const bad of [{ ...source, skeleton: { ...source.skeleton, spine: '3.7' } }, { ...source, animations: { idle: { ...idle, drawOrder: [] } } },
    { ...source, animations: { idle: { ...idle, bones: { carrier: { shear: [{}] } } } } }]) assert.throws(() => convertHungryLambIdle(bad), /仅支持/);
  assert.throws(() => convertHungryLambIdle({ ...source, animations: { idle: { ...idle, bones: { tilt: { rotate: [{ angle: -140 }, { time: 1, angle: 140 }] } } } } }), /跨圈旋转/);
});

test('原曲线作为一项可携带的骨骼素材导入，图集只解除预乘一次，不引入帧图或对外部文件的引用', async () => {
  const parent = await realpath(os.tmpdir()), root = await mkdtemp(path.join(parent, 'vns-lamb-rig-'));
  try {
    const source = path.join(root, 'source'), work = path.join(root, 'work'), destination = path.join(root, 'project');
    const bitmap = new PNG({ width: 4, height: 4 });
    bitmap.data.set([64, 32, 16, 128]);
    const files = [JSON.stringify(syntheticCover()), testAtlas, PNG.sync.write(bitmap), 'Material:\n  m_Floats:\n    _StraightAlphaInput: 0\n'];
    for (const [index, relative] of hungryLambCoverSources.entries()) {
      const target = path.join(source, relative);
      await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, files[index]);
    }
    assert.equal(await prepareHungryLambCover(source, work), path.join(work, hungryLambCoverFile));
    const project = createProject(), { load, sources } = hungryLambAssetLoader(project, source, destination, work);
    const rig = await load('cover', hungryLambCoverFile, 'spine');
    assert.deepEqual(rig.spine?.animations, [{ name: 'idle', duration: 4 }]);
    assert.equal(rig.kind, 'spine'); assert.equal(rig.category, 'spine');
    assert.equal(rig.externalFiles, undefined); assert.equal(rig.externalPath, undefined);
    assert.equal((await load('cover', hungryLambCoverFile, 'spine')).id, rig.id);
    assert.deepEqual(project.assets, [rig]); assert.equal(assetFiles(rig).length, 3);
    assert.deepEqual(rig.spine?.pages.map(page => [page.name, page.sourcePremultipliedAlpha]), [['page_0.png', true]]);
    assert.match(await readFile(path.join(destination, rig.spine!.atlasPath), 'utf8'), /pma:\s*false/);
    const packed = PNG.sync.read(await readFile(path.join(destination, rig.spine!.pages[0].path)));
    assert.deepEqual([...packed.data.subarray(0, 4)], [128, 64, 32, 128]);
    assert.deepEqual([...PNG.sync.read(await readFile(path.join(source, hungryLambCoverSources[2]))).data.subarray(0, 4)], [64, 32, 16, 128]);
    assert.ok(hungryLambCoverSources.every(relative => sources.has(`ExportedProject/${relative}`)));
  } finally {
    assert.equal(path.dirname(await realpath(root)), parent); assert.ok(path.basename(root).startsWith('vns-lamb-rig-'));
    await rm(root, { recursive: true });
  }
});

const referenceRoot = process.env.VNS_HUNGRY_LAMB_REFERENCE_EXPORT;
const reference38 = process.env.VNS_HUNGRY_LAMB_SPINE38_JS;
const readOriginal = async () => {
  assert.ok(referenceRoot, '请指定本机 VNS_HUNGRY_LAMB_REFERENCE_EXPORT');
  const [skeleton, atlas] = await Promise.all(hungryLambCoverSources.slice(0, 2).map(file => readFile(path.join(referenceRoot, file), 'utf8')));
  return { source: JSON.parse(skeleton), atlas };
};

if (referenceRoot) test('本机原始 idle 保留全部骨骼轨道、四条变形轨道、IK、绘制序与整段循环', async () => {
  const { source, atlas } = await readOriginal(), data = readRig(source, atlas), idle = data.findAnimation('idle')!;
  assert.equal(data.bones.length, 104); assert.equal(data.ikConstraints.length, 2); assert.equal(idle.timelines.length, 307); close(idle.duration, 13.3333);
  const initial = atTime(data, 0), middle = atTime(data, 3.9333), loop = atTime(data, idle.duration);
  assert.equal(worldMeshes(initial).length, 18);
  assert.deepEqual(worldMeshes(initial), worldMeshes(loop));
  assert.deepEqual(initial.drawOrder.map(slot => slot.data.name), source.slots.map((slot: { name: string }) => slot.name));
  assert.notDeepEqual(worldMeshes(initial), worldMeshes(middle));
  for (const slotName of ['1', '2', '5', '6']) {
    const slot = middle.findSlot(slotName)!, attachment = slot.getAttachment();
    assert.ok(attachment instanceof MeshAttachment && !attachment.bones);
    const key = source.animations.idle.deform.default[slotName][slotName].find((frame: { time: number }) => frame.time === 3.9333);
    assert.equal(slot.deform.length, key.vertices.length);
    for (const [index, offset] of (key.vertices as number[]).entries()) close(slot.deform[index], attachment.vertices[index] + offset, .005);
  }
});

if (reference38) test('本机原作几何与独立官方 3.8 计算结果逐绘制层、UV 和逐顶点对照', async context => {
  const { source, atlas } = await readOriginal(), bytes = await readFile(reference38);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'f1e0a31b9906e4d4daf2733857d21381ddbbe75adec7f4d83e1cc9b2b070dfc1', '需要官方 3.8 提交 8b4844bd 的原始 spine-ts/build/spine-core.js');
  const data = readRig(source, atlas), duration = data.animations[0].duration;
  const times = [0, .4, 1.03, 1.6667, 3.36, 3.59, 3.9333, 5.8333, 5.96, 6.0333, 6.4, 8.9, 12.1, duration - .02, duration, duration + .4, 2 * duration + 3.93];
  const expected = runInNewContext(bytes.toString('utf8') + `\n(() => {
    const texture = { setFilters() {}, setWraps() {}, getImage() { return {width:2048, height:2048}; } };
    const atlas = new spine.TextureAtlas(atlasText, () => texture);
    const data = new spine.SkeletonJson(new spine.AtlasAttachmentLoader(atlas)).readSkeletonData(source);
    const idle = data.findAnimation('idle');
    return times.map(seconds => {
      const rig = new spine.Skeleton(data);
      idle.apply(rig, -1, seconds, true, [], 1, spine.MixBlend.setup, spine.MixDirection.mixIn);
      rig.updateWorldTransform();
      return rig.drawOrder.flatMap(slot => {
        const mesh = slot.getAttachment(); if (!mesh) return [];
        const points = new Float32Array(mesh.worldVerticesLength);
        mesh.computeWorldVertices(slot, 0, points.length, points, 0, 2);
        return [{name:slot.data.name, points, uvs:mesh.uvs, triangles:mesh.triangles}];
      });
    });
  })()`, { source, atlasText: atlas, times }, { timeout: 10_000 }) as ReturnType<typeof worldMeshes>[];
  let maxPixels = 0, vertexSamples = 0;
  for (const [frame, seconds] of times.entries()) {
    const meshes = worldMeshes(atTime(data, seconds)), original = expected[frame];
    assert.equal(meshes.length, original.length);
    for (const [index, current] of meshes.entries()) {
      const old = original[index];
      assert.equal(current.name, old.name); assert.deepEqual(Array.from(current.triangles), Array.from(old.triangles));
      assert.equal(current.uvs.length, old.uvs.length); assert.equal(current.points.length, old.points.length);
      vertexSamples += current.points.length / 2;
      for (let vertex = 0; vertex < current.uvs.length; vertex++) close(current.uvs[vertex], old.uvs[vertex], .000001);
      for (let vertex = 0; vertex < current.points.length; vertex += 2) maxPixels = Math.max(maxPixels,
        Math.hypot(current.points[vertex] - old.points[vertex], current.points[vertex + 1] - old.points[vertex + 1]) * hungryLambCoverPlacement.scale);
    }
  }
  context.diagnostic(`${times.length} 个时刻，${vertexSamples} 个世界顶点样本，1920×1080 画布最大位移差 ${maxPixels.toFixed(5)} px。`);
  assert.ok(maxPixels < .5, `原作 3.8 与转换后在 1920×1080 画布上最大偏差 ${maxPixels}px`);
});
