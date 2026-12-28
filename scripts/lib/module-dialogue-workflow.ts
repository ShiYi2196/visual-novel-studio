import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import type { ProjectSession, RuntimeEvent } from '../../src/core/bridge';
import { readCreatorChoice, type CreatorChoice } from '../../src/core/creator-choice';
import { createAuthoringProject, type Asset, type PassageNode, type Project } from '../../src/core/model';
import { validateProject } from '../../src/core/validate';
import { captureAuthorUiPage, type AuthorUiFixture, type AuthorUiProcess, type AuthorUiShot } from './author-ui-desktop-fixture';
import { createEmbeddedGameCapture } from './godot-embedded-acceptance';

export async function prepareDialogueFixture({ fixtureDirectory }: AuthorUiFixture) {
  const project = createAuthoringProject('雨后去哪里');
  const assets = path.join(fixtureDirectory, 'assets');
  await fs.mkdir(assets, { recursive: true });
  const add = async (id: string, name: string, file: string, kind: Asset['kind'], category: Asset['category']) => {
    const filename = id + path.extname(file);
    await fs.copyFile(path.join('resources/templates/aihong/assets', file), path.join(assets, filename));
    project.assets.push({ id, kind, name, path: 'assets/' + filename, category });
  };
  await add('road', '街巷', 'ai_story_home.png', 'image', 'scene');
  await add('normal', '日常', 'portraits/大琼华/109通常.png', 'image', 'portrait');
  await add('surprised', '惊讶', 'portraits/大琼华/110惊讶.png', 'image', 'portrait');
  await add('thinking', '思考', 'portraits/大琼华/111思考.png', 'image', 'portrait');
  await add('music', '雨后', 'ai_story_music_memory.ogg', 'audio', 'bgm');
  await add('chime', '轻响', '音效/界面/Click_New.ogg', 'audio', 'sound');
  await add('voice', '试音', '音效/界面/Highlight_New.ogg', 'audio', 'voice');
  project.characters.push({ id: 'heroine', name: '阿宁', color: '#287b6d', expressions: [
    { id: 'everyday', name: '日常', assetId: 'normal' }, { id: 'wonder', name: '惊讶', assetId: 'surprised' },
  ] });
  return project;
}

export async function observeEditorPreview(page: Page, events: RuntimeEvent[] = []) {
  const workspace = page.locator('.play-workspace');
  await page.exposeFunction('recordPreview', (event: RuntimeEvent) => { events.push(event); });
  const subscribe = () => page.evaluate(() => {
    const observer = window as unknown as { recordPreview(event: RuntimeEvent): void };
    window.studio!.onRuntimeEvent(event => {
      if (event.kind === 'preview' || event.kind === 'position' || event.kind === 'diagnostics') observer.recordPreview(event);
    });
  });
  await subscribe();
  const begin = async (launch: () => Promise<void>) => {
    const offset = events.length;
    await launch();
    const opening = () => events.slice(offset).find(event => event.kind === 'preview' && event.phase === 'compiling');
    await expect.poll(opening, { timeout: 15_000, intervals: [10, 20, 50, 100] }).toMatchObject({ engine: 'godot', mode: 'embedded' });
    const sessionId = opening()!.sessionId;
    assert.ok(sessionId && !events.slice(0, offset).some(event => event.sessionId === sessionId), '应启动新的试玩会话。');
    const sessionEvents = () => events.slice(offset).filter(event => event.sessionId === sessionId);
    return { sessionId, sessionEvents };
  };
  const start = async (launch: () => Promise<void>) => {
    const { sessionId, sessionEvents } = await begin(launch);
    const latest = (match: (event: RuntimeEvent) => boolean) => sessionEvents().filter(match).at(-1);
    const state = () => {
      const event = latest(event => !!event.phase);
      if (event?.phase === 'failed') throw new Error(`Godot 会话 ${sessionId} 失败，${event.message}`);
      return event;
    };
    const phase = async (expected: 'running' | 'paused' | 'idle') => {
      await expect.poll(() => state()?.phase, { timeout: 45_000, message: `等待 Godot 会话 ${sessionId} 进入 ${expected}` }).toBe(expected);
    };
    await phase('running');
    const frame = state()!;
    assert.ok(frame.windowId && frame.visible && frame.firstFramePending === false, '试玩应上报可见的原生游戏首帧。');
    expect(frame).toMatchObject({ engine: 'godot', mode: 'embedded' });
    await expect(workspace).toHaveAttribute('data-preview-state', 'running');
    await expect(workspace.locator('.play-viewport')).toHaveAttribute('data-present', 'true');
    const firstPosition = () => sessionEvents().find(event => event.kind === 'position');
    const position = () => {
      state();
      return latest(event => event.kind === 'position');
    };
    const reading = () => latest(event => !!event.reading)?.reading;
    const stop = async () => {
      await workspace.getByRole('button', { name: '停止试玩（Shift+F5）', exact: true }).click();
      await phase('idle');
      await expect(workspace).toHaveCount(0);
    };
    return { sessionId, frame, phase, firstPosition, position, reading, stop };
  };
  return { begin, start, subscribe };
}

