import test from 'node:test';
import assert from 'node:assert/strict';
import { getBezierPath, Position } from '@xyflow/react';
import { createProject, type PassageNode } from '../src/core/model';
import { projectStoryGraph } from '../src/core/story-graph';
import { parseBezierSegments } from '../src/renderer/blueprint-selection';
import { reuseStoryCanvasItems, sameStoryContainer, sameStoryNodeProject } from '../src/renderer/story-canvas-state';
import { storyReturnWirePath, storyWireBounds } from '../src/renderer/story-wire-path';

test('连线边界包含真正的曲线极值，而非只有端点或控制点', () => {
  assert.deepEqual(storyWireBounds('M0,0 C0,100 100,100 100,0'), { x: 0, y: 0, width: 100, height: 75 });
  assert.deepEqual(storyWireBounds('M0,0 C100,0 100,100 0,100'), { x: 0, y: 0, width: 75, height: 100 });
  assert.deepEqual(storyWireBounds('M-100,-50 C-100,-50 -100,-50 -100,-50'), { x: -100, y: -50, width: 0, height: 0 });
  assert.deepEqual(storyWireBounds('M0,0 C10,10 20,20 30,30'), { x: 0, y: 0, width: 30, height: 30 });
  assert.equal(storyWireBounds('M0,0 Cbad,1 2,3 4,5'), undefined);
});

test('普通、反向与自循环连线整条曲线都在数学视口内', () => {
  const source = { x: 600, y: 280, width: 340, height: 400 }, target = { x: -420, y: -100, width: 280, height: 200 };
  const paths = [
    getBezierPath({ sourceX: 0, sourceY: -30, sourcePosition: Position.Right, targetX: 600, targetY: 500, targetPosition: Position.Left })[0],
    getBezierPath({ sourceX: 200, sourceY: 0, sourcePosition: Position.Right, targetX: -500, targetY: 0, targetPosition: Position.Left })[0],
    ...[0, 1, 2].map(lane => storyReturnWirePath(940, 500, -420, 20, source, target, lane)[0]),
    storyReturnWirePath(940, 500, 600, 350, source, source, 2)[0],
  ];
  for (const path of paths) {
    const bounds = storyWireBounds(path);
    assert.ok(bounds);
    for (const [start, first, second, end] of parseBezierSegments(path)) {
      for (let step = 0; step <= 100; step++) {
        const time = step / 100, remaining = 1 - time;
        for (const axis of ['x', 'y'] as const) {
          const value = remaining ** 3 * start[axis] + 3 * remaining ** 2 * time * first[axis] + 3 * remaining * time ** 2 * second[axis] + time ** 3 * end[axis];
          assert.ok(value >= bounds[axis] - 1e-9);
          assert.ok(value <= bounds[axis] + bounds[axis === 'x' ? 'width' : 'height'] + 1e-9);
        }
      }
    }
  }
});

function connectedStory() {
  const project = createProject();
  const passage: PassageNode = { id: 'passage', name: '段落', kind: 'passage', sceneId: project.scenes[0].id, x: 0, y: 0,
    next: 'target', lines: [{ id: 'line', text: '当前对白', actions: [] }] };
  const target: PassageNode = { ...passage, id: 'target', name: '目标', next: undefined, lines: [{ id: 'other', text: '其他对白', actions: [] }] };
  project.nodes = [passage, target];
  project.entryId = passage.id;
  return { project, passage, target };
}

test('其他段落文字变化不刷新当前节点，外部目标名称或所属小节变化必须刷新', () => {
  const { project, passage, target } = connectedStory();
  const edited = { ...project, nodes: [passage, { ...target, lines: [{ ...target.lines[0], text: '已修改的其他对白' }] }] };
  assert.equal(sameStoryNodeProject(project, edited, passage), true);
  const renamed = { ...project, nodes: [passage, { ...target, name: '重新命名的目标' }] };
  assert.equal(sameStoryNodeProject(project, renamed, passage), false);
  const moved = { ...project, nodes: [passage, { ...target, sceneId: 'other_scene' }] };
  assert.equal(sameStoryNodeProject(project, moved, passage), false);
  assert.equal(sameStoryNodeProject(project, { ...project, nodes: [passage] }, passage), false);
});

test('角色、变量、演出资源与入口变化使剧情节点显示失效', () => {
  const { project, passage } = connectedStory();
  for (const change of [
    { characters: [...project.characters] }, { variables: [...project.variables] }, { blueprints: [...project.blueprints] },
    { timelinePresets: [...(project.timelinePresets ?? [])] }, { effects: [...project.effects] }, { entryId: 'target' }, { id: 'other_project' },
  ]) assert.equal(sameStoryNodeProject(project, { ...project, ...change }, passage), false);
});

test('章节投影只改内部对白时复用卡片，成员和真实出口变化必须刷新', () => {
  const { project, passage, target } = connectedStory();
  const first = projectStoryGraph(project, { kind: 'content' }).containers.find(card => card.kind === 'chapter')!;
  const edited = { ...project, nodes: [passage, { ...target, lines: [{ ...target.lines[0], text: '文字变长不改变章节卡片' }] }] };
  const second = projectStoryGraph(edited, { kind: 'content' }).containers.find(card => card.kind === 'chapter')!;
  assert.notEqual(first, second);
  assert.equal(sameStoryContainer(first, second), true);
  assert.equal(sameStoryContainer(first, { ...second, nodeIds: new Set([passage.id, 'replacement']) }), false);
  assert.equal(sameStoryContainer(first, { ...second, inputs: [...second.inputs, { id: 'in:other', label: '新的入口' }] }), false);
  assert.equal(sameStoryContainer(first, { ...second, name: '重新命名' }), false);
  assert.equal(sameStoryContainer(first, { ...second, position: { ...second.position, x: second.position.x + 1 } }), false);
});

test('画布项复用保留选择绘制顺序、标签和最新操作，不改写旧数据', () => {
  const inspect = () => undefined, replacement = () => undefined;
  const old = [
    { id: 'first', selected: true, data: { label: '路线甲', inspect }, style: { strokeWidth: 3 } },
    { id: 'second', selected: false, data: { label: '路线乙', inspect }, style: { strokeWidth: 2 } },
  ];
  const same = old.map(item => ({ ...item, data: { ...item.data }, style: { ...item.style } }));
  const reordered = reuseStoryCanvasItems(old, [same[1], same[0]]);
  assert.equal(reordered[0], old[1]);
  assert.equal(reordered[1], old[0]);
  const changed = reuseStoryCanvasItems(old, [{ ...same[0], data: { label: '新的路线', inspect: replacement } }, same[1]]);
  assert.notEqual(changed[0], old[0]);
  assert.equal(changed[0].data.inspect, replacement);
  assert.equal(changed[1], old[1]);
  assert.equal(old[0].data.label, '路线甲');
});
