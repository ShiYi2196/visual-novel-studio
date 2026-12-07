import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import type { ActorMotionDefinition, Project, StageAction } from '../src/core/model';
import { lineAuthoringProjectFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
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
    await button(preview(page), '从此处预览').click(); await expectNumber(clock(page), 0);
    await number(local(page), .5); await expectNumber(clock(page), 3.5);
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
    await number(local(page), .4); await other.selectOption('voice');
    await number(local(page), 1.2); await other.selectOption('dialogue');
    await expect(button(pane, '播放本句配音，0.4 秒')).toBeVisible(); await expect(button(pane, '显示本句台词，1.2 秒')).toBeVisible();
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
}

await runDesktopAcceptance({ label: '本句多轨验收', artifactFolder: 'character-editor-polish-2026-12-01', modules: {
  'line-clocks-modes': { fixture, run: clocksAndModes }, 'line-tracks-authoring': { fixture, run: authorTracks },
} });
