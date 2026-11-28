import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type Project } from '../src/core/model';
import { initialStoryDirectoryCollapsed } from '../src/core/story-graph';
import { searchStory, storySearchIndex } from '../src/core/story-search';

function directoryProject(chapterCount: number): Project {
  const project = createProject();
  project.chapters = Array.from({ length: chapterCount }, (_, index) => ({ id: `chapter_${index}`, name: `第${index}章` }));
  project.scenes = project.chapters.map((chapter, index) => ({ id: `scene_${index}`, name: `小节${index}`, chapterId: chapter.id }));
  project.nodes = project.scenes.map((scene, index) => ({ id: `passage_${index}`, name: `段落${index}`, kind: 'passage', sceneId: scene.id, x: 0, y: 0,
    lines: [{ id: `line_${index}`, text: index === chapterCount - 1 ? '远方灯火仍在等待' : '旅人继续向前', actions: [] }] }));
  project.entryId = 'passage_0';
  return project;
}

test('不足50章保持原目录默认全部展开', () => {
  for (const count of [1, 3, 49]) {
    const project = directoryProject(count);
    assert.deepEqual(initialStoryDirectoryCollapsed(project, 'scene_0'), []);
  }
});

test('百章作品默认只展开当前章节，流程视图范围优先于右侧保留预览', () => {
  const project = directoryProject(100);
  const current = initialStoryDirectoryCollapsed(project, 'scene_23');
  assert.equal(current.length, 99);
  assert.equal(current.includes('chapter_23'), false);
  assert.equal(current.includes('chapter_0'), true);
  const scope = initialStoryDirectoryCollapsed(project, 'scene_23', 'chapter_84');
  assert.equal(scope.length, 99);
  assert.equal(scope.includes('chapter_84'), false);
  assert.equal(scope.includes('chapter_23'), true);
});

test('失效目录位置回退到当前小节或故事入口，不修改工程', () => {
  const project = directoryProject(50), before = structuredClone(project);
  assert.equal(initialStoryDirectoryCollapsed(project, 'scene_23', 'missing_chapter').includes('chapter_23'), false);
  assert.equal(initialStoryDirectoryCollapsed(project, 'missing_scene').includes('chapter_0'), false);
  assert.deepEqual(project, before);
  project.entryId = 'missing_node';
  assert.equal(initialStoryDirectoryCollapsed(project, 'missing_scene').includes('chapter_0'), false);
});

test('目录默认折叠不影响全文搜索和原节点、台词标识', () => {
  const project = directoryProject(100), before = structuredClone(project);
  const collapsed = initialStoryDirectoryCollapsed(project, 'scene_0');
  assert.equal(collapsed.includes('chapter_99'), true);
  const result = searchStory(storySearchIndex(project), '远方灯火').entries;
  assert.equal(result.length, 1);
  assert.equal(result[0].nodeId, 'passage_99');
  assert.equal(result[0].lineId, 'line_99');
  assert.equal(result[0].sceneId, 'scene_99');
  assert.deepEqual(project, before);
});
