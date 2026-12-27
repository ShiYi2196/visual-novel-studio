import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createProject, projectSchema } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { pngMetadata } from '../../src/desktop/png-metadata';
import { compileGodotStory } from '../../src/runtime/godot-story';

type StoryMenusContext = { root: string; resources: string; scratch: string; output: string };

function storyMenusFixture() {
  const project = createProject('潮汐来信', { confirmationLayout: true });
  project.chapters = [{ id: 'harbor', name: '第一章　启航' }, { id: 'island', name: '第二章　登岛' }, { id: 'empty', name: '尾声' }];
  project.scenes = [
    { id: 'pier', chapterId: 'harbor', name: '渡口' },
    { id: 'beach', chapterId: 'island', name: '浅滩' },
  ];
  project.nodes = [
    { id: project.entryId, kind: 'start', sceneId: 'pier', name: '开始', x: 40, y: 120, next: 'departure' },
    { id: 'departure', kind: 'passage', sceneId: 'pier', name: '离岸', x: 300, y: 120, next: 'crossing', lines: [
      { id: 'letter', text: '我在码头收到一封信。', actions: [] },
      { id: 'ferry', text: '渡船穿过晨雾，驶向海岛。', actions: [] },
    ] },
    { id: 'crossing', kind: 'choice', sceneId: 'pier', name: '靠岸', x: 440, y: 320, prompt: '现在上岸吗？', choices: [
      { id: 'land', text: '上岸', target: 'arrival' }, { id: 'stay', text: '留在码头', target: 'ending' },
    ] },
    { id: 'arrival', kind: 'passage', sceneId: 'beach', name: '上岸', x: 560, y: 120, next: 'ending', lines: [
      { id: 'footprints', text: '沙滩上留下了两行脚印。', actions: [] },
      { id: 'beacon', text: '灯塔的门缓缓打开。', actions: [] },
    ] },
    { id: 'ending', kind: 'end', sceneId: 'beach', name: '返回标题界面', x: 820, y: 120 },
  ];
  project.ui.menuShortcutPage = 'pause';
  project.ui.pages = {
    ...project.ui.pages, main: { layout: 'custom' }, say: { layout: 'custom' },
    pause: { layout: 'custom' }, chapterSelect: { layout: 'custom' },
    preferences: { layout: 'custom' }, staff: { layout: 'custom' },
  };
  const style = { align: 'center' as const, fontSize: 26, background: '#23505a', radius: 8 };
  const heading = { align: 'center' as const, fontSize: 36 };
  project.ui.components.push(
    { id: 'title', kind: 'text', page: 'main', text: project.name, x: .3, y: .2, width: .4, height: .1, style: heading },
    { id: 'begin', kind: 'button', page: 'main', text: '开始游戏', action: 'start', x: .34, y: .4, width: .32, height: .1, style },
    { id: 'chapters', kind: 'button', page: 'main', text: '章节选择', action: 'chapterSelect', x: .34, y: .54, width: .32, height: .1, style },
    { id: 'say_body', kind: 'text', page: 'say', text: '', binding: 'dialogue', x: .08, y: .7, width: .84, height: .2 },
    { id: 'say_chapters', kind: 'button', page: 'say', text: '章节选择', action: 'chapterSelect', x: .56, y: .56, width: .16, height: .09, style },
    { id: 'say_pause', kind: 'button', page: 'say', text: '暂停', action: 'pause', x: .75, y: .56, width: .16, height: .09, style },
    { id: 'pause_heading', kind: 'text', page: 'pause', text: '暂停菜单', x: .3, y: .07, width: .4, height: .1, style: heading },
    { id: 'settings_heading', kind: 'text', page: 'preferences', text: '设置', x: .3, y: .2, width: .4, height: .1, style: heading },
    { id: 'credits', kind: 'button', page: 'preferences', text: '制作人员', action: 'staff', x: .34, y: .4, width: .32, height: .1, style },
    { id: 'settings_back', kind: 'button', page: 'preferences', text: '返回暂停菜单', action: 'return', x: .34, y: .54, width: .32, height: .1, style },
    { id: 'credits_text', kind: 'text', page: 'staff', text: '潮汐来信　编剧　林溪', x: .2, y: .3, width: .6, height: .1, style: heading },
    { id: 'credits_back', kind: 'button', page: 'staff', text: '返回设置', action: 'return', x: .34, y: .54, width: .32, height: .1, style },
    { id: 'chapter_heading', kind: 'text', page: 'chapterSelect', text: '章节选择', x: .3, y: .14, width: .4, height: .1, style: heading },
    { id: 'chapter_list', kind: 'chapterList', page: 'chapterSelect', text: '', x: .22, y: .32, width: .56, height: .36,
      list: { columns: 1, rows: 2, gapY: 16, lockUnread: true, showProgress: true, confirmJump: true } },
    { id: 'chapter_back', kind: 'button', page: 'chapterSelect', text: '返回', action: 'return', x: .38, y: .74, width: .24, height: .1, style },
  );
  const actions = [
    ['return', '继续游戏'], ['save', '保存进度'], ['load', '读取存档'],
    ['preferences', '设置'], ['chapterSelect', '章节选择'], ['mainMenu', '返回标题'],
  ] as const;
  for (const [index, [action, text]] of actions.entries()) {
    project.ui.components.push({ id: 'pause_' + index, kind: 'button', page: 'pause', text, action,
      x: .34, y: .22 + index * .115, width: .32, height: .09, style });
  }
  requireProjectFormat(project, pageAndBindingFormat(project));
  return projectSchema.parse(project);
}