const execute = promisify(execFile);
const powershell = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const sendGameKey = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class DialogueInput {
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int length);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint key, uint type);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr key, IntPtr data);

    public static void Press(long handle, long owner, uint key) {
        var game = new IntPtr(handle);
        var name = new StringBuilder(128);
        if (GetClassName(game, name, name.Capacity) == 0 || name.ToString() != "Engine" || GetWindow(game, 4) != new IntPtr(owner)
            || !IsWindowVisible(game) || !IsWindowEnabled(game)) throw new InvalidOperationException("当前编辑器的 Godot 游戏窗口不可操作。");
        var code = new IntPtr(key);
        long data = 1 | (MapVirtualKeyW(key, 0) << 16);
        if (!PostMessageW(game, 0x100, code, new IntPtr(data)) || !PostMessageW(game, 0x101, code, new IntPtr(data | 0xc0000000L)))
            throw new InvalidOperationException("Godot 窗口未收到按键。");
    }
}
'@
[DialogueInput]::Press($env:VNS_TEST_GAME_HANDLE, $env:VNS_TEST_EDITOR_HANDLE, $env:VNS_TEST_GAME_KEY)
`;

export async function createDialoguePreview(app: ElectronApplication, page: Page, fixture: AuthorUiFixture, record: AuthorUiProcess,
  root: string, output: string, events?: RuntimeEvent[]) {
  assert.ok(record.mainWindowId && record.electronPid);
  const owner = await app.evaluate(({ BrowserWindow }, id) => {
    const handle = BrowserWindow.fromId(id)!.getNativeWindowHandle();
    return handle.length === 8 ? handle.readBigUInt64LE().toString() : String(handle.readUInt32LE());
  }, record.mainWindowId);
  const capture = await createEmbeddedGameCapture(root, path.join(fixture.profile, 'temp'), app, record.mainWindowId, record.electronPid);
  const preview = await observeEditorPreview(page, events);
  const workspace = page.locator('.play-workspace');
  const godot = async (launch: () => Promise<void>) => {
    const run = await preview.start(launch);
    const press = async (key: number) => {
      await page.evaluate(() => window.studio!.controlPreview!('focus'));
      await execute(powershell, ['-NoProfile', '-NonInteractive', '-Command', sendGameKey], {
        windowsHide: true, timeout: 10_000,
        env: { ...process.env, VNS_TEST_GAME_HANDLE: run.frame.windowId, VNS_TEST_EDITOR_HANDLE: owner, VNS_TEST_GAME_KEY: String(key) },
      });
    };
    const shot = async (name: string) => {
      const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
      await fs.writeFile(path.join(output, `${name}.png`), await capture(png, run.frame), { flag: 'wx' });
    };
    const advance = async () => {
      const before = run.position();
      assert.ok(before?.lineId);
      await expect.poll(async () => {
        const current = run.position();
        if (current?.nodeId !== before.nodeId || current?.lineId !== before.lineId) return true;
        if (run.reading()?.canAuto) await press(0x0d);
        return false;
      }, { timeout: 15_000, intervals: [450], message: `等待 Godot 会话 ${run.sessionId} 离开对白 ${before.lineId}` }).toBe(true);
    };
    const line = async (passage: PassageNode, index: number, text = passage.lines[index].text) => {
      const target = passage.lines[index];
      await expect.poll(run.position, { timeout: 15_000 }).toMatchObject({ nodeId: passage.id, lineId: target.id });
      await expect(workspace.locator('.play-current-line')).toContainText(text);
      await expect.poll(() => run.reading()?.canAuto, { timeout: 15_000 }).toBe(true);
    };
    const choose = async (index: number) => {
      assert.ok(Number.isInteger(index) && index >= 0 && index < 9);
      await press(0x31 + index);
    };
    return { ...run, shot, advance, line, choose };
  };
  return { ...preview, godot };
}

type DialoguePreview = Awaited<ReturnType<typeof createDialoguePreview>>;
export type GodotPreviewRun = Awaited<ReturnType<DialoguePreview['godot']>>;

export function dialoguePassage(project: Project, opening: string) {
  const passages = project.nodes.filter((node): node is PassageNode => node.kind === 'passage' && node.lines[0]?.text === opening);
  assert.equal(passages.length, 1, `验收工程须有唯一以「${opening}」开头的段落。`);
  return passages[0];
}

export async function verifyGodotChoices(page: Page, preview: DialoguePreview, project: Project, passage: PassageNode, choice: CreatorChoice) {
  const workspace = page.locator('.play-workspace');
  const input = (index: number) => page.locator(`#line-${passage.lines[index].id} .dialogue-input`);
  const passageStart = page.getByRole('region', { name: '本句快捷操作' }).getByRole('button', { name: '试玩本段', exact: true });
  const lineStart = page.getByRole('button', { name: '从本句', exact: true });
  const branch = project.nodes.find(node => node.id === passage.next);
  assert.ok(branch?.kind === 'choice');
  for (const [index, answer] of choice.results.entries()) {
    const fromLine = index === 1;
    const startIndex = fromLine ? 1 : 0;
    await input(startIndex).click();
    const run = await preview.godot(() => (fromLine ? lineStart : passageStart).click());
    await expect(workspace.locator('.play-origin')).toHaveAttribute('data-preview-origin', 'story');
    await expect.poll(run.firstPosition).toMatchObject({ nodeId: passage.id, lineId: passage.lines[startIndex].id });
    await run.line(passage, startIndex);
    if (!fromLine) {
      if (index === 0 && choice.mode !== 'direct') {
        await page.waitForTimeout(1200);
        await run.shot('play-opening');
      }
      await run.advance();
      await run.line(passage, 1);
    }
    await run.advance();
    await expect.poll(() => run.position()?.nodeId).toBe(branch.id);
    await expect(workspace.locator('.play-current-line')).toContainText(choice.prompt);
    await expect.poll(() => run.reading()?.canAuto).toBe(false);
    if (!index) await run.shot(choice.mode === 'direct' ? 'three-choices' : 'play-choice');
    await run.choose(index);
    if (choice.mode !== 'direct') {
      const write: Project['nodes'][number] | undefined = project.nodes.find(node => node.id === branch.choices[index].target);
      assert.ok(write?.kind === 'set');
      await run.line(dialoguePassage(project, choice.bridge), 0);
      assert.equal(run.position()?.variables?.[write.variableId], index === 0);
      await run.advance();
    }
    const reply = dialoguePassage(project, answer);
    await run.line(reply, 0);
    await page.waitForTimeout(1500);
    await run.shot(`${choice.mode === 'direct' ? 'direct' : 'play'}-reply-${index + 1}`);
    await workspace.getByRole('button', { name: '定位到剧本', exact: true }).click();
    await run.phase('paused');
    await expect(workspace).toHaveCount(0);
    const selected = page.locator(`#line-${reply.lines[0].id}.selected .dialogue-input`);
    await expect(selected).toHaveValue(answer);
    await expect(selected).toBeInViewport();
    await page.getByRole('button', { name: '返回试玩画面', exact: true }).click();
    await run.phase('running');
    await run.line(reply, 0);
    await run.stop();
  }
  await input(0).click();
}

