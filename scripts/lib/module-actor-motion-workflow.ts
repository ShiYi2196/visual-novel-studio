import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { actorKey } from '../../src/core/actor-instance';
import type { ProjectSession } from '../../src/core/bridge';
import { characterMotionSheet, updateCharacterMotionSheet } from '../../src/core/character-motion-authoring';
import { defaultShowCharacter } from '../../src/core/character-presets';
import type { ActorMotionDefinition, Project } from '../../src/core/model';
import { actorMotionCompositionFormat, requireProjectFormat } from '../../src/core/project-format';
import { validateProject } from '../../src/core/validate';
import { loadProject } from '../../src/desktop/project-store';
import { saveAuthorUiFixture, type AuthorUiFixture, type AuthorUiShot } from './author-ui-desktop-fixture';
import { prepareDialogueFixture } from './module-dialogue-workflow';

type Workflow = {
  app: ElectronApplication; page: Page; shot: AuthorUiShot; fixture: AuthorUiFixture;
  save: () => Promise<ProjectSession>; chooseFile: (file: string) => Promise<void>;
};

const lines = (project: Project) => project.nodes.find(node => node.kind === 'passage')!.lines;
const second = { characterId: 'heroine', instanceId: '2' };

async function prepareMotionFixture(context: AuthorUiFixture) {
  const project = await prepareDialogueFixture(context);
  project.name = '镜中人与回声';
  const turn: ActorMotionDefinition = { id: 'turn', name: '轻轻转身', phase: 'any', duration: .35, amount: 1,
    curves: { rotation: [{ at: 0, mode: 'add', value: 0, easing: 'linear' }, { at: 1, mode: 'add', value: 5, easing: 'ease' }] } };
  const actorMotions = [turn];
  project.characters.push({ id: 'friend', name: '小满', color: '#305968', expressions: [{ id: 'think', name: '思考', assetId: 'thinking' }], actorMotions });
  const combo = { ...turn, id: 'turn_twice', name: '回头再看一眼' };
  const sheet = characterMotionSheet(project, 'friend', combo);
  sheet.cues.push({ id: 'again', at: turn.duration, trackId: sheet.tracks[0].id,
    action: { kind: 'playActorMotion', characterId: 'friend', motion: { source: 'preset', id: turn.id }, wait: false } });
  actorMotions.push(updateCharacterMotionSheet(project, 'friend', combo, sheet));
  const [first] = lines(project);
  first.text = '镜子里的我也会点头吗？';
  first.speakerId = 'heroine';
  first.actions = [
    { kind: 'background', assetId: 'road', transition: 'none' },
    defaultShowCharacter({ presetId: 'left', lifetime: 'persistent', transition: 'none' }),
    defaultShowCharacter({ ...second, expressionId: 'wonder', presetId: 'right', transition: 'none' }),
    { kind: 'startDialogue' },
  ];
  lines(project).push({ id: 'answer', speakerId: 'friend', text: '要不，再试一遍？', actions: [
    defaultShowCharacter({ presetId: 'right', transition: 'none' }),
    { kind: 'playActorMotion', characterId: 'friend', motion: { source: 'preset', id: turn.id, duration: 1.2, amount: .75 }, wait: false },
  ] });
  requireProjectFormat(project, actorMotionCompositionFormat);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  return project;
}

