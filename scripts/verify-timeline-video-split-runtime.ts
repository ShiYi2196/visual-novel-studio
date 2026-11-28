import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createProject, projectSchema } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { projectGraphs } from '../src/core/project-resources';
import { editTimelineProject } from '../src/core/timeline-edit-validation';
import { splitTimelineMedia } from '../src/core/timeline-media-split';
import { createVisualObject } from '../src/core/visual-object';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'resources/runtime');
const output = flowRuntimeOutput('timeline-video-split');
const source = path.join(output, 'source'), game = path.join(output, 'game');
const assets = path.join(source, 'assets'), moviePath = 'assets/split-colors.webm';
const shots = 'tests/screenshots';
const palette = { red: [224, 32, 32], green: [32, 208, 32], blue: [32, 72, 224], yellow: [224, 192, 32], black: [0, 0, 0] } as const;
const evidence = { '01-left.png': 'green', '02-right.png': 'blue', '03-ended.png': 'black' } as const;
const errors: string[] = [];
const report: Record<string, unknown> = { status: 'running', sdk, errors };
const workspace = await fs.realpath('.');
const artifactRoot = path.dirname(output);
function requireWorkspaceChild(directory: string) {
  const relative = path.relative(workspace, directory);
  assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), '证据目录须位于编辑器工作区内。');
}
requireWorkspaceChild(artifactRoot);
await fs.mkdir(artifactRoot, { recursive: true });
requireWorkspaceChild(await fs.realpath(artifactRoot));
await fs.mkdir(output);

function writeMovie() {
  const segments = [['red', 1], ['green', 2], ['blue', 2], ['yellow', 1]] as const;
  const colors = segments.map(([name, seconds], index) => `color=c=0x${Buffer.from(palette[name]).toString('hex')}:s=160x90:r=20:d=${seconds}[color${index}]`);
  const filter = colors.join(';') + ';' + segments.map((_, index) => `[color${index}]`).join('') + 'concat=n=4:v=1:a=0';
  execFileSync(process.env.VNS_FFMPEG ?? 'ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', filter, '-c:v', 'libvpx', '-g', '1', '-pix_fmt', 'yuv420p', '-an', path.join(source, moviePath)], { windowsHide: true, timeout: 30_000 });
}

function fixture() {
  const project = createProject('时间轴视频分割原生验收');
  project.width = 640;
  project.height = 360;
  project.playerDefaults = { textSpeed: 0, fullscreen: false };
  project.assets.push({ id: 'split_movie', name: '分段色码源视频', kind: 'video', path: moviePath, width: 160, height: 90 });
  const video = { ...createVisualObject('video', 'split_movie'), instanceId: 'split_left', mediaOffset: 1, sourceDuration: 6, duration: 4, imageFit: 'contain' as const };
  const opening = { ...createVisualObject('solid'), instanceId: 'split_opening', duration: .25, color: '#ffffff' };
  const closing = { ...createVisualObject('solid'), instanceId: 'split_closing', duration: .75, color: '#ffffff' };
  const graph = blueprintFromPerformance(project, [opening, video, closing], '视频分割时间轴');
  graph.timelineComponent = true;
  graph.performanceKind = 'standalone';
  project.timelinePresets = [graph];
  const tracks = [{ id: 'markers', name: '计时标记' }, { id: 'footage', name: '视频' }];
  const before = performanceTimeline(project, graph);
  const [, videoClip] = before.clips;
  arrangePerformanceTimeline(project, graph, before.clips.map((clip, index) => ({ ...clip, at: [0, .75, 5.5][index], trackId: index === 1 ? 'footage' : 'markers' })), tracks);

  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  passage.lines = [
    { id: 'split_performance', text: '', silent: true, playback: { clickSkip: false }, actions: [{ kind: 'blueprint', blueprintId: graph.id }] },
    { id: 'split_finished', text: '视频演出已完成。', actions: [] },
  ];

  const rightId = editTimelineProject(project, graph.id, (draft, timeline) => splitTimelineMedia(draft, timeline, videoClip.nodeId, 2.75));
  const reloaded = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const edited = projectGraphs(reloaded).find(item => item.id === graph.id);
  assert.ok(edited);
  const model = performanceTimeline(reloaded, edited);
  assert.equal(model.reason, undefined);
  assert.deepEqual(model.clips.map(clip => [clip.trackId, clip.at, clip.duration]), [
    ['markers', 0, .25], ['footage', .75, 2], ['footage', 2.75, 2], ['markers', 5.5, .75],
  ]);
  assert.equal(model.until, 6.25);
  const right = model.actionsByNode.get(rightId)?.[0];
  assert.ok(right?.kind === 'visual' && right.content === 'video' && right.instanceId !== video.instanceId);
  return { project: reloaded, left: video.instanceId, right: right.instanceId, clips: model.clips, until: model.until };
}