export const batchLines = ['雨停了，我们去哪儿？', '听你的。'];
const names = ['一', '二', '三'];
const options = ['去河边', '去书店', '回家'];
const results = ['河水映着刚亮起的街灯。', '书店里飘来一阵咖啡香。', '屋檐下的小猫正等着我们。'];

export async function verifyDialogueWorkflow(app: ElectronApplication, page: Page, shot: AuthorUiShot, save: () => Promise<ProjectSession>, preview: DialoguePreview) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const action = (name: string) => page.getByRole('region', { name: '本句快捷操作' }).getByRole('button', { name, exact: true });
  const undo = () => page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true }).click();
  const redo = () => page.locator('.header-actions').getByRole('button', { name: '重做', exact: true }).click();
  const input = page.locator('.story-module-workspace .dialogue-input');
  const first = input.first(), second = input.nth(1);
  const batch = page.getByRole('dialog', { name: '批量添加对白' });
  const pick = async (label: string, name: string) => {
    await button(`浏览${label}`).click();
    const picker = page.getByRole('dialog', { name: `${label}资源浏览器` });
    await picker.getByRole('button', { name: `预览资源 ${name}`, exact: true }).dblclick();
    await expect(picker).toHaveCount(0);
  };
  const initial = await page.evaluate(() => window.studio!.getInitial());
  const initialPassage = initial.project.nodes.find(node => node.kind === 'passage')!;
  await first.click();
  await button('批量添加').click();
  await expect(batch.getByLabel('待添加的对白')).toBeFocused();
  await batch.getByLabel('待添加的对白').fill(`阿宁：${batchLines[0]}\n\n【小满】${batchLines[1]}`);
  const speaker = batch.getByLabel('小满的说话人');
  await expect(speaker).toHaveValue('keep');
  await expect(batch.getByText('未匹配', { exact: true })).toBeVisible();
  await speaker.dispatchEvent('pointerdown');
  await speaker.selectOption({ label: '阿宁' });
  await expect(batch.locator('.batch-dialogue-list b')).toHaveText(['阿宁', '阿宁']);
  await speaker.selectOption('create');
  await expect(batch.getByText('将新建', { exact: true })).toBeVisible();
  await batch.getByRole('checkbox').check();
  await expect(batch.locator('.batch-dialogue-list [aria-label="显示立绘"]')).toHaveCount(1);
  await shot('batch');
  await button('添加 2 句').click();
  await expect(input).toHaveCount(2);
  await expect(first).toHaveValue(batchLines[0]);
  await expect(second).toHaveValue(batchLines[1]);
  await undo();
  await expect(input).toHaveCount(1);
  await expect(first).toHaveValue('');
  await redo();
  await first.press('Control+Shift+Enter');
  await batch.getByLabel('待添加的对白').fill('这里是插入的旁白。');
  await button('添加 1 句').click();
  await expect(input.nth(1)).toHaveValue('这里是插入的旁白。');
  await expect(input.nth(2)).toHaveValue(batchLines[1]);
  await undo();
  await expect(input).toHaveCount(2);
  await first.click();
  await pick('场景背景', '街巷');
  await action('角色').click();
  await action('跟随默认表情').focus();
  await page.keyboard.press('End');
  await expect(action('表情：惊讶')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(action('表情：惊讶')).toHaveAttribute('aria-pressed', 'true');
  await action('左').click();
  await action('持续显示').click();
  await expect(action('左')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.text-stage-actor').first()).toHaveAttribute('aria-description', /惊讶/);
  await shot('expressions');
  await action('取消本句上场').click();
  await expect(page.locator('.text-stage-actor')).toHaveCount(0);
  await expect(page.getByLabel('第1行说话人')).toHaveValue('heroine');
  await undo();
  await expect(action('持续显示')).toHaveAttribute('aria-pressed', 'true');
  await second.click();
  await action('角色').click();
  await pick('说话人首张立绘', '思考');
  await action('右').click();
  await expect(page.locator('.text-stage-actor')).toHaveCount(2);
  await shot('actors');

  await first.click();
  await button('本句声音').click();
  const audio = page.getByRole('dialog', { name: '本句声音', exact: true });
  await pick('背景音乐', '雨后');
  await audio.getByLabel('淡入').selectOption('1');
  await audio.getByLabel('循环').uncheck();
  await audio.getByRole('button', { name: '试听背景音乐：雨后' }).click();
  await expect.poll(() => audio.locator('audio').first().evaluate((player: HTMLAudioElement) => player.currentTime)).toBeGreaterThan(.03);
  await pick('音效', '轻响');
  await pick('配音', '试音');
  await expect(audio.locator('.passage-audio-name')).toHaveText(['雨后', '轻响', '试音']);
  const tracks = audio.getByRole('combobox', { name: '背景音乐轨道', exact: true });
  const gain = audio.getByRole('spinbutton', { name: '音乐音量百分比', exact: true });
  const fade = audio.getByRole('spinbutton', { name: '音量渐变秒数', exact: true });
  const volume = audio.getByRole('slider', { name: '音乐音量', exact: true });
  await tracks.selectOption('2');
  await expect(audio).toContainText('这条音轨还没有音乐');
  await pick('背景音乐', '雨后');
  await expect(audio.getByLabel('循环')).toBeChecked();
  await audio.getByRole('button', { name: '试听背景音乐：雨后' }).click();
  const slider = await volume.boundingBox();
  assert.ok(slider && slider.width > 60);
  await page.mouse.move(slider.x + slider.width - 8, slider.y + slider.height / 2);
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width / 2, slider.y + slider.height / 2, { steps: 6 });
  await expect.poll(() => audio.locator('audio').first().evaluate((player: HTMLAudioElement) => player.volume)).toBeCloseTo(.5, 1);
  await expect(audio.getByRole('button', { name: '沿用前文音量' })).toHaveCount(0);
  await page.mouse.up();
  await expect(audio.getByRole('button', { name: '沿用前文音量' })).toBeVisible();
  await audio.getByRole('button', { name: '完成' }).click();
  await undo();
  await expect(page.locator('[data-preview-bgm][data-music-track="2"]')).toHaveCount(1);
  await button('本句声音').click();
  await tracks.selectOption('2');
  await expect(gain).toHaveValue('100');
  await audio.getByRole('button', { name: '完成' }).click();
  await redo();
  await button('本句声音').click();
  await tracks.selectOption('2');
  await expect.poll(async () => Math.abs(Number(await gain.inputValue()) - 50)).toBeLessThan(4);
  await gain.fill('35');
  await fade.fill('0.75');
  await fade.press('Tab');
  await expect(volume).toHaveValue('35');
  await expect.poll(() => audio.locator('audio').first().evaluate((player: HTMLAudioElement) => player.volume)).toBeCloseTo(.35, 4);
  await shot('audio');
  await pick('音效', '长音效');
  await button('截取片段').click();
  const clipNumber = (name: string) => audio.getByRole('spinbutton', { name, exact: true });
  const duration = clipNumber('音效时长秒数');
  await expect(duration).toHaveValue('3');
  await button('恢复整段').click();
  await expect(duration).toHaveCount(0);
  await button('截取片段').click();
  await clipNumber('音效截取起点秒数').fill('0.8');
  await expect(duration).toHaveValue('2.2');
  await duration.fill('1.2');
  await clipNumber('音效音量百分比').fill('40');
  await clipNumber('音效淡入秒数').fill('0.25');
  await clipNumber('音效淡出秒数').fill('0.35');
  await audio.getByLabel('等待片段结束').check();
  await button('试听音效片段：长音效').click();
  const sample = audio.locator('audio[data-asset-audio-preview="ambience"]');
  await expect.poll(() => sample.evaluate((player: HTMLAudioElement) => !player.paused && player.currentTime >= 1.05 && player.currentTime <= 1.65 && Math.abs(player.volume - .4) < .01), { intervals: [30] }).toBe(true);
  await expect.poll(() => sample.evaluate((player: HTMLAudioElement) => player.paused && player.currentTime >= 2 && player.currentTime < 2.3 && player.volume < .1), { intervals: [50] }).toBe(true);
  await shot('sound-clip');
  await button('试听音效片段：长音效').click();
  await expect.poll(() => sample.evaluate((player: HTMLAudioElement) => !player.paused && player.currentTime >= .8 && player.currentTime < 1.25), { intervals: [30] }).toBe(true);
  await button('试听背景音乐：雨后').click();
  await expect.poll(() => sample.evaluate((player: HTMLAudioElement) => player.paused)).toBe(true);
  await tracks.selectOption('1');
  await expect(gain).toHaveValue('100');
  await expect(audio.getByLabel('循环')).not.toBeChecked();
  await audio.getByRole('button', { name: '完成' }).click();
  await second.click();
  await button('本句声音').click();
  await expect(audio).toContainText('沿用前文：雨后');
  await button('从本句停止').click();
  await audio.getByLabel('淡出').selectOption('1');
  await button('沿用前文').click();
  await expect(audio).toContainText('沿用前文：雨后');
  await button('从本句停止').click();
  await tracks.selectOption('2');
  await expect(audio).toContainText('沿用前文：雨后');
  await expect(gain).toHaveValue('35');
  await volume.press('End');
  await expect(gain).toHaveValue('100');
  await button('沿用前文音量').click();
  await expect(gain).toHaveValue('35');
  await audio.getByRole('button', { name: '完成' }).click();
  await expect(page.locator('[data-preview-bgm][data-music-track="1"]')).toHaveCount(0);
  await expect(page.locator('[data-preview-bgm][data-music-track="2"]')).toHaveCount(1);

  await button('添加玩家选择').click();
  await expect(button('直接分支')).toHaveAttribute('aria-pressed', 'true');
  await button('添加选项').click();
  await page.getByLabel('问玩家什么？').fill('你想先去哪儿？');
  for (const [index, name] of names.entries()) {
    await page.getByLabel(`选项${name}`, { exact: true }).fill(options[index]);
    await page.getByLabel(`选${name}后看到的旁白`).fill(index === 1 ? '小店还亮着灯。' : results[index]);
  }
  await shot('branches');
  await button('添加并自动连线').click();
  await expect(input).toHaveCount(5);
  await undo();
  await expect(input).toHaveCount(2);
  await redo();
  await page.locator('[data-node-kind="choice"] .passage-header').click();
  await button('修改玩家选择').click();
  await page.getByLabel('选二后看到的旁白').fill(results[1]);
  await button('应用修改').click();
  await first.click();
  const session = await save();
  const { project } = session;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  assert.equal(passage.lines[0].id, initialPassage.lines[0].id);
  assert.equal(passage.lines[0].voiceId, 'voice');
  assert.equal(passage.lines[0].actions.find(action => action.kind === 'music')?.fade, 1);
  assert.equal(passage.lines[0].actions.find(action => action.kind === 'music')?.loop, false);
  assert.ok(passage.lines[0].actions.some(action => action.kind === 'music' && action.track === 2 && action.loop));
  assert.deepEqual(passage.lines[0].actions.filter(action => action.kind === 'musicVolume'), [{ kind: 'musicVolume', volume: .35, fade: .75, track: 2 }]);
  assert.ok(!passage.lines[1].actions.some(action => action.kind === 'musicVolume'));
  const clip = passage.lines[0].actions.find(action => action.kind === 'audioClip');
  assert.ok(clip && !passage.lines[0].actions.some(action => action.kind === 'sound'));
  assert.deepEqual(clip, { kind: 'audioClip', instanceId: clip.instanceId, assetId: 'ambience', name: '长音效', sourceDuration: 3, offset: .8, duration: 1.2, volume: .4, fadeIn: .25, fadeOut: .35, bus: 'sound', wait: true });
  assert.ok(passage.lines[1].actions.some(action => action.kind === 'stopMusic'));
  assert.equal(project.variables.length, initial.project.variables.length);
  const choice = readCreatorChoice(project, passage.next!);
  assert.ok(choice && choice.mode === 'direct');
  assert.deepEqual(choice.results, results);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await verifyGodotChoices(page, preview, project, passage, choice);
  await page.evaluate(() => localStorage.setItem('vns:editor-theme', 'codexLight'));
  await page.reload();
  await expect(first).toHaveValue(batchLines[0]);
  await expect(input).toHaveCount(5);
  await expect(page.locator('html')).toHaveAttribute('data-editor-light', 'true');
  const handle = await app.browserWindow(page);
  await handle.evaluate(window => window.setContentSize(1040, 680));
  await handle.dispose();
  await first.click();
  await button('本句声音').click();
  await tracks.selectOption('2');
  await expect(gain).toHaveValue('35');
  await expect(fade).toHaveValue('0.75');
  await expect(duration).toHaveValue('1.2');
  await expect(clipNumber('音效截取起点秒数')).toHaveValue('0.8');
  await expect(audio.getByLabel('等待片段结束')).toBeChecked();
  await expect.poll(() => audio.locator('.passage-audio-dialog').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await shot('compact-audio');
  await audio.getByRole('button', { name: '完成' }).click();
  await action('角色').click();
  await expect(action('表情：惊讶')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.locator('.module-stage-actions').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await shot('compact-actors');
  await action('右').click();
  await expect(action('右')).toHaveAttribute('aria-pressed', 'true');
  await undo();
  await expect(action('左')).toHaveAttribute('aria-pressed', 'true');
  await button('批量添加').click();
  await page.getByLabel('待添加的对白').fill('阿宁：我马上回来。\n小满：我等你。\n她向门外跑去。');
  await shot('compact-batch');
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(5);
  await expect(page.locator('.workbench-save-state')).toHaveText('已保存');
  console.log('模块编辑的粘贴、角色匹配、表情、站位、配音试听、Godot 三路直接分支、回应定位和小窗口重开通过。');
  return { session, choice };
}
