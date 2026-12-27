import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createBlueprintInputReader } from '../src/core/blueprint-input-reader';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import type { ActorMotionDefinition, Project, StageAction } from '../src/core/model';
import { lineAuthoringProjectFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { storyFlowEditorFixture, storyFlowVoicePath, storyFlowVoiceWav } from '../tests/fixtures/story-flow-editor';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { resourceTilePayload } from './lib/resource-drag';
import { signalColors, signalGif } from './lib/timed-gif-fixture';
import { expectWorkbenchSaved } from './lib/ui-design-controls';
import { closeLineSheet, lineSheetPreview, openLineSheet, saveLineSheet, storySidePreview } from './lib/line-sheet-workspace';

const sheetId = 'line_sheet_clock', lineId = 'arrival_voiced', emptyId = 'arrival_extra';
const words = '海边的两盏灯亮了。', emptyWords = '谁来接班？';
const people = ['keeper', 'sailor'] as const;
const motionId = 'step_side', motionName = '向侧面一步';
const neutralExpression = (characterId: string) => `${characterId}_neutral`;
type VoiceSample = { time: number; text: string; src: string };
function actorMotion(delta: number): ActorMotionDefinition {
  return { id: motionId, name: motionName, phase: 'any', duration: .5, amount: 1, curves: { x: [
    { at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: delta, mode: 'add', easing: 'linear' },
  ] } };
}

function getLine(project: Project, id = lineId) {
  const passage = project.nodes.find(node => node.id === 'arrival_open');
  assert.ok(passage?.kind === 'passage');
  const line = passage.lines.find(item => item.id === id); assert.ok(line, `缺少原台词 ${id}`); return line;
}
function getSheet(project: Project) {
  const sheet = getLine(project).actions.find(action => action.kind === 'linePerformance' && action.id === sheetId);
  assert.ok(sheet?.kind === 'linePerformance'); return sheet;
}

async function fixture({ projectFile }: DesktopAcceptanceFixture) {
  const project = storyFlowEditorFixture();
  project.width = 960; project.height = 540;
  const sheet = createLinePerformance(sheetId), command = addLineTrack(sheet, 'command');
  putLineCue(sheet, command.id, 4, { kind: 'pause', seconds: 0 });
  const entrance = (id: string, x: number): StageAction => ({ kind: 'show', characterId: id, expressionId: neutralExpression(id), x, y: .82, scale: 1, layer: 10, transition: 'none', lifetime: 'persistent', actorMotion: false });
  Object.assign(getLine(project), { text: words, actions: [entrance('keeper', .28), entrance('sailor', .72), { kind: 'pause', seconds: 5 }, sheet] });
  getLine(project, emptyId).text = emptyWords;
  const sources: [string, Buffer][] = [[storyFlowVoicePath, storyFlowVoiceWav()], ['assets/effect/bell.wav', storyFlowVoiceWav()], ['assets/image/signal.gif', signalGif]];
  project.assets.push({ id: 'bell', name: '码头铃声', kind: 'audio', path: sources[1][0] }, { id: 'signal', name: '信号灯', kind: 'image', path: sources[2][0] });
  project.characters = people.map((id, index) => {
    const name = index ? '水手' : '守灯人', image = new PNG({ width: 164, height: 304 }), file = `assets/actor/${id}.png`;
    const rgb = index ? [245, 165, 60] : [59, 176, 201];
    for (let row = 0; row < image.height; row++) for (let column = 0; column < image.width; column++) {
      const head = (column - 82) ** 2 + (row - 44) ** 2 < 38 ** 2;
      const torso = row >= 80 && Math.abs(column - 82) < 42 + 22 * (row - 80) / 224;
      if (head || torso) image.data.set([...rgb, 255], 4 * (row * image.width + column));
    }
    sources.push([file, PNG.sync.write(image)]);
    project.assets.push({ id: `${id}_image`, name, kind: 'image', path: file, width: image.width, height: image.height });
    return { id, name, color: index ? '#eba03c' : '#3bb0c9', defaultExpressionId: neutralExpression(id), expressions: [{ id: neutralExpression(id), name: '普通', assetId: `${id}_image` }], actorMotions: [actorMotion(index ? -.08 : .1)] };
  });
  for (const [relative, bytes] of sources) {
    const target = path.join(path.dirname(projectFile), relative);
    await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, bytes, { flag: 'wx' });
  }
  const versioned = withAuthorWorkflowFormat(project);
  assert.equal(versioned.schemaVersion, lineAuthoringProjectFormat, '本句多轨夹具应按实际能力升级工程格式');
  return versioned;
}

