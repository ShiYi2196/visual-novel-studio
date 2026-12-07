import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createBlueprintGraph } from '../../src/core/blueprint';
import { blueprintFromPerformance } from '../../src/core/blueprint-authoring';
import { assetFiles, createProject, projectSchema, type BlueprintGraph, type PassageNode, type Project } from '../../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../../src/core/performance-timeline';
import { addProjectGraphs, projectGraphs } from '../../src/core/project-resources';
import { currentScriptText } from '../../src/core/script-text';
import { projectToText } from '../../src/core/text-script';
import { createUiComponent } from '../../src/core/ui-component-catalog';
import { createVisualObject } from '../../src/core/visual-object';
import { assetSourcePath, parseProject, saveProject } from '../../src/desktop/project-store';
import { largeProjectFixture, largeProjectIds, largeProjectSize, largeProjectVoicePath, largeProjectVoiceWav } from '../../tests/fixtures/large-project';
import { readSavedProjectSource } from './saved-project-data';

export type StutterSuite = 'similar' | 'stress' | 'source';
export const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export const readStutterProject = async (file: string) => projectSchema.parse((await readSavedProjectSource(file)).value);
export const denseId = 'stutter_timeline_0';
export const lookupPassage = (project: Project, id: string) => {
  const node = project.nodes.find(node => node.id === id);
  assert.ok(node?.kind === 'passage', `找不到验收段落：${id}`);
  return node;
};

function stableGraph(graph: BlueprintGraph, id: string) {
  const ids = new Map(graph.nodes.map((node, index) => [node.id, `${id}_n${index}`]));
  graph.id = id;
  graph.nodes.forEach(node => { node.id = ids.get(node.id)!; });
  graph.links.forEach((link, index) => {
    link.id = `${id}_l${index}`; link.fromNodeId = ids.get(link.fromNodeId)!; link.toNodeId = ids.get(link.toNodeId)!;
  });
  if (graph.timeline) {
    graph.timeline.clips.forEach(clip => { clip.nodeId = ids.get(clip.nodeId)!; });
    if (graph.timeline.tailNodeId) graph.timeline.tailNodeId = ids.get(graph.timeline.tailNodeId)!;
  }
}

function addTimelines(project: Project, count: number) {
  for (let index = 0; index < count; index++) {
    const id = `stutter_timeline_${index}`;
    const actions = Array.from({ length: index ? 1 : 48 }, (_, clip) => ({ ...createVisualObject('solid'),
      instanceId: `stutter_solid_${index}_${clip}`, name: `色块 ${clip + 1}`, duration: 1.8, width: .09, height: .08,
      color: ['#81bce4', '#679b80', '#a86f88'][clip % 3] }));
    const graph = blueprintFromPerformance(project, actions, index ? `预设 ${index + 1}` : '采样专用 · 多轨演出');
    graph.timelineComponent = true; graph.performanceKind = 'standalone';
    addProjectGraphs(project, graph);
    const tracks = Array.from({ length: index ? 1 : 12 }, (_, lane) => ({ id: `stutter_track_${index}_${lane}`, name: `演出轨道 ${lane + 1}` }));
    const model = performanceTimeline(project, graph);
    arrangePerformanceTimeline(project, graph, model.clips.map((clip, position) => ({ ...clip, trackId: tracks[position % tracks.length].id,
      at: Math.floor(position / tracks.length) * 8 })), tracks);
    stableGraph(graph, id);
  }
}