export async function checkGodotStoryMenus({ root, resources, scratch, output }: StoryMenusContext) {
  const temporary = await fs.realpath(os.tmpdir());
  const relative = path.relative(await fs.realpath(scratch), temporary);
  assert.ok(!path.isAbsolute(relative) && !relative.startsWith('..'), '剧情菜单验收必须在本次隔离目录内运行');
  const project = storyMenusFixture();
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const story = compileGodotStory(project, { flowStart: 'launch' }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.equal(story.book.menuShortcut, 'pause');
  assert.ok(story.book.pausePage?.confirmation, '暂停菜单缺少返回标题确认');
  const chapters = story.book.chapterSelectPage;
  assert.ok(chapters?.lockUnread && chapters.showProgress && chapters.confirmJump && chapters.confirmation, '章节选择页配置不完整');
  assert.deepEqual(chapters.entries.map(entry => entry.nodeId), [project.entryId, 'arrival', undefined]);
  assert.equal(chapters.pageSize, 2);
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession();
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), temporary);
    const source = path.join(session.root, 'source');
    await fs.mkdir(source);
    assert.deepEqual(await session.prepare(resources, project, source, story, new AbortController().signal), []);
    const script = 'story_menus_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests', 'godot', script), path.join(session.player, script));
    const profile = path.join(session.root, 'profile');
    const temp = path.join(profile, 'temp');
    await fs.mkdir(temp, { recursive: true });
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      TEMP: temp, TMP: temp, TMPDIR: temp, XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile };
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, env, timeout: 30000, maxBuffer: 4000000, windowsHide: false,
    }).finally(async () => {
      for (const name of await fs.readdir(session.root)) {
        if (!/^story-menus-[a-z-]+\.png$/.test(name)) continue;
        const image = await fs.readFile(path.join(session.root, name));
        const { width, height } = pngMetadata(image);
        assert.ok(width > 0 && height > 0, '剧情菜单截图为空 ' + name);
        await fs.writeFile(path.join(output, name), image, { flag: 'wx' });
      }
    });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.match(stdout, /VNS_STORY_MENUS_ACCEPTED/);
    console.log('Godot 暂停快捷键、子页返回、继续游戏、章节解锁与跳转确认及重开清理通过。');
  } finally {
    await session.dispose();
  }
}