export async function verifyActorMotionWorkflow({ app, page, shot, save, chooseFile, fixture }: Workflow) {
  const root = await fs.realpath(fixture.fixtureDirectory);
  assert.equal(root, fixture.fixtureDirectory);
  assert.equal(await app.evaluate(() => process.env.VNS_TEST_ROOT), root);
  const isolated = await saveAuthorUiFixture(await fs.mkdtemp(path.join(root, 'actor-motion-')), '本句角色动画', prepareMotionFixture);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const actions = page.getByRole('region', { name: '本句快捷操作' });
  const action = (name: string) => actions.getByRole('button', { name, exact: true });
  const history = (name: '撤销' | '重做') => page.locator('.header-actions').getByRole('button', { name, exact: true }).click();
  const panel = actions.getByRole('group', { name: '本句角色动画' });
  const actor = panel.getByRole('combobox', { name: '在场角色' });
  const motion = panel.getByRole('combobox', { name: '播放动画' });
  const wait = panel.getByRole('checkbox', { name: '等待动画结束' });
  const inputs = page.locator('.story-module-workspace .dialogue-input');
  const open = async (index: number) => {
    await inputs.nth(index).click();
    if (await action('角色').getAttribute('aria-expanded') !== 'true') await action('角色').click();
    if (await action('角色动画').getAttribute('aria-pressed') !== 'true') await action('角色动画').press('Enter');
    await expect(panel).toBeVisible();
  };
  const capture = async (name: string) => {
    await panel.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await expect(motion).toBeInViewport({ ratio: .95 });
    await expect(panel.getByRole('status')).toBeInViewport({ ratio: .95 });
    await expect.poll(() => actions.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => panel.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return [...element.querySelectorAll('select, button, label')].every(field => {
        const box = field.getBoundingClientRect();
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1 && box.height >= 26 && getComputedStyle(field).visibility === 'visible'
          && (field.tagName !== 'SELECT' || box.width >= 150);
      });
    })).toBe(true);
    await shot(name);
  };
  const theme = async (light: boolean) => {
    await button('作品设置').click();
    const dialog = page.getByRole('dialog', { name: '作品设置', exact: true });
    await dialog.getByRole('button', { name: '编辑器外观', exact: true }).click();
    await dialog.getByRole('group', { name: '编辑器配色' }).getByRole('button', { name: light ? /^浅色/ : /^深色/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-editor-light', String(light));
    await dialog.getByRole('button', { name: '关闭作品设置' }).click();
    await expect(dialog).toHaveCount(0);
  };
  const savedProject = async () => {
    const session = await save();
    assert.equal(session.path, isolated.projectFile);
    const disk = await loadProject(isolated.projectFile, isolated.project.id);
    assert.ok(!disk.recovered);
    assert.deepEqual(lines(disk.project), lines(session.project));
    assert.deepEqual(validateProject(disk.project).filter(issue => issue.severity === 'error'), []);
    return disk.project;
  };
  await chooseFile(isolated.projectFile);
  await button('打开工程').click();
  await expect(page.locator('.project-title strong')).toHaveText(isolated.project.name);
  await expect(inputs.first()).toHaveValue(lines(isolated.project)[0].text);
  await expect(page.locator('html')).toHaveAttribute('data-editor-light', 'false');
  await open(0);
  await expect(actor.locator('option')).toHaveText(['阿宁 · 第 1 个', '阿宁 · 第 2 个']);
  await actor.selectOption(actorKey(second));
  await expect(panel).toContainText('还没有动画');
  await expect(motion.locator('optgroup[label="新建常用动作"] option[value="starter:nod"]')).toContainText('新建「点头」');
  await motion.selectOption('starter:nod');
  await expect(panel.getByRole('status')).toContainText('0.48 秒');
  await expect(page.locator('.workbench-save-state')).toHaveText('已保存');
  await wait.press('Escape');
  await expect(motion).toHaveValue('');
  await expect(motion).toBeFocused();
  await motion.selectOption('starter:nod');
  await wait.press('Space');
  await expect(wait).toBeChecked();
  await capture('actor-motion-starter');
  await action('新建并添加').press('Enter');
  await expect(action('移除动画')).toBeEnabled();
  const id = await motion.inputValue();
  assert.ok(id && !id.startsWith('starter:'));
  await history('撤销');
  await expect(motion).toHaveValue('');
  await expect(motion.locator('optgroup[label="已有动画"]')).toHaveCount(0);
  await expect(page.locator('.workbench-save-state')).toHaveText('已保存');
  await history('重做');
  await expect(actor).toHaveValue(actorKey(second));
  await expect(motion).toHaveValue(id);
  await expect(wait).toBeChecked();
  await wait.uncheck();
  await action('应用修改').click();
  const created = await savedProject();
  const chips = page.locator('.line-effect-chip[data-action-kind="playActorMotion"]');
  await expect(chips.first()).toContainText('阿宁 · 第 2 个 · 点头 · 0.48 秒');
  const library = created.characters.find(item => item.id === 'heroine')!.actorMotions!;
  assert.deepEqual(library.map(item => [item.id, item.name]), [[id, '点头']]);
  const source = lines(isolated.project)[0];
  assert.deepEqual(lines(created)[0].actions, [...source.actions.slice(0, -1),
    { kind: 'playActorMotion', ...second, motion: { source: 'preset', id }, wait: false }, source.actions.at(-1)]);
  await actor.selectOption('heroine');
  await expect(motion).toHaveValue('');
  await motion.selectOption(id);
  await action('添加动画').click();
  await expect(action('角色动画')).toContainText('· 2');
  await history('撤销');
  await expect(motion).toHaveValue('');
  await motion.selectOption('starter:nod');
  await actor.selectOption(actorKey(second));
  await expect(motion).toHaveValue(id);
  await expect(page.locator('.workbench-save-state')).toHaveText('已保存');
  await open(1);
  await expect(actor).toHaveValue('friend');
  await expect(motion).toHaveValue('turn');
  await motion.selectOption('turn_twice');
  await expect(panel.getByRole('status')).toContainText('组合动画：1 条轨道、2 个触发点');
  await expect(panel.getByRole('status')).toContainText('本句 1.2 秒（保留原时长） · 保留幅度 0.75');
  await wait.check();
  await action('应用修改').click();
  await history('撤销');
  await expect(motion).toHaveValue('turn');
  await expect(wait).not.toBeChecked();
  await history('重做');
  await expect(motion).toHaveValue('turn_twice');
  const updated = await savedProject();
  assert.deepEqual(lines(updated)[1].actions[1], { kind: 'playActorMotion', characterId: 'friend',
    motion: { source: 'preset', id: 'turn_twice', duration: 1.2, amount: .75 }, wait: true });
  assert.deepEqual(updated.characters, created.characters);
  await expect(chips.last()).toContainText('小满 · 回头再看一眼 · 1.2 秒 · 等待结束');
  await capture('actor-motion-combo');
  const handle = await app.browserWindow(page);
  const original = await handle.evaluate(window => window.getContentSize());
  try {
    await theme(true);
    await handle.evaluate(window => window.setContentSize(1040, 680));
    await expect.poll(() => page.evaluate(() => Math.abs(innerWidth - 1040) <= 1 && Math.abs(innerHeight - 680) <= 1)).toBe(true);
    await open(1);
    await expect(motion).toHaveValue('turn_twice');
    await capture('compact-actor-motion');
    await open(0);
    await expect(actor).toHaveValue(actorKey(second));
    await action('移除动画').click();
    await expect(motion).toHaveValue('');
    await expect(motion).toBeFocused();
    await history('撤销');
    await expect(motion).toHaveValue(id);
    await history('重做');
    const removed = await savedProject();
    assert.deepEqual(lines(removed)[0], source);
    assert.deepEqual(lines(removed)[1], lines(updated)[1]);
    assert.deepEqual(removed.characters, created.characters);
  } finally {
    await handle.evaluate((window, size) => window.setContentSize(size[0], size[1]), original).finally(() => handle.dispose());
    await theme(false);
  }
  console.log('模块编辑：角色实例、新建常用动作、组合动画、等待、撤销重做、保存重读和双主题窄屏检查通过。');
}
