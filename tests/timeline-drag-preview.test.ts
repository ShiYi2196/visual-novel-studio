import assert from 'node:assert/strict';
import test from 'node:test';
import { nestedTimelineEditFixture } from '../scripts/lib/nested-timeline-edit-fixture';
import { createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { compositionObject, setCompositionTiming } from '../src/core/composition-timeline';
import { createProject, type BlueprintGraph, type Project } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { mutateProject } from '../src/core/project-mutation';
import { projectGraphs } from '../src/core/project-resources';
import { previewTimelineDrag } from '../src/core/timeline-drag-preview';
import { editTimelineProject } from '../src/core/timeline-edit-validation';
import { createVisualObject, visualInputFields } from '../src/core/visual-object';

function graphIn(project: Project, id: string) {
  const graph = projectGraphs(project).find(candidate => candidate.id === id);
  assert.ok(graph);
  return graph;
}

test('successive clip previews keep the origin and earlier frames intact, including legacy library locations', () => {
  const project = createProject('片段拖动'), unrelated = createBlueprintGraph('function', '其他逻辑');
  const graph = blueprintFromPerformance(project, [{ ...createVisualObject('solid'), duration: 2 }]);
  project.blueprints.push(unrelated, graph);
  const oldKey = `blueprint:${graph.id}`, newKey = `timeline:${graph.id}`;
  project.contentBrowser = { folders: [{ id: 'folder', name: '演出' }], assignments: { [oldKey]: 'folder' }, favorites: [oldKey] };
  const original = structuredClone(project), model = performanceTimeline(project, graph);
  const place = (at: number) => (draft: Project, target: BlueprintGraph) => arrangePerformanceTimeline(draft, target, model.clips.map(clip => ({ ...clip, at })), model.tracks);
  const earlier = previewTimelineDrag(project, graph.id, place(1.5));
  const later = previewTimelineDrag(project, graph.id, place(2.25));
  const clipAt = (frame: Project) => performanceTimeline(frame, graphIn(frame, graph.id)).clips[0].at;
  assert.deepEqual([clipAt(project), clipAt(earlier), clipAt(later)], [0, 1.5, 2.25]);
  for (const frame of [earlier, later]) {
    assert.equal(frame.nodes, project.nodes);
    assert.equal(frame.assets, project.assets);
    assert.equal(frame.ui, project.ui);
    assert.equal(graphIn(frame, unrelated.id), unrelated);
    assert.deepEqual(frame.blueprints.map(item => item.id), [unrelated.id]);
    assert.deepEqual(frame.timelinePresets?.map(item => item.id), [graph.id]);
    assert.deepEqual(frame.contentBrowser?.favorites, [newKey]);
    assert.deepEqual(frame.contentBrowser?.assignments, { [newKey]: 'folder' });
    assert.deepEqual(structuredClone(frame), frame);
  }
  const committed = mutateProject(project, draft => { editTimelineProject(draft, graph.id, place(2.25)); });
  assert.equal(clipAt(committed), clipAt(later));
  assert.deepEqual(committed.contentBrowser, later.contentBrowser);
  assert.deepEqual(project, original);
});

test('composition trim previews resolve linked duration and start time exactly as a single accepted edit', () => {
  const project = createProject('组合片段拖动');
  const child = { ...createVisualObject('solid'), startAt: .25, duration: 2 };
  const group = { ...createVisualObject('group'), duration: 8, children: [child] };
  const graph = blueprintFromPerformance(project, [group]);
  project.blueprints.push(graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const duration = visualInputFields(group).find(field => field.path.join('/') === 'children/0/duration')!;
  exposePerformanceInputs(graph, performanceInputs(graph).filter(field => field.nodeId === node.id && field.pinId === 'object_' + duration.key));
  const initial = performanceTimeline(project, graph);
  arrangePerformanceTimeline(project, graph, initial.clips, initial.tracks);
  const original = structuredClone(project);
  const timing = (frame: Project) => {
    const target = graphIn(frame, graph.id), view = compositionObject(frame, target, node.id, child.instanceId);
    return [view.at, view.action.duration, target.exposedInputs[0].defaultValue];
  };
  const trim = (draft: Project, target: BlueprintGraph) => setCompositionTiming(draft, target, node.id, child.instanceId, { startAt: 1.25, duration: 3 });
  const frame = previewTimelineDrag(project, graph.id, trim);
  assert.equal(frame.blueprints, project.blueprints);
  assert.equal(frame.nodes, project.nodes);
  assert.deepEqual(timing(project), [.25, 2, 2]);
  assert.deepEqual(timing(frame), [1.25, 3, 3]);
  const committed = mutateProject(project, draft => { editTimelineProject(draft, graph.id, trim); });
  assert.deepEqual(timing(committed), timing(frame));
  assert.deepEqual(project, original);
});

test('discarding a preview whose duration would overlap a caller cannot bypass atomic commit validation', () => {
  const { project, parent, child, clipId } = nestedTimelineEditFixture(), original = structuredClone(project);
  const extend = (draft: Project, target: BlueprintGraph) => {
    target.nodes.find(node => node.id === clipId)!.properties.object_duration = 6;
    const model = performanceTimeline(draft, target);
    arrangePerformanceTimeline(draft, target, model.clips, model.tracks);
  };
  const frame = previewTimelineDrag(project, child.id, extend);
  assert.equal(graphIn(frame, parent.id), parent);
  assert.equal(performanceTimeline(frame, graphIn(frame, child.id)).clips[0].duration, 6);
  assert.throws(() => editTimelineProject(project, child.id, extend), /外层时间轴.*同一轨道/);
  assert.deepEqual(project, original);
});