const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const preview = lineSheetPreview;
const editor = (page: Page) => preview(page).getByRole('region', { name: '本句演出时间轴', exact: true });
const source = (page: Page) => page.locator('textarea.text-source-input:visible');
const mode = (page: Page, name: string) => button(page.getByRole('group', { name: '剧本编辑模式', exact: true }), name);
const field = (scope: Locator, name: string) => scope.getByLabel(name, { exact: true });
const choice = (page: Page) => field(preview(page), '选择本句演出');
const local = (page: Page) => field(editor(page), '本句播放头（秒）');
const clock = (page: Page) => field(preview(page), '定位演出时间（秒）');
const row = (page: Page, kind: string) => editor(page).locator(`.line-sheet-row[data-track-kind="${kind}"]`);
const sprite = (page: Page, id: string) => preview(page).locator(`.preview-stage-frame .text-stage-actor[data-character-id="${id}"]`);
const poseX = (page: Page, id: string) => sprite(page, id).evaluate((element: HTMLElement) => parseFloat(element.style.left));
const cueField = (page: Page) => field(editor(page), '触发时刻（秒）');
const mediaCue = (page: Page, kind: string) => row(page, kind).locator('.line-cue-clip');

async function number(input: Locator, seconds: number) {
  await input.fill(String(seconds)); await input.press('Tab');
}
async function expectNumber(input: Locator, value: number, tolerance = .0001) {
  await expect.poll(async () => Math.abs(Number(await input.inputValue()) - value)).toBeLessThanOrEqual(tolerance);
}
async function focusSentence(input: Locator, sentence: string, end = false) {
  await expect.poll(() => input.inputValue()).toContain(sentence);
  await input.evaluate((element: HTMLTextAreaElement, { sentence, end }) => {
    const index = element.value.indexOf(sentence);
    element.focus(); element.setSelectionRange(index + (end ? sentence.length - 1 : 0), index + (end ? sentence.length - 1 : 0));
  }, { sentence, end });
  await input.press('ArrowRight');
}
async function textLine(page: Page, sentence = words, id = lineId) {
  await closeLineSheet(page);
  await page.locator('.view-tabs').getByRole('button', { name: '剧本', exact: true }).click();
  await mode(page, '文本编辑').click(); await focusSentence(source(page), sentence);
  await expect(storySidePreview(page)).toHaveAttribute('data-preview-key', `arrival_open/${id}`);
}
async function flowLine(page: Page, sentence: string, id: string) {
  await closeLineSheet(page);
  await mode(page, '流程编辑').click();
  const directory = page.getByRole('complementary', { name: '剧情目录', exact: true });
  await button(directory, '潮岸').click(); await directory.locator('.tree-node').filter({ hasText: '潮边问候' }).click();
  const input = page.locator('.react-flow__node[data-id="arrival_open"]').getByRole('textbox', { name: '段落台词', exact: true });
  await focusSentence(input, sentence); await expect(input).toHaveAttribute('data-active-line-id', id);
  await expect(storySidePreview(page)).toHaveAttribute('data-preview-key', `arrival_open/${id}`);
}
async function expand(page: Page) {
  await openLineSheet(page);
}
async function dragBy(page: Page, target: Locator, deltaX: number, fraction = .5) {
  await target.scrollIntoViewIfNeeded(); const box = await target.boundingBox(); assert.ok(box && box.width > 0 && box.height > 0);
  const x = Math.round(box.x + box.width * fraction), y = Math.round(box.y + box.height * .4);
  assert.ok(await target.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), { x, y }), '拖动起点被其他控件遮挡');
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + deltaX, y, { steps: 6 }); await page.mouse.up();
}

