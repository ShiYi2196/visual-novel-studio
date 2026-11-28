import assert from 'node:assert/strict';
import test from 'node:test';
import { applyHungryLambGallery } from '../scripts/lib/hungry-lamb-gallery';
import type { HungryLambAssetLoader } from '../scripts/lib/hungry-lamb-source';
import { galleryEntries } from '../src/core/gallery';
import { galleryLayout } from '../src/core/gallery-layout';
import { galleryPreviewAction } from '../src/core/gallery-preview';
import { createProject, type Asset, type Project, type UiComponent } from '../src/core/model';
import { musicCollectionLayout, musicCollectionView } from '../src/core/music-preview';

function fixture() {
  const project = createProject('鉴赏测试');
  project.width = 1920; project.height = 1080;
  const sources = new Map<string, Asset>();
  const load: HungryLambAssetLoader = async (root, relative, category) => {
    const key = `${root}/${relative}`, existing = sources.get(key);
    if (existing) return existing;
    const id = `source_${sources.size}`, kind = category === 'font' ? 'font' : category === 'sound' ? 'audio' : 'image';
    const asset: Asset = { id, kind, category, name: relative, path: `assets/${id}.${relative.split('.').at(-1)}` };
    sources.set(key, asset); project.assets.push(asset);
    return asset;
  };
  return { project, sources, load };
}

function component(project: Project, id: string) {
  const found = project.ui.components.find(part => part.id === id);
  assert.ok(found, id);
  return found;
}

function pixels(project: Project, part: UiComponent) {
  return [part.x * project.width, part.y * project.height, part.width * project.width, part.height * project.height].map(Math.round);
}

test('驻足回想只提供两个原作页签、制作名单与返回，简中素材和目标热区相符', async () => {
  const { project, load, sources } = fixture();
  await applyHungryLambGallery(project, load);
  for (const [page, prefix, active] of [['gallery', 'hl_gallery', 'gallery'], ['musicRoom', 'hl_music', 'music']] as const) {
    const controls = project.ui.components.filter(part => part.page === page);
    assert.equal(project.ui.pages?.[page]?.layout, 'custom');
    assert.deepEqual(controls.filter(part => part.kind === 'button').map(part => part.action), ['staff', 'gallery', 'music', 'return']);
    const title = component(project, `${prefix}_title`), staff = component(project, `${prefix}_staff`);
    assert.deepEqual(pixels(project, component(project, `${prefix}_background`)), [0, 0, 1920, 1080]);
    assert.deepEqual(pixels(project, title), [0, 56, 475, 141]);
    assert.equal(title.assetId, sources.get(`sprites/Gallery/extra_title_${active}_1.png`)?.id);
    assert.equal(title.text, page === 'gallery' ? '画像鉴赏' : '乐曲鉴赏');
    assert.deepEqual(pixels(project, staff), [1539, 119, 266, 46]);
    assert.equal(staff.text, '制作名单'); assert.equal(staff.disabled, undefined);
    for (const [index, key] of (['gallery', 'music', 'back'] as const).entries()) {
      const tab = component(project, `${prefix}_${key}`);
      assert.deepEqual(pixels(project, tab), [1317 + 201 * index, 923, 201, 73]);
      assert.equal(!!tab.disabled, key === active);
      assert.equal(tab.skin?.idle, sources.get(`sprites/Gallery/extra_button_${key}_normal_1.png`)?.id);
      assert.equal(tab.skin?.disabled, sources.get(`sprites/Gallery/extra_button_${key}_click_1.png`)?.id);
      assert.equal(tab.clickSoundId, sources.get('project/Assets/AudioClip/点击1.ogg')?.id);
      assert.equal(tab.hoverSoundId, sources.get('project/Assets/AudioClip/鼠标滑动.ogg')?.id);
    }
  }
});

