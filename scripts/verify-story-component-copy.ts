import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { RuntimeEvent } from '../src/core/bridge';
import { defaultShowCharacter } from '../src/core/character-presets';
import { linePreviewSnapshot } from '../src/core/line-preview';
import type { Project } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { addSceneObject } from '../src/core/scene-world';
import { attachStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { storyObjectKey } from '../src/core/story-object-schema';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { godotComponentsFixture } from './lib/godot-components-fixture';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { observeEditorPreview } from './lib/module-dialogue-workflow';
import { openStoryMode } from './lib/story-workspace';
import { workbenchSaveState } from './lib/ui-design-controls';

const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const actor = (instanceId: string) => ({ kind: 'actor', characterId: 'keeper', instanceId } as const);
const actorLabel = (number: number) => '角色 · 守灯人 · 第 ' + number + ' 个';
const instance = (position: RuntimeEvent | undefined, mountId: string) => position?.componentWatch?.instances.find(item => item.mountId === mountId);
const counter = (project: Project, id: string) => {
  const owner = project.storyObjects?.find(object => storyObjectKey(object.target) === storyObjectKey(actor(id)));
  assert.ok(owner && owner.components.length === 1);
  return owner.components[0];
};

async function fixture({ projectFile }: DesktopAcceptanceFixture) {
  const project = godotComponentsFixture();
  const [first, , listener] = project.gameRuntime!.objects;
  delete project.gameRuntime;
  project.ui.customPages = [];
  project.playerDefaults = { textSpeed: 0 };
  const portrait = new PNG({ width: 100, height: 190 });
  portrait.data.fill(Buffer.from([250, 220, 154, 255]));
  const directory = path.join(path.dirname(projectFile), 'assets');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'keeper.png'), PNG.sync.write(portrait), { flag: 'wx' });
  project.assets.push({ id: 'portrait', name: '守灯人', kind: 'image', path: 'assets/keeper.png', width: 100, height: 190 });
  project.characters.push({ id: 'keeper', name: '守灯人', color: '#ffdca5', expressions: [{ id: 'idle', name: '通常', assetId: 'portrait' }] });
  const show = (instanceId: string) => defaultShowCharacter({ characterId: 'keeper', instanceId, expressionId: 'idle',
    lifetime: 'persistent', presetId: instanceId === '1' ? 'left' : 'right', wait: false, transition: 'none', duration: 0 });
  const note = createVisualObject('text');
  Object.assign(note, { instanceId: 'note', name: '纸条', text: '约定', persistent: true });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'arrival', text: '窗边映着守灯人的身影。', actions: [show('1'), show('2'), note] }];
  const scene = { kind: 'scene', sceneId: passage.sceneId } as const;
  const record = listener.components[0].behavior!;
  attachStoryObjectBlueprint(project, scene, record.graphId).behavior.inputs = record.inputs;
  const clock = first.components[0].behavior!;
  attachStoryObjectBlueprint(project, actor('1'), clock.graphId).behavior.inputs = clock.inputs;
  project.blueprints.find(graph => graph.id === clock.graphId)!.name = '在场计数器';
  return withAuthorWorkflowFormat(addSceneObject(project, scene.sceneId, { id: 'lamp', name: '灯塔' }));
}

async function open(page: Page) {
  await openStoryMode(page, 'script');
  await page.locator('#line-arrival .dialogue-input').click();
  await button(page.getByRole('region', { name: '本句快捷操作' }), '在场组件').click();
  const dialog = page.getByRole('dialog', { name: '在场组件', exact: true });
  const card = dialog.getByRole('article', { name: '在场计数器' });
  const value = card.getByLabel('起始值 值', { exact: true });
  const binding = card.getByLabel('当前值参数 作品变量', { exact: true });
  return { dialog, card, value, binding, close: button(dialog, '关闭在场组件') };
}

