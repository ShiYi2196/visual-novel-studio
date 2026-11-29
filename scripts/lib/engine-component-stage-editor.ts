import assert from 'node:assert/strict';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { createBlueprintGraph } from '../../src/core/blueprint';
import type { Project } from '../../src/core/model';
import { stageObjectId } from '../../src/core/stage-object-schema';
import { createVisualObject } from '../../src/core/visual-object';
import { openUiPreviewWindow } from './ui-preview-window';

export function addEngineComponentStageFixture(project: Project) {
  const pageId = 'qa_stage_author_page', stageDefinitionId = 'qa_stage_author_component', title = '舞台组件 · 同一实例';
  project.ui.customPages.push({ id: pageId, name: '舞台试点作者验收页', modal: true, components: [] });
  const variableId = 'qa_stage_author_strength';
  project.variables.push({ id: variableId, name: '舞台强度测试值', type: 'number', initial: 9, persistent: false });
  (project.ui.pageInterfaces ??= {})[pageId] = { version: 1, inputs: [{ id: 'strength', name: '页面初始强度', direction: 'input', required: false, dataType: 'number', defaultValue: 6 }], outputs: [] };
  const stageCharacter = project.characters.find(item => item.id === 'qa_stage_character') ?? project.characters[0];
  assert.ok(stageCharacter);
  const stageActor = project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.flatMap(line => line.actions) : []).find(action => action.kind === 'show' && action.characterId === stageCharacter.id);
  assert.ok(stageActor?.kind === 'show');
  const actorId = stageObjectId({ kind: 'actor', characterId: stageCharacter.id, instanceId: stageActor.instanceId });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage' && passage.lines.length);
  const visual = { ...createVisualObject('solid'), instanceId: 'qa_stage_author_visual', name: '舞台大纲 · 灯塔', width: .2, height: .3, duration: 0, persistent: true };
  passage.lines[0].actions.push(visual);
  const visualId = stageObjectId({ kind: 'visual', instanceId: visual.instanceId });
  const source = 'function shown(strength: number): void { setState("strength", strength); }\nfunction clicked(): void { setState("strength", getStateNumber("strength") + 1); }';
  const graph = createBlueprintGraph('function', title);
  Object.assign(graph, { id: stageDefinitionId, nodes: [], script: { language: 'vns-ts', version: 2, source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 2 })) });
  graph.exposedInputs[0].name = '强度';
  graph.componentDefinition = {
    version: 2, fields: { strength: { type: 'number', defaultValue: 2, min: 0, max: 20, step: 1, group: '初始状态', width: 'half', description: '可由当前作品变量或页面输入提供。' } },
    events: [{ id: 'shown', event: 'show', scriptFunction: 'shown' }, { id: 'clicked', event: 'click', scriptFunction: 'clicked' }],
    state: [{ id: 'strength', name: '当前强度', type: 'number', initial: 0 }],
  };
  project.blueprints.push(graph);
  return { pageId, stageDefinitionId, stageDefinitionName: title, variableId, actorId, visualId, visualName: visual.name };
}

type StageEditorCheck = ReturnType<typeof addEngineComponentStageFixture> & {
  app: ElectronApplication;
  design: (pageId: string) => Promise<void>;
  save: () => Promise<Project>;
  capture: (name: string, target?: Page) => Promise<void>;
};

