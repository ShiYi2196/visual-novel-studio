import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gameRuntimeSlotId } from '../../src/core/game-runtime';
import { newStartupPage } from '../../src/core/game-flow';
import { addGameFlowStep } from '../../src/core/game-flow-graph';
import { createProject, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { buildManagedUiList } from '../../src/core/ui-managed-list-build';
import { createOptionalUiPanel } from '../../src/core/ui-optional-panels';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { writeTestTone } from './test-tone';

type SystemPanelsContext = { root: string; resources: string; scratch: string; output: string };

function systemPanelsFixture(scroll: boolean) {
  const project = createProject('渡口来信', { confirmationLayout: true });
  project.nodes.find(node => node.kind === 'passage')!.lines[0].text = '末班渡船靠岸了。';
  project.characters.push({ id: 'guide', name: '阿澄', color: '#8cdfce', expressions: [] });
  project.characters.push({ id: 'guest', name: '旅人', color: '#bce5ee', expressions: [] });
  project.assets.push({ id: 'sample', name: '渡口试音', kind: 'audio', category: 'voice', path: 'sample.wav' });
  if (scroll) {
    for (const [index, name] of ['童声', '掌柜', '茶客', '李大夫', '船长'].entries()) {
      project.characters.push({ id: 'extra_' + index, name, color: '#bce5ee', expressions: [] });
    }
    createOptionalUiPanel(project, 'voiceSettings');
    const host = project.ui.components.find(component => component.scriptBehaviors?.some(item => item.builtin?.list?.kind === 'voice'))!;
    const list = host.scriptBehaviors![0].builtin!.list!;
    const last = list.items.at(-1)!;
    last.sampleAssetId = 'sample';
    project.ui.pages!.main = { layout: 'custom' };
    project.ui.components.push(
      { id: 'play', kind: 'button', page: 'main', text: '开始', action: 'start', x: .3, y: .3, width: .4, height: .1 },
      { id: 'mixer', kind: 'button', page: 'main', text: '角色音量', action: 'voiceSettings', x: .3, y: .5, width: .4, height: .1 },
    );
    requireProjectFormat(project, pageAndBindingFormat(project));
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    return { project, plan: { scroll, identity: gameRuntimeSlotId('characterVolume', last.characterId), narrator: gameRuntimeSlotId('characterVolume'),
      sampleButton: last.row!.parts[list.slots.activate!], sampleAssetId: last.sampleAssetId } };
  }
  project.ui.pages = {
    ...project.ui.pages, main: { layout: 'custom' }, preferences: { layout: 'custom' },
    voiceSettings: { layout: 'custom' }, staff: { layout: 'custom' }, say: { layout: 'custom' },
  };
  const host: UiComponent = { id: 'voices', kind: 'panel', page: 'voiceSettings', objectRoot: true,
    text: '', x: .1, y: .25, width: .8, height: .54 };
  const parts = buildManagedUiList(project, host, 'voice', [
    { id: 'narrator', narrator: true, sampleAssetId: 'sample' },
    { id: 'ferryman', characterId: 'guide', sampleAssetId: 'sample' },
    { id: 'guest_voice', characterId: 'guest' },
  ], { rows: 2, mode: 'pages' });
  const credits = ['渡口', '柳堤', '石桥', '茶棚', '芦洲', '灯塔', '南岸', '归航'].map((chapter, index) =>
    `第 ${index + 1} 章　${chapter}\n编剧　林溪\n美术　沈青\n配音　阿澄\n音乐　江舟`).join('\n\n');
  project.ui.components.push(
    { id: 'begin', kind: 'button', page: 'main', text: '开始游戏', action: 'start', x: .3, y: .3, width: .4, height: .1 },
    { id: 'settings', kind: 'button', page: 'main', text: '设置', action: 'preferences', x: .3, y: .45, width: .4, height: .1 },
    { id: 'credits', kind: 'button', page: 'main', text: '制作人员', action: 'staff', x: .3, y: .6, width: .4, height: .1 },
    { id: 'voice_settings', kind: 'button', page: 'preferences', text: '角色音量', action: 'voiceSettings', x: .3, y: .35, width: .4, height: .1 },
    { id: 'settings_back', kind: 'button', page: 'preferences', text: '返回标题', action: 'return', x: .3, y: .55, width: .4, height: .1 },
    { id: 'say_body', kind: 'text', page: 'say', text: '', binding: 'dialogue', x: .08, y: .7, width: .84, height: .2 },
    { id: 'say_voices', kind: 'button', page: 'say', text: '角色音量', action: 'voiceSettings', x: .71, y: .56, width: .18, height: .09 },
    { id: 'voice_title', kind: 'text', page: 'voiceSettings', text: '角色音量', x: .1, y: .08, width: .5, height: .09 },
    { id: 'voice_back', kind: 'button', page: 'voiceSettings', text: '返回设置', action: 'return', x: .72, y: .08, width: .18, height: .09 },
    host, ...parts,
    { id: 'staff_title', kind: 'text', page: 'staff', text: '制作人员', x: .1, y: .08, width: .5, height: .09 },
    { id: 'staff_back', kind: 'button', page: 'staff', text: '返回标题', action: 'return', x: .72, y: .08, width: .18, height: .09 },
    { id: 'staff_roll', kind: 'staffRoll', page: 'staff', text: credits, x: .1, y: .22, width: .8, height: .7,
      style: { fontSize: 26, align: 'center' } },
  );
  addGameFlowStep(project, 'beforeTitle', { ...newStartupPage(project, 'ui:preferences'), id: 'preflight' });
  requireProjectFormat(project, pageAndBindingFormat(project));
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const list = host.scriptBehaviors![0].builtin!.list!;
  const entry = list.items.find(item => item.characterId === 'guide')!;
  const plan = {
    identity: gameRuntimeSlotId('characterVolume', entry.characterId), narrator: gameRuntimeSlotId('characterVolume'),
    sampleButton: entry.row!.parts[list.slots.activate!], sampleAssetId: entry.sampleAssetId!,
    guest: gameRuntimeSlotId('characterVolume', 'guest'), silent: list.items[2].row!.parts[list.slots.activate!],
  };
  return { project, plan };
}

export async function checkGodotSystemPanels({ root, resources, scratch, output }: SystemPanelsContext) {
  const executable = await godotExecutable(resources, true);
  const temporary = path.relative(await fs.realpath(scratch), await fs.realpath(os.tmpdir()));
  assert.ok(!path.isAbsolute(temporary) && !temporary.startsWith('..'), '系统页验收临时目录必须位于本次隔离目录内');
  for (const scroll of [false, true]) await runSystemPanels({ root, resources, scratch, output }, executable, scroll);
  console.log('Godot 开场子页返回、角色音量分页与滚动、试听和暂停、制作人员名单滚动及返回原句通过。');
}

async function runSystemPanels({ root, resources, output }: SystemPanelsContext, executable: string, scroll: boolean) {
  const session = await createGodotSession();
  try {
    const { project, plan } = systemPanelsFixture(scroll);
    const source = path.join(session.root, 'source');
    await fs.mkdir(source);
    await writeTestTone(path.join(source, 'sample.wav'), 8, 440);
    const story = compileGodotStory(project, { flowStart: 'launch' }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.ok('voiceSettingsPage' in story.book && story.book.voiceSettingsPage, '缺少角色音量页');
    assert.equal(!!story.book.staffPage, !scroll, '制作人员页应按入口收录');
    assert.ok(story.media.has(plan.sampleAssetId), '指定的试听音频未收录');
    assert.deepEqual(await session.prepare(resources, project, source, story, new AbortController().signal), []);
    await fs.writeFile(path.join(session.root, 'system-panels-plan.json'), JSON.stringify(plan), { flag: 'wx' });
    const script = 'system_panels_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests', 'godot', script), path.join(session.player, script));
    const profile = path.join(session.root, 'profile');
    const temp = path.join(profile, 'temp');
    await fs.mkdir(temp, { recursive: true });
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile, TEMP: temp, TMP: temp, TMPDIR: temp };
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, timeout: 30000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (/^system-panels-[a-z-]+\.png$/.test(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(stdout, /VNS_SYSTEM_PANELS_ACCEPTED/);
  } finally { await session.dispose(); }
}