test('四列错排按作者所选作品画面解锁、翻页和关闭，从不将皮肤作为鉴赏内容', async () => {
  const { project, load } = fixture(); await applyHungryLambGallery(project, load);
  const gallery = component(project, 'hl_gallery_items'), layout = galleryLayout(project, gallery);
  assert.deepEqual(galleryEntries(project, gallery), []);
  const cells = layout.cells.map(rect => pixels(project, { ...gallery, x: gallery.x + rect.x * gallery.width, y: gallery.y + rect.y * gallery.height,
    width: rect.width * gallery.width, height: rect.height * gallery.height }));
  assert.deepEqual(cells, [[25, 322, 401, 226], [468, 322, 401, 226], [911, 322, 401, 226], [1354, 322, 401, 226],
    [180, 601, 401, 226], [623, 601, 401, 226], [1066, 601, 401, 226], [1509, 601, 401, 226]]);
  assert.ok(gallery.list?.lockedAssetId); assert.equal(gallery.list.lockedRect, undefined); assert.equal(gallery.list.showLabels, false);
  const images: Asset[] = Array.from({ length: 9 }, (_, index) => ({ id: `illustration_${index}`, kind: 'image', category: 'scene', name: `本作品画面 ${index}`, path: `assets/scene_${index}.png` }));
  project.assets.push(...images); gallery.list.assetIds = images.map(asset => asset.id);
  assert.deepEqual(galleryEntries(project, gallery).map(entry => entry.id), gallery.list.assetIds);
  const id = images.at(-1)!.id, second = galleryPreviewAction(project, gallery, { pages: {} }, { action: 'page', page: 1 });
  assert.deepEqual(second.pages, { [gallery.id]: 1 });
  assert.equal(galleryPreviewAction(project, gallery, second, { action: 'open', groupId: id }, []), second);
  const opened = galleryPreviewAction(project, gallery, second, { action: 'open', groupId: id }, [id]);
  assert.deepEqual(opened.detail, { componentId: gallery.id, groupId: id, name: images.at(-1)!.name, assetIds: [id], index: 0, fit: 'contain', endAction: 'close', showControls: false });
  assert.deepEqual(galleryPreviewAction(project, gallery, opened, { action: 'next' }, [id]), second);
});

test('乐曲鉴赏每页两列六行，只自动列出作品实际用作配乐的音轨，保留已听解锁', async () => {
  const { project, load } = fixture(); await applyHungryLambGallery(project, load);
  const music = component(project, 'hl_music_items'), layout = musicCollectionLayout(project, music);
  assert.deepEqual([layout.columns, layout.rows, layout.cellW, layout.cellH, layout.gapX, layout.gapY], [2, 6, 632, 109, 106, 13]);
  assert.equal(music.list?.assetIds, undefined);
  assert.deepEqual(musicCollectionView(project, music).entries, []);
  const track: Asset = { id: 'our_track', name: '本作品配乐', kind: 'audio', category: 'bgm', path: 'assets/our_track.ogg' };
  project.assets.push(track); project.scenes[0].entryActions = [{ kind: 'music', assetId: track.id, loop: true, fade: 0 }];
  assert.deepEqual(musicCollectionView(project, music, 0, []).entries, [{ ...track, unlocked: false }]);
  assert.deepEqual(musicCollectionView(project, music, 0, [track.id]).entries, [{ ...track, unlocked: true }]);
});

test('即使最后一张乐曲素材缺失也不替换既有的任何一个鉴赏页面', async () => {
  const { project, load } = fixture();
  const old: UiComponent = { id: 'old_gallery', page: 'gallery', kind: 'text', text: '旧页面', x: 0, y: 0, width: 1, height: 1 };
  project.ui.components.push(old); project.ui.pages = { gallery: { layout: 'custom' }, musicRoom: { layout: 'native' } };
  const before = structuredClone(project.ui);
  await assert.rejects(applyHungryLambGallery(project, (root, relative, category) => {
    if (relative.endsWith('extra_data_music_button_nodata.png')) throw new Error('缺少锁定皮肤');
    return load(root, relative, category);
  }), /缺少锁定皮肤/);
  assert.deepEqual(project.ui, before);
});
