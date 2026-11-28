import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject } from '../src/core/model';
import { libraryListing } from '../src/renderer/performance-library-model';

function fixture() {
  const project = createProject('素材分类');
  project.assets = [
    { kind: 'audio', id: 'score', name: 'Coast theme', path: 'score.wav' },
    { kind: 'image', id: 'poster', name: 'Coast 海报', path: 'poster.png' },
    { kind: 'video', id: 'clip', name: 'Coast 视频', path: 'clip.webm' },
    { kind: 'audio', id: 'voice', name: 'Coast 旁白', path: 'voice.wav' },
    { kind: 'font', id: 'font', name: 'Coast font', path: 'font.ttf' },
  ];
  project.contentBrowser = { folders: [{ id: 'shots', name: '镜头' }, { id: 'take', name: '实拍', parentId: 'shots' }, { id: 'sound', name: '原声' }, { id: 'spare', name: '预留' }],
    assignments: { 'asset:clip': 'take', 'asset:voice': 'sound' }, favorites: [] };
  return project;
}

test('全部素材包括嵌套分类中的文件且不重复；进入目录后只列直属素材，保留空目录', () => {
  const project = fixture();
  const root = libraryListing(project, 'media', undefined, '', 'all', false);
  assert.deepEqual(root.assets.map(asset => asset.id), ['poster', 'clip', 'score', 'voice']);
  assert.deepEqual(root.visibleFolders.map(folder => folder.id), ['shots', 'sound', 'spare']);
  const sub = libraryListing(project, 'media', 'take', '', 'all', false);
  assert.deepEqual(sub.assets.map(asset => asset.id), ['clip']);
  assert.deepEqual(sub.trail.map(folder => folder.name), ['镜头', '实拍']);
  const parent = libraryListing(project, 'media', 'shots', '', 'all', false);
  assert.deepEqual(parent.assets, []); assert.deepEqual(parent.visibleFolders.map(folder => folder.id), ['take']);
});

test('名称搜索包含子目录、不越过当前目录，搜索无结果时不再误计被隐藏的文件夹', () => {
  const project = fixture();
  assert.deepEqual(libraryListing(project, 'media', undefined, ' cOaSt ', 'all', false).assets.map(asset => asset.id), ['poster', 'clip', 'score', 'voice']);
  assert.deepEqual(libraryListing(project, 'media', 'shots', 'COAST', 'all', false).assets.map(asset => asset.id), ['clip']);
  const empty = libraryListing(project, 'media', undefined, '无匹配项', 'all', false);
  assert.deepEqual(empty.visibleFolders, []); assert.deepEqual(empty.assets, []);
});

test('媒体筛选只列含该类型的文件夹，与查询共同生效且不修改作品', () => {
  const project = fixture(), before = JSON.stringify(project);
  const filtered = libraryListing(project, 'media', undefined, '', 'video', false);
  assert.deepEqual(filtered.assets.map(asset => asset.id), ['clip']); assert.deepEqual(filtered.visibleFolders.map(folder => folder.id), ['shots']);
  const audio = libraryListing(project, 'media', undefined, 'coa', 'audio', false);
  assert.deepEqual(audio.assets.map(asset => asset.id), ['score', 'voice']); assert.equal(JSON.stringify(project), before);
});

test('组内仅展示可放入的视觉资源，不列音频、调用容器或当前组合自身', () => {
  const project = fixture();
  const current = Object.assign(createBlueprintGraph('effect', '当前画面组合'), { visualComposition: true });
  const visual = Object.assign(createBlueprintGraph('effect', '其他画面组合'), { visualComposition: true });
  const container = Object.assign(createBlueprintGraph('effect', '时间轴容器'), { compositionContainer: true });
  project.blueprints = [current, visual, container];
  const shots = libraryListing(project, 'media', undefined, 'coast', 'all', true);
  assert.deepEqual(shots.assets.map(asset => asset.kind), ['image', 'video']);
  assert.deepEqual(libraryListing(project, 'compositions', undefined, '', 'all', true, current.id).resources, [visual]);
  assert.deepEqual(libraryListing(project, 'compositions', undefined, '', 'all', false, current.id).resources, [visual, container]);
});