export async function checkEngineComponentStage(page: Page, config: StageEditorCheck) {
  await config.design(config.pageId);
  const trigger = page.getByRole('button', { name: '页面选项', exact: true });
  const options = page.getByRole('dialog', { name: '页面选项', exact: true });
  await trigger.click();
  const details = options.locator('.ui-stage-interaction-options');
  await details.locator('summary').click();
  await expect(options.getByRole('tree', { name: '只读舞台对象大纲' })).toHaveCount(0);
  await details.getByRole('button', { name: '创建独立舞台玩法', exact: true }).click();
  const choice = details.getByLabel('选择舞台交互试点', { exact: true });
  const reopenOptions = async () => {
    if (!(await options.isVisible())) await trigger.click();
    if (!(await choice.isVisible())) await details.locator('summary').click();
  };
  await expect(choice).toBeVisible();
  const gameId = await choice.inputValue();
  assert.ok(gameId);
  await expect(details.getByText('此页的全屏背景会遮住舞台。', { exact: false })).toBeVisible();
  await details.getByRole('button', { name: '改为叠加弹窗', exact: true }).click();
  const outline = details.getByRole('tree', { name: '只读舞台对象大纲' });
  await expect(outline.locator(`[data-stage-outline-id="${config.actorId}"]`)).toHaveCount(1);
  await expect(outline.locator(`[data-stage-outline-id="${config.visualId}"]`)).toContainText(config.visualName);
  await expect(outline.locator('input, button, select, [contenteditable=true]')).toHaveCount(0);
  await details.getByLabel('添加小游戏舞台对象', { exact: true }).selectOption(config.visualId);
  await details.getByRole('button', { name: '添加到本小游戏', exact: true }).click();
  const mount = details.locator(`[data-stage-object-id="${config.visualId}"]`);
  await mount.getByLabel('启用舞台点击热区', { exact: true }).check();
  const width = mount.getByLabel(`${config.visualName}热区宽度`, { exact: true });
  await width.fill('0.36'); await width.press('Tab');
  await mount.getByLabel(`为${config.visualName}添加组件`, { exact: true }).selectOption(config.stageDefinitionId);
  await mount.getByRole('button', { name: '挂载第二版组件', exact: true }).click();
  const instance = mount.locator('[data-stage-component-id]');
  await expect(instance).toHaveCount(1);
  await expect(instance).toContainText('页面显示、点击热区');
  const strength = instance.getByLabel(`${config.stageDefinitionName} 强度`, { exact: true });
  await expect(strength).toHaveValue('2');
  const source = instance.getByLabel(`${config.stageDefinitionName} 强度 来源`, { exact: true });
  await expect(source.locator('option[value="self"],option[value="source"]')).toHaveCount(0);
  await source.selectOption('parameter');
  await instance.getByLabel(`${config.stageDefinitionName} 强度 变量`, { exact: true }).selectOption(config.variableId);
  const fromVariable = await config.save();
  assert.deepEqual(fromVariable.minigames.find(item => item.id === gameId)?.stageObjects?.[0].components[0].inputs.strength, { source: 'parameter', parameterId: config.variableId });
  await reopenOptions();
  await source.selectOption('pageInput');
  const fromPage = await config.save();
  assert.deepEqual(fromPage.minigames.find(item => item.id === gameId)?.stageObjects?.[0].components[0].inputs.strength, { source: 'pageInput', pageId: config.pageId, parameterId: 'strength' });
  await reopenOptions();
  await source.selectOption('fixed');
  await strength.fill('7'); await strength.press('Tab');
  const fieldBounds = await source.evaluate(element => {
    const field = element.closest('.field')!;
    const label = field.querySelector('.field-label')!.getBoundingClientRect();
    const control = element.getBoundingClientRect();
    const editor = element.closest('.stage-object-editor')!;
    const bounds = editor.getBoundingClientRect();
    const overflow = [...editor.querySelectorAll('*')].flatMap(child => {
      const rect = child.getBoundingClientRect();
      return rect.right > bounds.right + .5 ? [{ tag: child.tagName, class: child.getAttribute('class'), text: child.textContent?.slice(0, 80), left: rect.left - bounds.left, right: rect.right - bounds.left, width: rect.width }] : [];
    });
    return { height: field.getBoundingClientRect().height, inline: label.right <= control.left, width: editor.clientWidth, scroll: editor.scrollWidth, overflow };
  });
  assert.ok(fieldBounds.height <= 40 && fieldBounds.inline, JSON.stringify(fieldBounds));
  assert.equal(fieldBounds.scroll, fieldBounds.width, JSON.stringify(fieldBounds));
  await config.capture('stage-pilot-outline-and-component');
  const saved = await config.save();
  const game = saved.minigames.find(item => item.id === gameId);
  assert.ok(game?.blueprintId && game.stageObjects?.length === 1);
  assert.equal(game.uiPageId, config.pageId);
  assert.equal(stageObjectId(game.stageObjects[0].target), config.visualId);
  assert.equal(game.stageObjects[0].hotspot?.width, .36);
  assert.deepEqual(game.stageObjects[0].components[0].inputs.strength, { source: 'constant', value: 7 });
  assert.equal(saved.ui.customPages.find(item => item.id === config.pageId)?.opening?.presentation, 'overlay');

  if (await options.isVisible()) await trigger.click();
  const preview = await openUiPreviewWindow(config.app, page);
  await preview.getByLabel('舞台玩法预演', { exact: true }).selectOption(gameId);
  const state = preview.locator('.ui-stage-object-preview-state');
  await state.locator(':scope > summary').click();
  await expect(state.locator('[data-component-state-field="strength"]')).toHaveText('7');
  await preview.locator(`[data-stage-hotspot="${config.visualId}"]`).click();
  await expect(state.locator('[data-component-state-field="strength"]')).toHaveText('8');
  await config.capture('stage-pilot-live-component-state', preview);
  await preview.getByRole('button', { name: '恢复测试值', exact: true }).click();
  await expect(state.locator('[data-component-state-field="strength"]')).toHaveText('7');
  await expect(preview.getByText(/^预演不完整；/)).toHaveCount(0);
  await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
  await expect.poll(() => preview.isClosed()).toBe(true);
  assert.deepEqual(await config.save(), saved);

  await reopenOptions();
  await details.getByRole('button', { name: '编辑小游戏逻辑蓝图', exact: true }).click();
  await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${game.blueprintId}`);
  const expandLibrary = page.getByRole('button', { name: '展开节点库', exact: true });
  if (await expandLibrary.isVisible()) await expandLibrary.click();
  const nodeSearch = page.getByLabel('搜索蓝图节点', { exact: true });
  const nodeLibrary = page.getByLabel('节点库', { exact: true });
  for (const name of ['获取舞台对象', '读取舞台对象属性', '设置舞台对象属性', '播放舞台对象动画', '隐藏或显示舞台对象', '获取当前舞台对象']) {
    await nodeSearch.fill(name);
    await expect(nodeLibrary.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await nodeSearch.fill('获取舞台对象');
  await nodeLibrary.getByRole('button', { name: '获取舞台对象', exact: true }).click();
  await page.getByLabel('选择目标舞台对象', { exact: true }).selectOption(config.visualId);
  await config.capture('stage-pilot-blueprint-node');
  const authored = await config.save(), linkedGraph = authored.blueprints.find(item => item.id === game.blueprintId);
  assert.equal(linkedGraph?.nodes.find(item => item.type === 'getStageObject')?.properties.stageObjectId, config.visualId);
}