async function run(context: DesktopAcceptanceContext) {
  const { check, capture, evidence } = context;
  const initial = await context.read();
  const original = counter(initial, '1');
  let secondId = '', variableId = '';
  await check('从第一个角色复制到第二个角色，撤销与重做同时处理参数和挂载', async () => {
    await context.setTheme('codexDark');
    const { page } = context;
    const { dialog, card, value, binding, close } = await open(page);
    await button(dialog, actorLabel(1)).click();
    await button(card, '复制到…').click();
    const target = card.getByRole('combobox', { name: '复制目标', exact: true });
    const options = await target.locator('option').allTextContents();
    assert.ok(options.includes(actorLabel(2)) && !options.includes(actorLabel(1)));
    assert.ok(options.includes('道具 · 纸条') && options.some(name => name.startsWith('场景对象 · 灯塔')));
    assert.ok(options.some(name => name.startsWith('场景 · ')));
    await target.selectOption({ label: actorLabel(2) });
    await expect(card.getByRole('combobox', { name: '可写参数' })).toHaveValue('independent');
    await context.assertNoHorizontalOverflow('复制设置', card.locator('.story-component-copy'));
    await capture('01-copy-dark', dialog);
    await button(card, '确认复制').click();
    await expect(button(dialog, actorLabel(2))).toHaveAttribute('aria-pressed', 'true');
    await expect(card).toBeFocused();
    await expect(value).toHaveValue('10');
    secondId = (await card.getAttribute('data-story-component'))!;
    variableId = await binding.inputValue();
    assert.ok(secondId && secondId !== original.id && variableId && variableId !== 'value_a');
    await close.press('Control+z');
    await expect(card).toHaveCount(0);
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
    await close.press('Control+y');
    await expect(card).toHaveAttribute('data-story-component', secondId);
    await expect(binding).toHaveValue(variableId);
    await value.fill('24');
    await value.blur();
    await binding.selectOption('value_b');
    await expect(binding).toHaveValue('value_b');
    await close.press('Control+z');
    await expect(binding).toHaveValue(variableId);
    await expect(value).toHaveValue('24');
    await page.keyboard.press('Control+s');
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false', { timeout: 30000 });
    await expect(workbenchSaveState(page)).toHaveText('已保存');
    const saved = await context.read();
    assert.deepEqual(validateProject(saved).filter(item => item.severity === 'error'), []);
    assert.deepEqual(saved.blueprints, initial.blueprints);
    assert.deepEqual(counter(saved, '1'), original);
    assert.equal(counter(saved, '2').graphId, original.graphId);
    assert.equal(saved.variables.length, initial.variables.length + 2);
    const nodeId = saved.nodes.find(node => node.kind === 'passage')!.id;
    const preview = linePreviewSnapshot(saved, { nodeId, lineId: 'arrival' }).context;
    assert.equal(preview.incomplete, false);
    assert.deepEqual([preview.variables.value_a, preview.variables[variableId], preview.variables.message_sum], [10, 24, 34]);
    evidence.static = { variableId, secondId, original: original.id, variables: preview.variables };
    await close.click();
    await page.evaluate(id => localStorage.setItem('vns:preview-settings:' + id, JSON.stringify({ engine: 'godot', mode: 'embedded' })), saved.id);
    await context.reopen();
  });
  await check('重开后保留独立初值与可写参数，切换共用模式后可以单步撤销', async () => {
    await context.setTheme('codexLight');
    const { dialog, card, value, binding, close } = await open(context.page);
    await button(dialog, actorLabel(2)).click();
    await expect(card).toHaveAttribute('data-story-component', secondId);
    await expect(value).toHaveValue('24');
    await expect(binding).toHaveValue(variableId);
    await card.scrollIntoViewIfNeeded();
    await capture('02-reopen-light', dialog);
    await button(card, '复制到…').click();
    await card.getByRole('combobox', { name: '复制目标' }).selectOption({ label: '道具 · 纸条' });
    await card.getByRole('combobox', { name: '可写参数' }).selectOption('shared');
    await button(card, '确认复制').click();
    await expect(button(dialog, '道具 · 纸条')).toHaveAttribute('aria-pressed', 'true');
    await expect(binding).toHaveValue(variableId);
    await close.press('Control+z');
    await expect(card).toHaveCount(0);
    await close.click();
  });
  await check('Godot 实窗两个实例分别计时和写入，消息仍由原场景接收', async () => {
    const { page } = context;
    const preview = await observeEditorPreview(page);
    await page.locator('#line-arrival .dialogue-input').click();
    const game = await preview.start(() => button(page, '从本句').click());
    try {
      await expect.poll(() => instance(game.position(), secondId)?.timers.tick,
        { timeout: 15000 }).toBeGreaterThan(0);
      const position = game.position()!;
      const { componentWatch, variables } = position;
      assert.ok(componentWatch && variables);
      for (const [id, seed, parameter] of [[original.id, 10, 'value_a'], [secondId, 24, variableId]] as const) {
        const item = instance(position, id);
        assert.ok(item?.active && item.graphId === original.graphId && item.timers.tick > 0);
        assert.equal(item.state.base, seed);
        assert.equal(variables[parameter], seed + item.timers.tick);
      }
      assert.equal(variables.message_sum, 34);
      evidence.godot = { componentWatch, variables };
    } finally { await game.stop(); }
  });
}

await runDesktopAcceptance({ artifactFolder: 'story-component-copy', label: '在场组件复用', modules: { copy: { fixture, run } } });