async function makeSimilar(directory: string) {
  const project = createProject('滚动验收 · 小目录长段落');
  const chapter = 'stutter_chapter', sceneId = 'stutter_scene';
  project.id = 'stutter_similar'; project.chapters = [{ id: chapter, name: '旅途' }]; project.scenes = [{ id: sceneId, chapterId: chapter, name: '站台' }];
  project.characters = [{ id: 'stutter_actor', name: '林间', color: '#9ac5dd', expressions: [] }];
  project.entryId = 'stutter_start';
  const passages: PassageNode[] = [232, 4, 4].map((length, index) => ({ id: `stutter_story_${index}`, name: `站台段落 ${index + 1}`, kind: 'passage', sceneId,
    x: 400 + index * 510, y: 80, next: index === 2 ? 'stutter_end' : `stutter_story_${index + 1}`,
    lines: Array.from({ length }, (_, line) => ({ id: `stutter_line_${index}_${line}`, text: `第${index + 1}段第${line + 1}句，微风掠过站台，远处的旅人停在路灯下。`, actions: [],
      ...(line % 3 ? { speakerId: 'stutter_actor' } : {}) })) }));
  project.nodes = [{ id: project.entryId, name: '入口', kind: 'start', x: 20, y: 80, sceneId, next: passages[0].id }, ...passages,
    { id: 'stutter_end', name: '终点', kind: 'end', x: 1930, y: 80, sceneId }];
  const image = new PNG({ width: 16, height: 16 }); image.data.fill(218);
  const bytes = PNG.sync.write(image), assetDir = path.join(directory, 'assets', 'library');
  await fs.mkdir(assetDir, { recursive: true });
  project.assets = Array.from({ length: 600 }, (_, index) => ({ id: `stutter_asset_${index}`, name: `候车素材 ${index + 1}`, kind: 'image', category: 'scene',
    path: `assets/library/media-${index}.png`, width: 16, height: 16 }));
  for (let index = 0; index < project.assets.length; index += 24) await Promise.all(project.assets.slice(index, index + 24).map(asset => fs.writeFile(path.join(directory, asset.path), bytes)));
  for (let index = 0; index < 4; index++) {
    const graph = createBlueprintGraph('function', `辅助蓝图 ${index + 1}`); stableGraph(graph, `stutter_graph_${index}`); addProjectGraphs(project, graph);
  }
  addTimelines(project, 6);
  project.ui.components = Array.from({ length: 140 }, (_, index) => createUiComponent(project, 'main', 'text', `stutter_ui_${index}`, [], { text: `栏位 ${index + 1}`, x: (index % 10) / 11, y: Math.floor(index / 10) / 15 }));
  project.ui.instances = [{ id: 'stutter_skin', name: '默认界面', components: [] }]; project.ui.activeInstanceId = 'stutter_skin';
  project.scriptText = currentScriptText(projectToText(project));
  return project;
}

export async function createStutterFixture(file: string, suite: StutterSuite, source?: string) {
  const directory = path.dirname(file);
  await fs.mkdir(directory, { recursive: true });
  let project: Project, originalHash: string | undefined;
  if (suite === 'source') {
    assert.ok(source && path.isAbsolute(source) && path.basename(source).toLowerCase() === 'project.vns.json');
    const published = await readSavedProjectSource(source); originalHash = digest(published.bytes);
    project = parseProject(published.value).project;
    for (const asset of project.assets) {
      const files = Object.fromEntries(assetFiles(asset).map(relative => [relative, assetSourcePath(path.dirname(source), asset, relative)]));
      assert.ok(Object.values(files).every(value => path.isAbsolute(value)));
      asset.externalFiles = files; asset.externalPath = files[asset.path];
    }
    await fs.mkdir(path.join(directory, 'empty-scan'), { recursive: true });
  } else if (suite === 'stress') {
    project = largeProjectFixture();
    const voice = path.join(directory, largeProjectVoicePath);
    await fs.mkdir(path.dirname(voice), { recursive: true }); await fs.writeFile(voice, largeProjectVoiceWav());
    addTimelines(project, 1);
  } else project = await makeSimilar(directory);
  project.resourceSettings = { importMode: 'reference', syncFolders: false, directory: suite === 'source' ? 'empty-scan' : 'assets' };
  if (suite !== 'source') project.playerDefaults = { ...project.playerDefaults, masterVolume: 0 };
  await saveProject(file, project);
  const initial = await readStutterProject(file);
  const passages = initial.nodes.filter((node): node is PassageNode => node.kind === 'passage' && node.lines.some(line => line.text.trim() && !line.silent));
  const target = suite === 'stress' ? lookupPassage(initial, largeProjectIds.passage(99, 1, 0)) : passages.sort((left, right) => right.lines.length - left.lines.length)[0];
  assert.ok(target, '隔离作品没有可编辑的长段落。');
  const chapter = initial.chapters.find(item => item.id === initial.scenes.find(item => item.id === target.sceneId)?.chapterId);
  assert.ok(chapter);
  return { initial, originalHash, target, chapter, stats: { ...largeProjectSize(initial), timelinePresets: initial.timelinePresets?.length,
    blueprints: initial.blueprints.length, uiControls: initial.ui.components.length, uiInstances: initial.ui.instances?.length ?? 0, scriptLength: initial.scriptText?.content.length ?? 0,
    fileBytes: (await fs.stat(file)).size, sha256: digest(await fs.readFile(file)), targetPassage: target.id, targetLines: target.lines.length } };
}

export function denseTimeline(project: Project) {
  const graph = projectGraphs(project).find(item => item.id === denseId); assert.ok(graph);
  return { graph, model: performanceTimeline(project, graph) };
}