async function clocksAndModes(context: DesktopAcceptanceContext) {
  const { page } = context, before = await context.read(); let created = '';
  await context.check('文本指令打开独立演出窗口，绝对 5 秒起演，预览原点 2 秒', async () => {
    await textLine(page); await expand(page); await expect(choice(page)).toHaveValue(sheetId);
    await number(clock(page), 2); await expect(editor(page).locator('.line-sheet-clock output')).toHaveText('尚未开始');
    await expect(button(editor(page), '显示本句台词')).toBeDisabled();
    await expect(button(editor(page), '播放本句配音')).toBeDisabled();
    await button(preview(page), '从此处预览').click(); await expectNumber(clock(page), 0);
    await number(local(page), .5); await expectNumber(clock(page), 3.5);
    await expect(button(editor(page), '显示本句台词')).toBeEnabled();
    await number(clock(page), 4.25); await expectNumber(local(page), 1.25);
    await number(clock(page), 7.25); await expect(editor(page).locator('.line-sheet-clock output')).toHaveText('已结束');
    await number(local(page), .5); await context.capture('01-relative-clock');
    context.evidence.clock = { absoluteSheetStart: 5, previewOrigin: 2, local: .5, preview: 3.5 };
  });
  await context.check('正反拖本句标尺只移动播放头，无工程脏标志或磁盘变化', async () => {
    const ruler = editor(page).locator('.line-sheet-ruler');
    await ruler.scrollIntoViewIfNeeded();
    const grid = await editor(page).locator('.line-sheet-grid').boundingBox(), bounds = await ruler.boundingBox(); assert.ok(grid && bounds);
    const zoom = Number(await field(editor(page), '本句时间轴缩放').inputValue());
    const heading = await editor(page).locator('.line-sheet-ruler b').boundingBox(); assert.ok(heading);
    const start = Math.round(grid.x + heading.width + 8 + zoom / 2), y = Math.round(bounds.y + bounds.height / 2);
    await page.mouse.move(start, y); await page.mouse.down();
    await page.mouse.move(start + zoom, y, { steps: 6 }); await expectNumber(local(page), 1.5, .02);
    await page.mouse.move(start, y, { steps: 6 }); await page.mouse.up(); await expectNumber(clock(page), 3.5, .02);
    await button(preview(page), '恢复整句预览').click(); await expectNumber(clock(page), 5.5, .02);
    await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), before);
  });
  await context.check('文本新建演出，流程按行打开既有演出并另建一份', async () => {
    await textLine(page, emptyWords, emptyId); await expand(page);
    await button(preview(page), '＋ 新建本句演出').click(); await expect(editor(page)).toBeVisible();
    await expect(editor(page)).toContainText('本句尚无配音');
    created = await choice(page).inputValue(); assert.ok(created && created !== sheetId);
    await closeLineSheet(page); await context.save(); await flowLine(page, emptyWords, emptyId); await expand(page);
    await expect(choice(page)).toHaveValue(created); await button(preview(page), '＋ 新建本句演出').click();
    const second = await choice(page).inputValue(); assert.ok(second && second !== created);
    await closeLineSheet(page);
    const saved = await context.save(); assert.deepEqual(getLine(saved, emptyId).actions.map(action => action.kind === 'linePerformance' && action.id), [created, second]);
    await flowLine(page, words, lineId); await expand(page); await expect(choice(page)).toHaveValue(sheetId);
    assert.deepEqual(getSheet(saved), getSheet(before)); await context.capture('02-flow-right-preview');
    context.evidence.created = [created, second];
  });
  await closeLineSheet(page);
}

async function dropSound(page: Page, at: number, payload: Record<string, string>) {
  const target = row(page, 'sound').locator('.line-sheet-lane'); await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox(), grid = await editor(page).locator('.line-sheet-grid').boundingBox(); assert.ok(box && grid);
  const zoom = Number(await field(editor(page), '本句时间轴缩放').inputValue());
  const heading = await editor(page).locator('.line-sheet-ruler b').boundingBox(); assert.ok(heading);
  const point = { x: Math.round(grid.x + heading.width + 8 + at * zoom), y: Math.round(box.y + box.height / 2) };
  await expect.poll(() => target.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), point)).toBe(true);
  const session = await page.context().newCDPSession(page);
  const data = { items: Object.entries(payload).map(([mimeType, data]) => ({ mimeType, data })), dragOperationsMask: 1 };
  try { for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await session.send('Input.dispatchDragEvent', { type, ...point, data }); }
  finally { await session.detach(); }
}

