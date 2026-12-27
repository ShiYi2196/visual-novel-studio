import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { createProject, textEasings } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { applyEasing } from '../../src/core/text-animation';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { compileGodotStory } from '../../src/runtime/godot-story';

function exitFixture() {
  const project = createProject('字条退场');
  project.playerDefaults = { skipAll: true, autoForwardTime: .3 };
  project.ui.fontSize = 64;
  project.ui.fontAssetId = 'song';
  project.assets.push({ id: 'song', kind: 'font', name: '思源宋体', path: 'assets/ai_ui_19cf6f5f583a75ec.otf' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.variables.push({ id: 'points', type: 'number', initial: 0, name: '点击次数', persistent: false });
  project.nodes.push({ id: 'count', kind: 'set', name: '记录推进', sceneId: passage.sceneId, x: 710, y: 180,
    variableId: 'points', operation: 'add', value: 1, next: 'reply' },
  { id: 'reply', kind: 'passage', name: '答复', sceneId: passage.sceneId, x: 1010, y: 180, next: passage.next,
    lines: [{ id: 'answer', text: '我这就动身。', actions: [], textPresentation: { speed: 'instant' } }] });
  passage.next = 'count';
  passage.lines = [{ id: 'letter', text: '早些回家', actions: [], textPresentation: { placement: 'screen', speed: 'cps', cps: 4,
    color: '#ffdc56', loop: 'wave', loopSpeed: 1, loopStrength: 9, exit: 'rise', exitAnimation: { order: 'reverse', easing: 'linear', y: -48 },
    exitTime: .4, exitTotal: 1.2 } }];
  requireProjectFormat(project, pageAndBindingFormat(project));
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  return project;
}

function columns(image: PNG, background: PNG) {
  const result = Array.from({ length: 4 }, () => ({ count: 0, top: image.height, bottom: 0, brightness: 0 }));
  for (let row = 220; row < 460; row++) for (let column = 512; column < 768; column++) {
    const index = 4 * (row * image.width + column);
    const red = image.data[index];
    if (red - background.data[index] < 16) continue;
    const glyph = result[Math.floor((column - 512) / 64)];
    glyph.count++;
    glyph.top = Math.min(glyph.top, row);
    glyph.bottom = Math.max(glyph.bottom, row);
    glyph.brightness = Math.max(glyph.brightness, red);
  }
  return result;
}

export async function checkGodotTextExit({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const project = exitFixture();
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession();
  try {
    const relative = path.relative(scratch, session.root);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    const directory = path.join(session.root, 'fixture');
    await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
    const file = project.assets[0].path;
    await fs.copyFile(path.join(resources, 'templates', 'aihong', file), path.join(directory, file));
    assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
    const samples = textEasings.flatMap(curve => [0, .1, .3, .49, .7, .8, .92, .99, 1].map(progress => ({ curve, progress, expected: applyEasing(curve, progress) })));
    await fs.writeFile(path.join(session.root, 'easing.json'), JSON.stringify(samples), { flag: 'wx' });
    const script = path.join(root, 'tests', 'godot', 'story_text_exit_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, windowsHide: true, timeout: 35000, maxBuffer: 4000000 });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(stdout, /VNS_TEXT_EXIT_ACCEPTED/);
    const read = async (name: string) => {
      const file = `text-exit-${name}.png`;
      await fs.copyFile(path.join(session.root, file), path.join(output, file));
      const image = PNG.sync.read(await fs.readFile(path.join(output, file)));
      assert.deepEqual([image.width, image.height], [1280, 720]);
      return image;
    };
    const background = await read('gone');
    const before = columns(await read('before'), background), half = columns(await read('half'), background);
    assert.ok(before.every(glyph => glyph.count > 100 && glyph.brightness >= 245));
    assert.ok(half[3].count > 60 && half[3].brightness < before[3].brightness - 50 && half[3].top < before[3].top - 10, '第四个字应率先向上飘起并淡出');
    assert.ok(half.slice(0, 3).every(glyph => glyph.brightness >= 245), '开始时其他字不应提前消失');
    const mid = await read('saved');
    assert.deepEqual(columns(mid, background).map(glyph => glyph.count > 50), [true, true, true, false]);
    const stage = (image: PNG) => image.data.subarray(1280 * 210 * 4, 1280 * 490 * 4);
    for (const label of ['paused', 'loaded']) assert.ok(stage(mid).equals(stage(await read(label))), `退场${label}后字形、波浪位置或透明度改变`);
    assert.ok(stage(background).equals(stage(await read('ordinary'))), '退场结束和下一句的舞台中心应只剩背景');
    console.log(`Godot 文字退场通过，${samples.length} 个缓动采样、倒序位移与透明度、暂存读档、暂停、点击、快进和自动播放。`);
  } finally { await session.dispose(); }
}
