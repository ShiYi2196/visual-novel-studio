import { addProjectGraphs, withProjectGraphs, projectGraphs } from '../src/core/project-resources';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type StageAction } from '../src/core/model';
import { parseProject } from '../src/desktop/project-store';
import { applyTextScript, projectToText, textCommandAction } from '../src/core/text-script';
import { compileProject } from '../src/runtime/compiler';
import { createChapterPerformance, chapterImagePerformanceId } from '../src/core/chapter-performances';
import { availablePerformanceBlueprints } from '../src/core/builtin-performances';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';

test('the retired caption command is no longer an authoring command', () => {
  const project = createProject();
  assert.ok(applyTextScript(project, '@结局：旧字幕').issues.some(issue => issue.severity === 'error'));
  assert.doesNotMatch(projectToText(project), /@结局[：:]/);
});

test('chapter presets retain separately editable music and background bindings', () => {
  const project = createProject();
  project.assets.push({ id: 'background', name: 'Background', kind: 'image', path: 'bg.png' }, { id: 'music', name: 'Music', kind: 'audio', path: 'music.ogg' });
  const graph = createChapterPerformance(project, 'text', { kind: 'chapter', title: 'Title', subtitle: '', duration: 7, backgroundId: 'background', soundId: 'music', effect: 'ink' });
  addProjectGraphs(project, graph);
  assert.ok(graph.exposedInputs.some(pin => pin.id === 'sound' && pin.defaultValue === 'music'));
  assert.ok(graph.exposedInputs.some(pin => pin.id === 'background' && pin.defaultValue === 'background'));
  const actions = expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id }], previewActionContext(project));
  assert.ok(actions.some(action => action.kind === 'sound' && action.assetId === 'music'));
  assert.equal(performanceTimeline(project, graph).until, 7);
});

test('chapter presets expose only the active title format and use editable objects', () => {
  const project = createProject();
  project.assets.push({ id: 'title_image', name: '章节题图', kind: 'image', path: 'title.png' });
  for (const mode of ['text', 'image'] as const) {
    const graph = createChapterPerformance(project, mode);
    assert.equal(graph.chapterVariant, mode);
    assert.equal(graph.nodes.some(node => node.type === 'showChapter'), false);
    assert.ok(graph.nodes.some(node => rawSavedBlueprintAction(node)?.kind === 'visual'));
    assert.ok(graph.exposedInputs.some(pin => pin.id === (mode === 'image' ? 'title_image' : 'title')));
    assert.equal(graph.exposedInputs.some(pin => pin.id === (mode === 'image' ? 'title' : 'title_image')), false);
    assert.ok(projectSchema.safeParse(withProjectGraphs({ ...project }, [graph])).success);
    const parsed = applyTextScript(project, `@${graph.name}\n@独立演出：章节\n@返回标题界面`);
    assert.deepEqual(parsed.issues, []);
    assert.ok(projectGraphs(parsed.project).some(item => item.id === graph.id));
    const timeline = performanceTimeline(withProjectGraphs({ ...project }, [graph]), graph);
    assert.equal(timeline.reason, undefined); assert.equal(timeline.until, 7);
    const actions = expandPreviewActions(withProjectGraphs({ ...project }, [graph]), [{ kind: 'blueprint', blueprintId: graph.id }], previewActionContext(project));
    const walk = (action: StageAction): StageAction[] => [action, ...(action.kind === 'visual' ? (action.children ?? []).flatMap(walk) : [])];
    const objects = actions.flatMap(walk).filter(action => action.kind === 'visual');
    assert.ok(objects.some(action => action.content === 'particles' && action.glyphParticles));
    assert.ok(objects.some(action => action.curves?.dissolveStrength?.at(-1)?.value === -1));
  }
  assert.ok(availablePerformanceBlueprints(project).some(graph => graph.name === '章节进入演出文字版'));
});

test('chapter presets respect an explicitly configured fade instead of replacing it', () => {
  const project = createProject(); project.ui.chapterTransition = { effect: 'fade' };
  const graph = createChapterPerformance(project, 'text'); addProjectGraphs(project, graph);
  const actions = expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id }], previewActionContext(project));
  assert.equal(JSON.stringify(actions).includes('glyphParticles'), false);
});

test('bare chapter entry calls the image timeline preset and keeps its full name usable', () => {
  const project = createProject();
  for (const name of ['章节进入演出', '章节进入演出图片版']) {
    const action = textCommandAction(project, '@' + name);
    assert.equal(action?.kind, 'blueprint');
    assert.equal(action?.kind === 'blueprint' && action.blueprintId, chapterImagePerformanceId);
    const parsed = applyTextScript(project, '@' + name + '\n旁白：进入章节。');
    assert.deepEqual(parsed.issues, []);
    const owner = projectGraphs(parsed.project).find(graph => graph.id === chapterImagePerformanceId)!;
    assert.equal(owner.chapterVariant, 'image');
    const child = projectGraphs(parsed.project).find(graph => graph.id === owner.nodes.find(node => node.type === 'callFunction')?.properties.graphId)!;
    assert.ok(child.timelineComponent && child.timeline);
  }
});

test('image chapter alias never replaces an authored name or call name', () => {
  for (const useCallName of [false, true]) {
    const project = createProject();
    const authored = blueprintFromPerformance(project, [{ kind: 'pause', seconds: .7 }], useCallName ? '我的章节图' : '章节进入演出');
    if (useCallName) authored.callName = '章节进入演出';
    addProjectGraphs(project, authored);
    const action = textCommandAction(project, '@章节进入演出');
    assert.equal(action?.kind === 'blueprint' && action.blueprintId, authored.id);
    const explicit = textCommandAction(project, '@章节进入演出图片版');
    assert.equal(explicit?.kind === 'blueprint' && explicit.blueprintId, chapterImagePerformanceId);
    const parsed = applyTextScript(project, '@章节进入演出图片版\n@章节进入演出\n旁白：保留作者演出。');
    assert.deepEqual(parsed.issues, []);
    const preserved = textCommandAction(parsed.project, '@章节进入演出');
    assert.equal(preserved?.kind === 'blueprint' && preserved.blueprintId, authored.id);
    assert.deepEqual(projectGraphs(parsed.project).find(graph => graph.id === authored.id), authored);
    assert.equal(projectGraphs(parsed.project).find(graph => graph.id === chapterImagePerformanceId)?.callName, '章节进入演出图片版');
  }
});