async function authorTracks(context: DesktopAcceptanceContext) {
  const { page } = context, before = await context.read(); let draggedX = 0, edited: Project | undefined;
  await textLine(page);
  const soundPayload = await resourceTilePayload(page, 'bell');
  await expand(page);
  const pane = editor(page), other = field(pane, '添加演出轨道'), addActor = field(pane, '添加角色轨道'), addPreset = field(pane, '添加角色动画预设');
  const chooseActor = (name: string) => row(page, 'actor').locator('.timeline-object-select').filter({ hasText: name }).click();
  await context.check('台词与配音分别定点：静音拖头，实播先配音后台词', async () => {
    await number(local(page), .4); await button(pane, '播放本句配音').click();
    await number(local(page), 1.2); await other.selectOption('dialogue');
    await expect(button(pane, '播放本句配音，0.4 秒')).toBeVisible(); await expect(button(pane, '显示本句台词，1.2 秒')).toBeVisible();
    const locateVoice = pane.getByRole('button', { name: /^定位配音.*0\.400 秒/ });
    const locateWords = pane.getByRole('button', { name: /^定位台词.*1\.200 秒/ });
    await number(local(page), 2.5);
    await locateVoice.click(); await expectNumber(local(page), .4);
    await expect(button(pane, '播放本句配音，0.4 秒')).toHaveAttribute('aria-pressed', 'true');
    await locateWords.focus(); await page.keyboard.press('Enter'); await expectNumber(local(page), 1.2);
    await expect(button(pane, '显示本句台词，1.2 秒')).toHaveAttribute('aria-pressed', 'true');
    await expect(mediaCue(page, 'voice')).toHaveCount(1); await expect(mediaCue(page, 'dialogue')).toHaveCount(1);
    const audioEvents: VoiceSample[] = [];
    await page.exposeFunction('recordLineVoiceStart', (event: typeof audioEvents[number]) => audioEvents.push(event));
    await page.evaluate(() => {
      const original = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function() {
        const result = original.call(this);
        if (!this.isConnected && this instanceof HTMLAudioElement) {
          const event = { time: Number(document.querySelector<HTMLInputElement>('[data-line-sheet-workspace] .preview-seek-time')?.value), text: document.querySelector('[data-line-sheet-workspace] .preview-stage-frame')?.textContent ?? '', src: this.currentSrc || this.src };
          void result.then(() => (window as unknown as {recordLineVoiceStart: (sample: VoiceSample) => Promise<unknown>}).recordLineVoiceStart(event), () => undefined);
        }
        return result;
      };
    });
    await number(local(page), .8); await expect(preview(page).locator('.preview-stage-frame')).not.toContainText(words);
    await number(local(page), 1.3); await expect(preview(page).locator('.preview-stage-frame')).toContainText(words); assert.equal(audioEvents.length, 0);
    await number(local(page), 0); await button(preview(page), '播放预览').click();
    await expect.poll(() => audioEvents.length).toBe(1); const heard = audioEvents[0];
    const voice = await preview(page).getByLabel('试听配音：练习配音', { exact: true }).evaluate((audio: HTMLAudioElement) => audio.currentSrc || audio.src);
    assert.ok(heard.time >= 5.2 && heard.time < 6.2 && !heard.text.includes(words) && heard.src === voice, `配音实际播放顺序：${JSON.stringify(heard)}`);
    await expect(preview(page).locator('.preview-stage-frame')).toContainText(words);
    await button(preview(page), '暂停预览').click(); assert.equal(audioEvents.length, 1); context.evidence.voiceStart = heard;
    await context.capture('03-independent-voice-text');
  });
  await context.check('双角色分别引用共享预设，实际舞台在片段后保留各自姿势', async () => {
    await number(local(page), 0);
    for (const id of people) { await addActor.selectOption(id); await addPreset.selectOption(motionId); }
    await expect(row(page, 'actor')).toHaveCount(2); await number(local(page), .65);
    await expect.poll(() => poseX(page, 'keeper')).toBeCloseTo(38, 2);
    await expect.poll(() => poseX(page, 'sailor')).toBeCloseTo(64, 2);
    await chooseActor('守灯人'); await number(local(page), 1); await button(pane, '本句关键帧').click();
    await number(local(page), 1.4); await number(field(pane, '旋转（°）'), 12);
    await row(page, 'actor').filter({ hasText: '守灯人' }).locator('.timeline-object-disclosure').click();
    await expect(pane.locator('[data-motion-property="rotation"] .property-frame-marker[data-frame-mode="add"][data-absolute-time="1.4"]')).toHaveCount(1);
    const partial = getSheet(await saveLineSheet(context)).cues.find(cue => cue.action.kind === 'playActorMotion' && cue.action.motion.source === 'inline')?.action;
    assert.ok(partial?.kind === 'playActorMotion' && partial.motion.source === 'inline'); assert.deepEqual(Object.keys(partial.motion.curves), ['rotation']);
  });
  await context.check('横向实际拖角色，只补横向帧；后续预设从本句姿势连续播放', async () => {
    const actor = sprite(page, 'keeper'); await expect(actor).toHaveAttribute('role', 'button');
    await dragBy(page, actor, 19); await expect.poll(() => poseX(page, 'keeper')).toBeGreaterThan(39);
    draggedX = await poseX(page, 'keeper'); await expect(pane.locator('[data-motion-property="x"] .property-frame-marker[data-frame-mode="add"][data-absolute-time="1.4"]')).toHaveCount(1);
    await number(local(page), 2.2); await addPreset.selectOption(motionId); await number(local(page), 2.8);
    await expect.poll(() => poseX(page, 'keeper')).toBeCloseTo(draggedX + 10, 2); await expect.poll(() => poseX(page, 'sailor')).toBeCloseTo(64, 2);
    const saved = await saveLineSheet(context); assert.deepEqual(saved.characters, before.characters);
    const moves = getSheet(saved).cues.flatMap(cue => cue.action.kind === 'playActorMotion' && cue.action.characterId === 'keeper' ? [{ at: cue.at, motion: cue.action.motion }] : []);
    assert.deepEqual(moves.map(move => [move.at, move.motion.source]), [[0, 'preset'], [1, 'inline'], [2.2, 'preset']]);
    const inline = moves[1].motion; assert.ok(inline.source === 'inline'); assert.deepEqual(Object.keys(inline.curves).sort(), ['rotation', 'x']);
    for (const property of ['rotation', 'x'] as const) assert.deepEqual(inline.curves[property]?.map(frame => Number(frame.at.toFixed(3))), [0, .4]);
    context.evidence.pose = { afterPreset: [38, 64], afterDrag: draggedX, afterSecondPreset: await poseX(page, 'keeper'), moves };
    await context.capture('04-two-actors-local-and-shared');
  });
  await context.check('添加图片，拖放资源抽屉音效，鼠标移动片段并调整同刻先后', async () => {
    await number(local(page), .8); await other.selectOption('image'); await field(pane, '添加轨道素材').selectOption('signal');
    await expect(mediaCue(page, 'image')).toHaveCount(1);
    await other.selectOption('sound'); await dropSound(page, .5, soundPayload); const sound = mediaCue(page, 'sound'); await expect(sound).toHaveCount(1);
    const dropAt = Number(await cueField(page).inputValue()); assert.ok(Math.abs(dropAt - .5) <= .02);
    await dragBy(page, sound, 27); await expectNumber(cueField(page), dropAt + .3, .01);
    await number(cueField(page), .8); const soundId = await sound.getAttribute('data-cue-id'), imageId = await mediaCue(page, 'image').getAttribute('data-cue-id');
    assert.ok(soundId && imageId); const order = (project: Project) => getSheet(project).cues.filter(cue => cue.at === .8).map(cue => cue.id);
    assert.deepEqual(order(await saveLineSheet(context)), [imageId, soundId]); await pane.getByTitle('同刻先执行', { exact: true }).click();
    assert.deepEqual(order(await saveLineSheet(context)), [soundId, imageId]); await pane.getByTitle('同刻后执行', { exact: true }).click();
    edited = await saveLineSheet(context); assert.deepEqual(order(edited), [imageId, soundId]);
    const actions = getSheet(edited).cues;
    assert.ok(actions.some(cue => cue.id === imageId && 'assetId' in cue.action && cue.action.assetId === 'signal'));
    assert.ok(actions.some(cue => cue.id === soundId && cue.action.kind === 'sound' && cue.action.assetId === 'bell'));
    context.evidence.media = { dropAt, imageId, soundId, sortedAt: .8 }; await context.capture('05-media-cue-order');
  });
  await context.check('本句 GIF 按自身起点取帧，倒拖恢复早帧且保持静止', async () => {
    const gif = preview(page).locator('.preview-stage-frame foreignObject[data-gif-frame]');
    await number(local(page), .7); await expect(gif).toHaveCount(0);
    await number(local(page), 1.25); await expect(gif).toHaveAttribute('data-gif-frame', '1');
    await number(local(page), 1.95); await expect(gif).toHaveAttribute('data-gif-frame', '2');
    await number(local(page), .95); await expect(gif).toHaveAttribute('data-gif-frame', '0');
    const frame = gif.locator('canvas');
    await context.capture('06-line-gif-backseek', frame, bytes => {
      const image = PNG.sync.read(bytes), offset = 4 * (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2));
      assert.deepEqual([...image.data.subarray(offset, offset + 3)], signalColors[0]);
    });
    await expectWorkbenchSaved(page);
  });
  await context.check('文本模式实改正文后保存、正常关闭重开，多轨内容和原配音标识无损', async () => {
    assert.ok(edited); const savedSheet = getSheet(edited), suffix = '轮到我们。';
    await closeLineSheet(page);
    const input = source(page); await focusSentence(input, words, true); await page.keyboard.insertText(suffix);
    await expect.poll(() => input.inputValue()).toContain(words + suffix);
    await button(page, '应用到项目').click();
    const saved = await context.save(); assert.equal(getLine(saved).text, words + suffix); assert.equal(getLine(saved).voiceId, getLine(before).voiceId);
    assert.deepEqual(getSheet(saved), savedSheet); await context.reopen();
    await textLine(context.page, words + suffix); await expand(context.page); await expect(choice(context.page)).toHaveValue(sheetId);
    await expect(editor(context.page).locator('.line-cue-clip')).toHaveCount(savedSheet.cues.length);
    assert.deepEqual(getSheet(await context.read()), savedSheet); await expectWorkbenchSaved(context.page);
    await context.capture('07-saved-reopened');
    await closeLineSheet(context.page);
  });
  await context.check('浅色窄窗口定位已保存的台词与配音，另一张演出不会重复添加', async () => {
    await context.setTheme('codexLight');
    await context.setWindowWidth(1090);
    const current = context.page;
    await textLine(current, words + '轮到我们。'); await expand(current);
    await editor(current).getByRole('button', { name: /^定位台词/ }).click();
    await expectNumber(local(current), 1.2);
    await context.assertNoHorizontalOverflow('本句触发点工具条', editor(current).locator('.line-sheet-tools'));
    await context.capture('08-marker-small');
    await button(preview(current), '＋ 新建本句演出').click();
    await expect(editor(current).getByRole('button', { name: /^台词已在演出 1/ })).toBeDisabled();
    await expect(editor(current).getByRole('button', { name: /^配音已在演出 1/ })).toBeDisabled();
    await context.capture('09-marker-owner');
    await closeLineSheet(current);
    const saved = await context.save();
    assert.ok(edited); assert.deepEqual(getSheet(saved), getSheet(edited));
    assert.equal(getLine(saved).actions.filter(action => action.kind === 'linePerformance').length, 2);
  });
}