function nativeTest(left: string, right: string) {
  return `
${flowRuntimeTraceSource(output)}
default qa_split_shows = []
default qa_split_left = None
default qa_split_right = None

init 100 python:
    qa_split_show_original = vn_show_visual
    def qa_split_observe(data):
        qa_split_shows.append(dict(id=data["instanceId"], start=vn_stage_clock(), duration=data["duration"], source=data.get("assetId"), offset=data.get("mediaOffset")))
        return qa_split_show_original(data)
    vn_show_visual = qa_split_observe

    def qa_split_data(instance):
        return vn_visual_instances.get("vn_visual_" + instance, {}).get("data", {})

    def qa_split_ready(instance):
        data = qa_split_data(instance)
        movie = data.get("_vn_movie")
        return movie is not None and renpy.music.is_playing(channel=movie.channel) and vn_visual_age(data, True) >= .35

    def qa_split_sample(instance, name):
        data = qa_split_data(instance)
        channel = data["_vn_movie"].channel
        sample = dict(channel=channel, playing=renpy.music.get_playing(channel=channel), age=vn_visual_age(data, True))
        qa_trace(name, **sample)
        return sample

    def qa_split_verify_shows():
        ids = [event["id"] for event in qa_split_shows]
        times = [event["start"] - qa_split_shows[0]["start"] for event in qa_split_shows]
        qa_trace("timeline", shows=qa_split_shows, relative_starts=times, completed=vn_stage_clock() - qa_split_shows[0]["start"])
        return ids == ["split_opening", ${pythonLiteral(left)}, ${pythonLiteral(right)}, "split_closing"] and all(abs(actual - expected) <= .25 for actual, expected in zip(times, [0.0, .75, 2.75, 5.5]))

testsuite global:
    before testcase:
        $ _test.timeout = 18.0
        $ _test.screenshot_directory = "${shots}"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase timeline_video_split:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until eval qa_split_ready(${pythonLiteral(left)})
    $ qa_split_left = qa_split_sample(${pythonLiteral(left)}, "left-segment")
    screenshot "01-left.png" crop (8, 8, 256, 144)
    assert eval len(qa_split_shows) == 2 and qa_split_shows[1]["id"] == ${pythonLiteral(left)}
    assert eval qa_split_shows[1]["source"] == "split_movie" and qa_split_shows[1]["offset"] == 1.0 and qa_split_shows[1]["duration"] == 2.0
    assert eval qa_split_left["age"] < 1.0 and qa_split_left["playing"] == "<from 1.000000000 to 3.000000000>${moviePath}"
    pause until eval qa_split_ready(${pythonLiteral(right)})
    $ qa_split_right = qa_split_sample(${pythonLiteral(right)}, "right-segment")
    screenshot "02-right.png" crop (8, 8, 256, 144)
    assert eval len(qa_split_shows) == 3 and qa_split_shows[2]["id"] == ${pythonLiteral(right)}
    assert eval qa_split_shows[2]["source"] == "split_movie" and qa_split_shows[2]["offset"] == 3.0 and qa_split_shows[2]["duration"] == 2.0
    assert eval qa_split_right["age"] < 1.0 and qa_split_right["playing"] == "<from 3.000000000 to 5.000000000>${moviePath}"
    assert eval qa_split_left["channel"] == qa_split_right["channel"] or not renpy.music.is_playing(channel=qa_split_left["channel"])
    pause until eval not renpy.music.is_playing(channel=qa_split_right["channel"])
    pause .1
    screenshot "03-ended.png" crop (8, 8, 256, 144)
    assert eval len(qa_split_shows) == 3 and vn_current_line == "split_performance"
    pause until "视频演出已完成。"
    assert eval qa_split_verify_shows()
    assert eval 6.20 <= vn_stage_clock() - qa_split_shows[0]["start"] < 6.75
`;
}

const pictures: Record<string, { bytes: number; width: number; height: number; matchingFraction: number }> = {};
async function preservePictures() {
  for (const [name, color] of Object.entries(evidence)) {
    const file = path.join(game, shots, name);
    const image = await fs.readFile(file).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
    if (!image) continue;
    assert.ok(image.length < 1_000_000, `截图超过 1,000,000 字节：${name}`);
    const destination = path.join(output, 'screenshots');
    await fs.mkdir(destination, { recursive: true });
    await fs.writeFile(path.join(destination, name), image);
    const png = PNG.sync.read(image), rgb = palette[color];
    let matching = 0;
    for (let offset = 0; offset < png.data.length; offset += 4) {
      if (rgb.every((channel, index) => Math.abs(png.data[offset + index] - channel) <= 28)) matching++;
    }
    pictures[name] = { bytes: image.length, width: png.width, height: png.height, matchingFraction: matching / (png.width * png.height) };
  }
}

function failed(error: unknown) {
  report.status = 'failed';
  errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
}

const previousSaves = process.env.RENPY_PATH_TO_SAVES;
try {
  await fs.mkdir(assets, { recursive: true });
  await isolateRenpySaves(output);
  const { project, left, right, clips, until } = fixture();
  report.timeline = { clips, until, left, right };
  await fs.writeFile(path.join(output, 'fixture.vns.json'), JSON.stringify(project, null, 2));
  writeMovie();
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: false });
  await fs.writeFile(path.join(output, 'compile.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, JSON.stringify(built.diagnostics));
  const tests = nativeTest(left, right);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 60_000, env: { SDL_VIDEO_WINDOW_POS: '2400,0' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
} catch (error) { failed(error); }
finally {
  try {
    report.pictures = pictures;
    await preservePictures();
    if (report.status !== 'failed') {
      for (const [name, color] of Object.entries(evidence)) assert.ok(pictures[name]?.matchingFraction > .95, `${name} 未取得预期的原生 ${color} 画面：${JSON.stringify(pictures[name])}`);
      report.status = 'passed';
    }
  } catch (error) { failed(error); }
  finally {
    if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES;
    else process.env.RENPY_PATH_TO_SAVES = previousSaves;
    try {
      const cleanup = await cleanVerificationDirectories(output, ['source', 'game', 'saves', 'renpy-saves']);
      report.cleanup = cleanup;
      assert.deepEqual(cleanup.errors, []);
    } catch (error) { failed(error); }
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(path.join(output, 'report.json'));
    if (errors.length) console.error(errors.join('\n'));
  }
}
