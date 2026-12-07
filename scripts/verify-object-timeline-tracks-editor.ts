import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProject, type LinePerformance, type Project } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { createMediaVisual } from '../src/core/media-command';
import { projectToText } from '../src/core/text-script';
import { storyFlowVoiceWav } from '../tests/fixtures/story-flow-editor';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { closeLineSheet, lineSheetDialog, openLineSheet } from './lib/line-sheet-workspace';

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const number = async (scope: Page | Locator, name: string, value: number) => { const field = scope.getByLabel(name, { exact: true }); await field.fill(String(value)); await field.press('Tab'); };
async function alignedKeys(rows: Locator) {
  const geometry = await rows.evaluateAll(elements => elements.flatMap(element => {
    const row = element.getBoundingClientRect();
    return Array.from(element.querySelectorAll('.property-frame-marker')).map(marker => {
      const frame = marker.getBoundingClientRect();
      return { label: marker.getAttribute('aria-label'), offset: Math.abs(frame.y + frame.height / 2 - row.y - row.height / 2), above: row.top - frame.top, below: frame.bottom - row.bottom };
    });
  }));
  assert.ok(geometry.length > 0);
  assert.deepEqual(geometry.filter(frame => frame.offset > 1 || frame.above > 1 || frame.below > 1), [], '关键帧与点击范围应居中且完整位于各自子轨内');
}
const sheetFrom = (project: Project) => {
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const sheet = passage.lines[0].actions.find(action => action.kind === 'linePerformance');
  assert.ok(sheet?.kind === 'linePerformance'); return sheet;
};
async function fixture({ projectFile }: DesktopAcceptanceFixture) {
  const project = createProject('对象轨道验收'); project.width = 960; project.height = 540;
  await fs.mkdir(path.dirname(projectFile), { recursive: true });
  await fs.writeFile(path.join(path.dirname(projectFile), 'portrait.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320"><rect x="25" y="75" width="130" height="240" rx="35" fill="#81b6c9"/><circle cx="90" cy="50" r="47" fill="#ebc08d"/></svg>', { flag: 'wx' });
  await fs.writeFile(path.join(path.dirname(projectFile), 'bell.wav'), storyFlowVoiceWav(), { flag: 'wx' });
  project.assets.push({ id: 'portrait', name: '合成立绘', kind: 'image', path: 'portrait.svg', width: 180, height: 320 }, { id: 'bell', name: '铃声', kind: 'audio', path: 'bell.wav' });
  project.characters = [{ id: 'hero', name: '晓岚', color: '#81b6c9', defaultExpressionId: 'normal', expressions: [{ id: 'normal', name: '通常', assetId: 'portrait' }], actorMotions: [
    { id: 'sway', name: '摇摆', phase: 'any', duration: 2, amount: 1, curves: { rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: 12, easing: 'ease' }] } },
  ] }];
  const visual = createMediaVisual('image', 'portrait', { instanceId: 'picture', duration: 4, x: .78, scale: .25 });
  visual.name = '纸片'; visual.curves = { opacity: [{ at: 0, value: .2, easing: 'linear' }, { at: 2, value: 1, easing: 'ease' }] };
  const sheet: LinePerformance = { kind: 'linePerformance', id: 'sheet', name: '一起出发', waitForEnd: false, tracks: [
    { id: 'actor', name: '晓岚', kind: 'actor', characterId: 'hero' }, { id: 'image', name: '纸片', kind: 'image' }, { id: 'sound', name: '铃声', kind: 'sound' }, { id: 'text', name: '台词', kind: 'dialogue' },
  ], cues: [
    { id: 'first', trackId: 'actor', at: 0, action: { kind: 'playActorMotion', characterId: 'hero', wait: false, motion: { source: 'inline', duration: 1, curves: { x: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: .1, easing: 'ease' }] } } } },
    { id: 'second', trackId: 'actor', at: 1.5, action: { kind: 'playActorMotion', characterId: 'hero', wait: false, motion: { source: 'inline', duration: 1, curves: { x: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: -.05, easing: 'linear' }] } } } },
    { id: 'shared', trackId: 'actor', at: 3, action: { kind: 'playActorMotion', characterId: 'hero', wait: false, motion: { source: 'preset', id: 'sway', duration: 1 } } },
    { id: 'picture', trackId: 'image', at: 0, action: visual },
    { id: 'bell', trackId: 'sound', at: .6, action: { kind: 'sound', assetId: 'bell' } },
    { id: 'dialogue', trackId: 'text', at: 0, action: { kind: 'lineText' } },
  ] };
  project.nodes.find(node => node.kind === 'passage')!.lines = [{ id: 'line', speakerId: 'hero', text: '我们一起出发。', actions: [
    { kind: 'show', characterId: 'hero', expressionId: 'normal', x: .4, y: .9, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none', actorMotion: false }, sheet,
  ] }];
  project.scriptText = { format: 'vns-text-1', content: projectToText(project) };
  return withAuthorWorkflowFormat(project);
}
async function characters(page: Page) {
  await page.locator('[data-workspace-tab="characters"]').click();
  await page.locator('.character-item[data-character-id="hero"] > button:first-child').click();
  await page.getByRole('tab', { name: '角色动画', exact: true }).click();
  return page.getByRole('tabpanel', { name: '角色动画', exact: true });
}
async function sentence(page: Page) {
  await page.locator('[data-workspace-tab="script"]').click();
  await button(page.getByRole('group', { name: '剧本编辑模式' }), '文本编辑').click();
  const input = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
  await input.evaluate((element: HTMLTextAreaElement) => { const at = element.value.indexOf('我们一起出发。'); if (at < 0) throw Error('夹具正文不存在'); element.focus(); element.setSelectionRange(at, at); });
  await input.press('ArrowRight'); await openLineSheet(page);
  return lineSheetDialog(page).getByRole('region', { name: '本句演出时间轴', exact: true });
}
async function actorChecks(context: DesktopAcceptanceContext) {
  const { page } = context; let panel = await characters(page);
  const source = await context.read();
  await context.check('角色主轨默认只显示对象，展开不改工程与播放头', async () => {
    await expect(panel.locator('.actor-motion-object-row')).toHaveCount(1);
    await expect(panel.locator('.actor-motion-lane')).toHaveCount(0);
    await expect(panel.locator('.actor-motion-values input')).toHaveCount(5);
    await number(panel, '播放头（秒）', .5);
    await context.capture('01-actor-object-dark');
    await button(panel, '展开晓岚关键帧').click();
    await expect(panel.locator('.actor-motion-lane')).toHaveCount(1);
    await expect(panel.locator('.actor-motion-lane')).toHaveAttribute('data-property', 'rotation');
    await alignedKeys(panel.locator('.actor-motion-lane'));
    await expect(panel.getByLabel('播放头（秒）', { exact: true })).toHaveValue('0.5');
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    await button(panel, '收起晓岚关键帧').click();
    assert.deepEqual((await context.read()).characters, source.characters);
  });
  await context.check('折叠时参数自动打帧，展开只显示已设属性，关键帧编辑可撤销', async () => {
    await number(panel, '横向位置（%）', 65);
    await expect(panel.locator('.actor-motion-lane')).toHaveCount(0);
    await button(panel, '展开晓岚关键帧').click();
    await expect(panel.locator('.actor-motion-lane')).toHaveCount(2);
    await expect(panel.locator('.actor-motion-lane input, .actor-motion-lane select')).toHaveCount(0);
    const horizontal = panel.locator('.actor-motion-lane[data-property=x]');
    await expect(horizontal.locator('.property-frame-marker')).toHaveCount(2);
    await horizontal.locator('.property-frame-marker').last().click({ button: 'right' });
    await page.getByRole('menuitem', { name: '瞬切', exact: true }).click();
    await expect(horizontal.locator('[data-easing=step]')).toHaveCount(1);
    await context.save();
    await button(page, '撤销').click(); await expect(horizontal.locator('[data-easing=step]')).toHaveCount(0);
    await button(page, '重做').click(); await expect(horizontal.locator('[data-easing=step]')).toHaveCount(1);
    await context.capture('02-actor-children-dark');
  });
  await context.check('角色子轨拖帧与取消保留数值，收起不丢帧，浅色窄窗口可用', async () => {
    const marker = panel.locator('.actor-motion-lane[data-property=x] .property-frame-marker').last();
    await marker.scrollIntoViewIfNeeded(); const bounds = await marker.boundingBox(); assert.ok(bounds);
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2); await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2 + 24, bounds.y + bounds.height / 2, { steps: 5 }); await page.keyboard.press('Escape'); await page.mouse.up();
    await expect(marker).toHaveAttribute('data-time', '0.5');
    await marker.focus(); await marker.press('ArrowRight'); await expect(marker).toHaveAttribute('data-time', '0.51');
    await context.save(); await button(panel, '收起晓岚关键帧').click();
    await context.setTheme('codexLight'); await context.setWindowWidth(1024);
    await expect(panel.locator('.actor-motion-lane')).toHaveCount(0); await expect(page.locator('.dirty-dot')).toHaveCount(0);
    await context.capture('03-actor-collapsed-light');
    await button(panel, '展开晓岚关键帧').click();
    await context.assertNoHorizontalOverflow('角色动画窄窗', panel.locator('.actor-motion-studio'));
    await alignedKeys(panel.locator('.actor-motion-lane'));
    await context.capture('04-actor-expanded-light');
    const saved = await context.read(); await context.reopen(); panel = await characters(context.page);
    await expect(panel.locator('.actor-motion-lane')).toHaveCount(0);
    assert.deepEqual((await context.read()).characters, saved.characters);
    await button(panel, '展开晓岚关键帧').click();
    await expect(panel.locator('.actor-motion-lane[data-property=x] [data-time="0.51"]')).toHaveCount(1);
  });
}
async function lineChecks(context: DesktopAcceptanceContext) {
  const { page } = context; let panel = await sentence(page);
  const row = (id: string) => panel.locator(`.line-sheet-row[data-track-id="${id}"]`);
  const children = () => panel.locator('.line-motion-property');
  const original = await context.read();
  await context.check('本句演出主行仅对象，选片段不会自动展开，查看没有工程修改', async () => {
    await expect(panel.locator('.line-sheet-row')).toHaveCount(4);
    await expect(children()).toHaveCount(0);
    await panel.locator('[data-cue-id=first]').click(); await expect(children()).toHaveCount(0);
    await expect(row('sound').locator('.timeline-object-disclosure')).toBeDisabled();
    await expect(row('text').locator('.timeline-object-disclosure')).toBeDisabled();
    await context.capture('05-line-objects-dark');
    await row('actor').locator('.timeline-object-disclosure').click();
    await expect(children()).toHaveCount(2);
    await expect(panel.locator('[data-motion-property=x] .property-frame-marker')).toHaveCount(4);
    await expect(panel.locator('[data-motion-property=rotation] .property-frame-marker')).toHaveCount(2);
    await alignedKeys(children());
    await row('sound').locator('.timeline-object-select').click(); await expect(children()).toHaveCount(2);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    assert.deepEqual(sheetFrom(await context.read()), sheetFrom(original));
    await context.capture('06-line-actor-children-dark');
  });
  await context.check('同对象多片段同属性只占一行，各自关键帧保持所属片段与绝对时刻', async () => {
    const second = panel.locator('[data-motion-property=x] [data-motion-cue=second] .property-frame-marker').last();
    await second.click({ button: 'right' }); await page.getByRole('menuitem', { name: '瞬切', exact: true }).click();
    await expect(second).toHaveAttribute('data-easing', 'step');
    await expect(panel.getByLabel('选择轨道触发点', { exact: true })).toHaveValue('second');
    await expect(panel.getByLabel('本句播放头（秒）', { exact: true })).toHaveValue('2.5');
    await expect(panel.locator('[data-motion-cue=first] [data-easing=step]')).toHaveCount(0);
    await second.click({ button: 'right' }); await page.getByRole('menuitem', { name: '复制关键帧', exact: true }).click();
    await expect(panel.locator('[data-motion-property=x] [data-motion-cue=second] .property-frame-marker')).toHaveCount(3);
    await expect(children()).toHaveCount(2);
    await row('actor').locator('.timeline-object-disclosure').click(); await expect(children()).toHaveCount(0);
    await row('image').locator('.timeline-object-select').click();
    await row('actor').locator('.timeline-object-disclosure').click(); await expect(children()).toHaveCount(2);
  });
  await context.check('共享预设展开只读，点击定位后仅改本次可编辑且不改库中原动画', async () => {
    const shared = panel.locator('[data-motion-cue=shared] .property-frame-marker').last();
    await shared.click({ button: 'right' }); await expect(page.getByRole('menuitem', { name: '删除关键帧', exact: true })).toBeDisabled(); await page.keyboard.press('Escape');
    await expect(panel.getByLabel('选择轨道触发点', { exact: true })).toHaveValue('shared');
    await button(panel, '仅改本次').click();
    await expect(panel.locator('[data-motion-cue=shared]')).toHaveAttribute('data-readonly', 'false');
    await shared.click({ button: 'right' }); await page.getByRole('menuitem', { name: '瞬切', exact: true }).click();
    await expect(shared).toHaveAttribute('data-easing', 'step');
  });
  await context.check('图片子轨独立展开与编辑，双主题帧菜单完整，空属性不占轨道', async () => {
    await row('image').locator('.timeline-object-disclosure').click();
    await expect(children()).toHaveCount(3);
    const frame = panel.locator('[data-motion-cue=picture] .property-frame-marker').last();
    await frame.focus(); await frame.press('ArrowLeft'); await expect(frame).toHaveAttribute('data-time', '1.99');
    await expect(panel.getByLabel('选择轨道触发点', { exact: true })).toHaveValue('picture');
    await context.capture('07-line-mixed-children-dark');
    await closeLineSheet(page); await context.save();
    await context.setTheme('codexLight'); await context.setWindowWidth(1024); panel = await sentence(page);
    await row('actor').locator('.timeline-object-disclosure').click(); await row('image').locator('.timeline-object-disclosure').click();
    await expect(children()).toHaveCount(3); await expect(children().locator('input,select')).toHaveCount(0);
    await alignedKeys(children());
    await context.capture('08-line-mixed-children-light');
    await panel.locator('[data-motion-cue=picture] .property-frame-marker').last().click({ button: 'right' });
    await context.assertPopoverFits('本句图片帧菜单', page.getByRole('menu', { name: /^关键帧操作/ }));
    await context.capture('09-line-key-menu-light'); await page.keyboard.press('Escape');
    await closeLineSheet(page);
    const saved = await context.save(), sheet = sheetFrom(saved);
    assert.deepEqual(saved.characters, original.characters);
    const originalSheet = sheetFrom(original);
    assert.deepEqual(sheet.cues.find(cue => cue.id === 'first'), originalSheet.cues.find(cue => cue.id === 'first'));
    assert.deepEqual(sheet.cues.find(cue => cue.id === 'bell'), originalSheet.cues.find(cue => cue.id === 'bell'));
    await context.reopen(); panel = await sentence(context.page);
    await expect(children()).toHaveCount(0); assert.deepEqual(sheetFrom(await context.read()), sheet);
    await closeLineSheet(context.page);
  });
}

await runDesktopAcceptance({ label: '对象轨道', artifactFolder: 'object-timeline-tracks-2026-12-01', modules: {
  actor: { fixture, run: actorChecks }, line: { fixture, run: lineChecks },
} });