async function interfaceCues(context: DesktopAcceptanceContext) {
  await context.check('从触发点菜单添加隐藏和显示，检查两个时间点之间的画面', async () => {
    const { page } = context;
    await textLine(page);
    await expand(page);
    const pane = editor(page);
    await number(local(page), 0);
    await button(pane, '显示本句台词').click();
    for (const [seconds, kind] of [[.5, 'hideInterface'], [1.5, 'showInterface']] as const) {
      await number(local(page), seconds);
      await button(pane, '触发点').click();
      await field(pane, '选择指令触发点').selectOption(kind);
    }
    await expect(button(pane, '隐藏界面，0.5 秒')).toBeVisible();
    await expect(button(pane, '显示界面，1.5 秒')).toBeVisible();
    await number(local(page), 1);
    await expect(preview(page).locator('.preview-stage-frame')).not.toContainText(words);
    await expect(sprite(page, 'keeper')).toBeVisible();
    await context.capture('01-interface-hidden');
    await number(local(page), 2);
    await expect(preview(page).locator('.preview-stage-frame')).toContainText(words);
    await context.capture('02-interface-restored');
    await closeLineSheet(page);
    const sheet = getSheet(await context.save());
    const cues = sheet.cues.filter(cue => cue.action.kind === 'hideInterface' || cue.action.kind === 'showInterface');
    assert.deepEqual(cues.map(cue => [cue.at, cue.action.kind]), [[.5, 'hideInterface'], [1.5, 'showInterface']]);
  });
  await context.check('重新打开工程，在浅色主题下向前回看，并确认界面按时恢复', async () => {
    await context.reopen();
    await context.setTheme('codexLight');
    const { page } = context;
    await textLine(page);
    await expand(page);
    const stage = preview(page).locator('.preview-stage-frame');
    await number(local(page), 2);
    await expect(stage).toContainText(words);
    await number(local(page), .8);
    await expect(stage).not.toContainText(words);
    await context.capture('03-interface-back');
    await number(local(page), .2);
    await expect(stage).toContainText(words);
    await context.capture('04-interface-before');
    await closeLineSheet(page);
  });
}

async function blueprintFixture(options: DesktopAcceptanceFixture) {
  const project = await fixture(options);
  const tide = createBlueprintGraph('function', '记录潮位');
  tide.id = 'record_tide';
  const target = blueprintPin('level', '目标潮位', 'input', 'number', 3);
  tide.exposedInputs.push(target);
  tide.exposedOutputs.push(blueprintPin('receipt', '登记回执', 'output', 'number', 0));
  const input = createBlueprintInputReader(target), write = blueprintNodeDefaults('setVariable', 2);
  write.properties = { variableId: 'tide_level', value: 0 };
  tide.nodes.push(input, write);
  const bell = blueprintFromPerformance(project, [{ kind: 'sound', assetId: 'bell' }], '鸣响船铃');
  bell.id = 'ring_bell';
  const delay = blueprintFromPerformance(project, [{ kind: 'pause', seconds: .25 }], '等待浪退');
  delay.kind = 'macro'; delay.id = 'wait_wave';
  const page = createBlueprintGraph('function', '仅供页面调用');
  page.id = 'page_only'; page.requiredCapabilities = ['page'];
  const character = createBlueprintGraph('character', '守灯人专属事件');
  character.id = 'keeper_only';
  project.blueprints.push(tide, bell, delay, page, character);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(tide, tide.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(tide, input.id, 'value', write.id, 'value'), undefined);
  return withAuthorWorkflowFormat(project);
}

async function blueprintCues(context: DesktopAcceptanceContext) {
  const before = await context.read();
  const openParameters = async (pane: Locator) => {
    const summary = pane.locator('.line-cue-detail summary').filter({ hasText: '指令参数' });
    if (!await pane.locator('.line-cue-detail > details[open]').count()) await summary.click();
    await expect(field(pane, '目标潮位')).toBeVisible();
  };
  await context.check('指令轨列出已安装的独立蓝图，排除角色事件和页面依赖', async () => {
    const { page } = context;
    await textLine(page); await expand(page);
    const pane = editor(page);
    await number(local(page), .75);
    await button(pane, '触发点').click();
    const picker = field(pane, '选择指令触发点');
    await expect(picker.locator('option[value="blueprint"], option[value="linePerformance"]')).toHaveCount(0);
    const graphs = picker.locator('optgroup[label="调用蓝图"]');
    for (const [id, name] of [['record_tide', '记录潮位'], ['ring_bell', '鸣响船铃'], ['wait_wave', '等待浪退']]) {
      await expect(graphs.locator(`option[value="graph:${id}"]`)).toHaveText(name);
    }
    await expect(picker.locator('option[value="graph:page_only"], option[value="graph:keeper_only"]')).toHaveCount(0);
    await picker.selectOption('graph:record_tide');
    await expect(button(pane, '记录潮位，0.75 秒')).toHaveAttribute('aria-pressed', 'true');
    await expectNumber(cueField(page), .75);
    await openParameters(pane);
    await expect(pane.locator('.line-cue-detail option[value="page_only"], .line-cue-detail option[value="keeper_only"]')).toHaveCount(0);
    await expect(field(pane, '输入来源 目标潮位')).toHaveCount(0);
    await expect(field(pane, '接收结果 登记回执')).toHaveCount(0);
    await expect(pane).toContainText('提前换句会取消尚未执行的步骤');
    await expect(field(pane, '目标潮位')).toBeDisabled();
    await expectNumber(field(pane, '目标潮位'), 3);
  });
  await context.check('同一蓝图两个触发点各自保留固定值或默认值，整表等待随工程保存', async () => {
    const { page } = context, pane = editor(page);
    await field(pane, '单独设置目标潮位').check();
    await number(field(pane, '目标潮位'), 8.5);
    await expectNumber(field(pane, '目标潮位'), 8.5);
    await field(pane, '等演出结束再继续').check();
    await expect(pane).toContainText('等蓝图结束后继续剧情');
    await context.capture('01-blueprint-fixed');
    for (const [at, id] of [[1.5, 'record_tide'], [2, 'ring_bell'], [2.5, 'wait_wave']] as const) {
      await number(local(page), at);
      await button(pane, '触发点').click();
      await field(pane, '选择指令触发点').selectOption('graph:' + id);
      await expectNumber(cueField(page), at);
    }
    await closeLineSheet(page);
    const saved = await context.save(), sheet = getSheet(saved);
    assert.equal(sheet.waitForEnd, true);
    const calls = sheet.cues.filter(point => point.action.kind === 'blueprint');
    assert.deepEqual(calls.map(({ at, action }) => [at, action]), [
      [.75, { kind: 'blueprint', blueprintId: 'record_tide', inputs: { level: 8.5 } }],
      [1.5, { kind: 'blueprint', blueprintId: 'record_tide' }],
      [2, { kind: 'blueprint', blueprintId: 'ring_bell' }],
      [2.5, { kind: 'blueprint', blueprintId: 'wait_wave' }],
    ]);
    assert.ok(calls.every(point => sheet.tracks.some(track => track.id === point.trackId && track.kind === 'command')));
    assert.deepEqual(sheet.cues.filter(point => point.action.kind !== 'blueprint'), getSheet(before).cues);
    assert.deepEqual(saved.blueprints, before.blueprints);
    assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error' && issue.lineId === lineId), []);
    context.evidence.blueprintCues = calls;
  });
  await context.check('重新打开工程后核对触发点名、时刻、参数隔离和等待提示', async () => {
    await context.reopen();
    const { page } = context, pane = editor(page);
    await textLine(page); await expand(page);
    await expect(field(pane, '等演出结束再继续')).toBeChecked();
    for (const [at, value, fixed] of [[1.5, 3, false], [.75, 8.5, true]] as const) {
      await button(pane, `记录潮位，${at} 秒`).click();
      await expectNumber(cueField(page), at);
      await openParameters(pane);
      await expect(field(pane, '单独设置目标潮位')).toBeChecked({ checked: fixed });
      await expectNumber(field(pane, '目标潮位'), value);
      await expect(pane).toContainText('等蓝图结束后继续剧情');
    }
    await context.capture('02-blueprint-reopened');
    await closeLineSheet(page);
  });
}

async function chapterFixture(options: DesktopAcceptanceFixture) {
  const project = await fixture(options);
  const sheet = getSheet(project);
  sheet.cues = [];
  getLine(project).actions = [
    { kind: 'background', assetId: 'keeper_image', transition: 'none' },
    sheet,
    { kind: 'background', assetId: 'sailor_image', transition: 'dissolve', duration: 1, wait: false },
    { kind: 'pause', seconds: .5 },
  ];
  const next = getLine(project, 'arrival_repeat');
  next.textPresentation = { speed: 'instant' };
  const last = getLine(project, emptyId);
  last.textPresentation = { speed: 'instant' };
  last.actions = [{ kind: 'pause', seconds: .5 }, { kind: 'chapter', title: '靠岸', subtitle: '', duration: .5, effect: 'none', wait: false }];
  return project;
}

async function chapterOverlay(context: DesktopAcceptanceContext) {
  const seek = (seconds: number) => number(field(storySidePreview(context.page), '定位演出时间（秒）'), seconds);
  const expectOverlay = async (frame: Locator, title: string, dialogue: string, elapsed: number) => {
    const layer = frame.locator('.preview-scene-layers > [data-stage-chapter-layer]');
    await expect(layer).toHaveCount(1);
    await expect(layer).toHaveCSS('pointer-events', 'none');
    await expect(layer.locator('.chapter-preview')).toHaveAttribute('data-elapsed', String(elapsed));
    await expect(layer.locator('.chapter-preview-presence')).toHaveCSS('opacity', '1');
    await expect(layer.locator('.chapter-preview-letters')).toBeVisible();
    await expect(layer.locator('.chapter-preview-letters')).toContainText(title);
    await expect(frame.locator('.ui-dialogue-preview')).toBeVisible();
    await expect(frame.locator('.ui-dialogue-preview')).toContainText(dialogue);
  };
  await context.check('从触发点菜单添加并行标题，背景转场和本句对白同时可见', async () => {
    const { page } = context;
    await textLine(page);
    await expand(page);
    const pane = editor(page);
    await number(local(page), 0);
    await button(pane, '触发点').click();
    await expect(field(pane, '选择指令触发点').locator('option[value="blueprint"]')).toHaveCount(0);
    await field(pane, '选择指令触发点').selectOption('chapter');
    await pane.locator('.line-cue-detail summary').filter({ hasText: '指令参数' }).click();
    await field(pane, '章节标题').fill('潮起');
    await field(pane, '章节副标题').fill('清晨');
    await number(field(pane, '章节时长（秒）'), 2);
    await field(pane, '章节动效').selectOption('none');
    const frame = preview(page).locator('.preview-stage-frame');
    await number(clock(page), .75);
    await expect(frame.locator('.text-stage-world > .text-stage-background')).toBeVisible();
    await expect(frame.locator('.preview-transition-ghost')).toBeVisible();
    await expectOverlay(frame, '潮起', words, .75);
    await context.capture('01-chapter-dialogue');
    const wait = pane.getByRole('checkbox', { name: '等待章节标题播放完毕', exact: true });
    await expect(wait).not.toBeChecked();
    await wait.check();
    await expect(pane.getByText(/已排好时间的轨道照常播放/)).toBeVisible();
    await number(clock(page), .75);
    await expect(frame.locator('[data-stage-chapter-layer]')).toContainText('潮起');
    await expect(frame).not.toContainText(words);
    await context.capture('01b-chapter-wait');
    await number(clock(page), 2.5);
    await expect(frame.locator('.ui-dialogue-preview')).toContainText(words);
    await wait.uncheck();
    await number(clock(page), 2);
    await expect(frame.locator('[data-stage-chapter-layer]')).toHaveCount(0);
    await expect(frame.locator('.ui-dialogue-preview')).toContainText(words);
    await closeLineSheet(page);
    const saved = getSheet(await context.save()).cues.find(cue => cue.action.kind === 'chapter');
    assert.ok(saved?.at === 0 && saved.action.kind === 'chapter' && saved.action.wait === false && saved.action.duration === 2);
    await expectOverlay(storySidePreview(page).locator('.preview-stage-frame'), '潮起', words, .5);
  });
  await context.check('下一句继承已播的半秒，剩余时间到期后可回拖', async () => {
    await context.reopen();
    const { page } = context;
    const stage = storySidePreview(page).locator('.preview-stage-frame');
    await textLine(page, '灯还亮着。', 'arrival_repeat');
    await expectOverlay(stage, '潮起', '灯还亮着。', .5);
    await seek(1.5);
    await expect(stage.locator('[data-stage-chapter-layer]')).toHaveCount(0);
    await seek(1);
    await expectOverlay(stage, '潮起', '灯还亮着。', 1.5);
    await context.capture('02-chapter-carried');
  });
  await context.check('流程编辑中后一个标题覆盖前一个，切换等待后对白按时进入', async () => {
    const { page } = context;
    const stage = storySidePreview(page).locator('.preview-stage-frame');
    await flowLine(page, emptyWords, emptyId);
    const wait = page.locator('.story-flow-editor-inspector').getByRole('checkbox', { name: '等待章节标题播放完毕', exact: true });
    await expect(wait).not.toBeChecked();
    await seek(.25);
    await expectOverlay(stage, '潮起', '灯还亮着。', .75);
    await seek(.75);
    await expectOverlay(stage, '靠岸', emptyWords, .25);
    await context.capture('03-chapter-replaced');
    await seek(1);
    await expect(stage.locator('[data-stage-chapter-layer]')).toHaveCount(0);
    await wait.check();
    await seek(.75);
    await expect(stage).not.toContainText(emptyWords);
    await expect(stage.locator('.text-stage-world .chapter-preview-letters')).toContainText('靠岸');
    await seek(1);
    await expect(stage.locator('.ui-dialogue-preview')).toContainText(emptyWords);
    await wait.uncheck();
    const action = getLine(await context.save(), emptyId).actions.at(-1);
    assert.ok(action?.kind === 'chapter' && action.wait === false);
  });
}

await runDesktopAcceptance({ label: '本句多轨验收', artifactFolder: 'character-editor-polish-2026-12-01', modules: {
  'line-blueprint-cues': { fixture: blueprintFixture, run: blueprintCues },
  'line-chapter-overlay': { fixture: chapterFixture, run: chapterOverlay },
  'line-interface-cues': { fixture, run: interfaceCues },
  'line-clocks-modes': { fixture, run: clocksAndModes }, 'line-tracks-authoring': { fixture, run: authorTracks },
} });
