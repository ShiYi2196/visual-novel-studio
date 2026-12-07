import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat, uiAnimationPresetProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph } from '../../src/core/ui-logic';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { expectWorkbenchSaved, openUiPageSettings, workbenchSaveState } from './ui-design-controls';
import { uiPreviewPlacement } from './ui-preview-window';

const name = '侧移并旋转', target = 'preset_acceptance_window';

export const uiAnimationPresetsAcceptance: PagePresetsDesktopModule = {
  fixture: ({ name }) => {
    const project = createProject(name);
    project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
    project.ui.components.push({ id: target, name: '预设目标窗口', kind: 'panel', page: 'main', objectRoot: true, text: '', x: .25, y: .25, width: .5, height: .4 },
      { id: target + '_label', name: '预演文字', kind: 'text', objectId: target, page: 'main', text: '预设目标窗口', x: 0, y: 0, width: 1, height: 1, style: { background: '#245868', textColor: '#ffffff', fontSize: 34, align: 'center' } });
    createUiEventGraph(project, 'ui:main', '预设调用');
    requireProjectFormat(project, pageAndBindingFormat(project));
    return project;
  },
  run: async context => {
    const page = () => context.page, workspace = () => page().locator('.ui-workspace:visible');
    const button = (label: string) => workspace().getByRole('button', { name: label, exact: true });
    const field = (label: string) => workspace().getByLabel(label, { exact: true });
    const shelf = () => workspace().getByRole('region', { name: '动画时间轴', exact: true });
    const picker = () => shelf().getByLabel('选择动画预设', { exact: true });
    const sheet = () => shelf().locator('[data-ui-motion-timeline="preset"]');
    const stage = () => field('界面设计画布').locator(`[data-animation-preview="${target}"]`);
    const frame = (property: string, time: number) => sheet().locator(`[data-animation-track="${property}"] [data-time="${time}"]`);
    const open = async () => {
      const toggle = shelf().getByRole('button', { name: '动画', exact: true });
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
      const presets = shelf().getByRole('button', { name: '应用预设', exact: true });
      if (await presets.getAttribute('aria-pressed') !== 'true') await presets.click();
      await expect(sheet()).toBeVisible(); await expect(field('设计页面')).toHaveValue('main');
    };
    const close = async () => { await button('动画').click(); await expect(shelf()).toHaveAttribute('data-expanded', 'false'); };
    const setNumber = async (label: string, value: string) => { const input = field(label); await input.fill(value); await input.press('Tab'); };
    const graph = () => field('界面编辑模式').getByRole('button', { name: '事件图', exact: true }).click();
    const inspector = () => workspace().getByRole('complementary', { name: '事件图属性', exact: true });
    const captureInspector = async (theme: 'dark' | 'light') => {
      const separator = workspace().getByRole('separator', { name: '调整事件图属性栏宽度', exact: true });
      await separator.press('Home'); await expect(separator).toHaveAttribute('aria-valuenow', '199');
      assert.equal(Math.round((await inspector().boundingBox())!.width), 199);
      await context.assertNoHorizontalOverflow(`动画节点属性 ${theme} 199px`, inspector()); await context.capture(`node-properties-${theme}-199`, inspector());
    };
    const baseline = await context.read();
    let scratchId = '', presetId = '', clipId = '';

    await context.check('七种官方预设只读，在同页实际对象播放和定位关键帧不标脏', async () => {
      await context.design('ui:main'); await open(); await field('预设预览对象').selectOption(target);
      await expect(picker().locator('optgroup[label="官方预设"] option')).toHaveCount(7);
      await expect(field('动画预设名称')).toHaveAttribute('readonly', ''); await expect(button('编辑共享预设')).toHaveCount(0);
      await expect(button('另存为我的预设')).toBeEnabled(); await picker().selectOption('builtin_fade_out');
      await button('回到起点').click(); await expect(stage()).toHaveCSS('opacity', '1');
      await button('播放预览').click(); await expect(stage()).toHaveCSS('opacity', '0');
      await picker().selectOption('builtin_scale_in'); await frame('scaleX', .17).click();
      await expect(stage()).toHaveCSS('opacity', '1'); await expect(field('预设关键帧数值')).toHaveJSProperty('valueAsNumber', 1.035);
      await context.capture('official-scale-keyframe-dark', workspace()); await close();
      await expectWorkbenchSaved(page()); assert.deepEqual(await context.read(), baseline);
    });
    await context.check('页面菜单尊重输入法 Escape；共享预设名称的 Escape 只撤销未提交输入', async () => {
      const settings = await openUiPageSettings(page()), opener = settings.getByRole('button', { name: '页面更多设置', exact: true });
      await opener.click();
      const menu = page().getByRole('dialog', { name: '页面更多设置', exact: true }), action = menu.getByRole('button', { name: '查看页面数据与操作…' });
      await action.focus();
      for (const key of [{ isComposing: true }, { keyCode: 229 }]) {
        await action.dispatchEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...key }); await expect(menu).toBeVisible();
      }
      await action.dispatchEvent('compositionstart', { data: '候选' }); await action.press('Escape'); await expect(menu).toBeVisible();
      await action.dispatchEvent('compositionend', { data: '' }); await action.press('Escape'); await expect(menu).toBeHidden(); await expect(opener).toBeFocused();
      await open(); await picker().selectOption('builtin_fade_in'); await button('另存为我的预设').click();
      scratchId = await picker().inputValue(); assert.ok(scratchId && !scratchId.startsWith('builtin_'));
      const title = field('动画预设名称'), original = await title.inputValue(), cdp = await page().context().newCDPSession(page());
      try {
        await title.focus(); await title.press('Control+a'); await cdp.send('Input.imeSetComposition', { text: '候选', selectionStart: 2, selectionEnd: 2 });
        await expect(title).toHaveValue('候选'); await title.press('Escape'); await expect(shelf()).toHaveAttribute('data-expanded', 'true');
        await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
      } finally { await cdp.detach(); }
      await title.fill('未提交的名称'); await title.press('Escape'); await expect(title).toHaveValue(original);
      await expect(picker().locator('option:checked')).toHaveText(original); assert.deepEqual(await context.read(), baseline);
    });
    await context.check('无效数值阻止保存，修正后的 Ctrl+S 同时保存共享预设和页面动画', async () => {
      await button('新建页面动画').click(); clipId = await field('当前页面动画').inputValue(); assert.ok(clipId);
      await field('界面动画名称').fill('页面联存动画'); await open(); await picker().selectOption(scratchId);
      await expect(field('动画预设名称')).toHaveAttribute('readonly', ''); await button('编辑共享预设').click();
      const value = field('预设关键帧数值'), time = field('预设关键帧时间'), notice = workspace().locator('.ui-preset-notice');
      for (const invalid of ['2', '']) {
        await value.fill(invalid); await value.press('Control+s'); await expect(notice).toHaveText(/预设关键帧数值.*再保存工程/);
        await expect(value).toHaveValue(invalid); await expect(workbenchSaveState(page())).toHaveAttribute('data-unsaved', 'true'); assert.deepEqual(await context.read(), baseline);
      }
      await value.fill('.4'); await time.fill(await field('动画预设时长').inputValue()); await time.press('Control+s');
      await expect(notice).toHaveText(/预设关键帧时间.*再保存工程/); assert.deepEqual(await context.read(), baseline);
      await time.fill('0'); await value.fill('.45'); await value.press('Control+s'); await expectWorkbenchSaved(page());
      const saved = await context.read(); assert.equal(saved.ui.animationPresets?.find(item => item.id === scratchId)?.tracks[0].keys[0].value, .45);
      assert.equal(saved.ui.animations?.find(item => item.id === clipId)?.name, '页面联存动画');
      await button('删除动画预设').click(); await button('确认删除').click(); await expect(shelf()).toHaveAttribute('data-expanded', 'false');
      await expect(workbenchSaveState(page())).toHaveAttribute('data-unsaved', 'true');
    });
    await context.check('共享预设按工程历史编辑多轨，中间帧作用于设计画布；只读浏览保留未保存的编辑', async () => {
      await open(); await button('新建共享预设').click(); presetId = await picker().inputValue(); assert.ok(presetId && presetId !== scratchId && !presetId.startsWith('builtin_'));
      await field('动画预设名称').fill(name); await field('动画预设名称').press('Enter'); await setNumber('动画预设时长', '1');
      await field('预设预览对象').selectOption(target); await field('添加预设属性轨道').selectOption('x');
      await frame('x', 0).click(); await setNumber('预设关键帧数值', '-.15');
      await setNumber('预设播放头秒数', '.43'); await expect(field('预设预演播放头')).toHaveAttribute('aria-valuenow', '0.43');
      await button('在预设播放头添加关键帧').click(); await setNumber('预设关键帧时间', '.5'); await setNumber('预设关键帧数值', '.18');
      await field('预设关键帧缓动').selectOption('easeout'); await frame('x', .5).click();
      await expect.poll(async () => (await uiPreviewPlacement(stage())).x).toBeCloseTo(.43, 3);
      await field('添加预设属性轨道').selectOption('layoutRotation'); await frame('layoutRotation', 0).click(); await setNumber('预设关键帧数值', '-15');
      await picker().selectOption('builtin_fade_out'); await picker().selectOption(presetId); await frame('x', .5).click();
      await expect(field('预设关键帧数值')).toHaveAttribute('readonly', ''); await expect(field('预设关键帧数值')).toHaveJSProperty('valueAsNumber', .18);
      await expect(picker().locator('option:checked')).toHaveText(name); await context.capture('custom-multitrack-dark', workspace());
      assert.ok(!(await context.read()).ui.animationPresets?.some(item => item.id === presetId));
    });
    await context.check('事件图选择预设、目标、时长、倍速和等待；工程保存固化曲线与调用', async () => {
      await graph(); await workspace().locator(`[data-ui-component-id="${target}"]`).click();
      const root = inspector().locator(`[data-ui-event-component="${target}"]`);
      if (!await root.evaluate(element => (element as HTMLDetailsElement).open)) await root.locator(':scope > summary').click();
      await root.getByRole('button', { name: '播放动画预设', exact: true }).click();
      await inspector().getByLabel('播放界面动画预设 · 通用动画预设', { exact: true }).selectOption(presetId);
      await expect(inspector().getByLabel('目标对象', { exact: true })).toHaveValue(target);
      const duration = inspector().getByLabel('覆盖时长（-1 沿用预设）', { exact: true }); await duration.fill('.8'); await duration.press('Tab');
      const speed = inspector().getByLabel('播放倍速', { exact: true }); await speed.fill('2'); await speed.press('Tab');
      await inspector().getByLabel('等待播完', { exact: true }).selectOption('false'); await captureInspector('dark');
      const saved = await context.save(), preset = saved.ui.animationPresets!.find(item => item.id === presetId)!;
      assert.equal(saved.schemaVersion, Math.max(baseline.schemaVersion, uiAnimationPresetProjectFormat)); assert.equal(preset.name, name); assert.equal(preset.duration, 1);
      assert.ok(!saved.ui.animationPresets!.some(item => item.id === scratchId)); assert.equal(saved.ui.animations?.find(item => item.id === clipId)?.name, '页面联存动画');
      assert.deepEqual(preset.tracks.find(item => item.property === 'x')!.keys.map(key => [key.time, key.value]), [[0, -.15], [.5, .18], [1, 0]]);
      assert.equal(preset.tracks.find(item => item.property === 'layoutRotation')!.keys[0].value, -15); assert.deepEqual(saved.ui.components, baseline.ui.components);
      const play = saved.blueprints.flatMap(graph => graph.nodes).find(node => node.type === 'playUiAnimationPreset');
      assert.ok(play); assert.equal(play.properties.componentId, target); assert.equal(play.properties.presetId, presetId); assert.equal(play.properties.duration, .8); assert.equal(play.properties.speed, 2); assert.equal(play.properties.wait, false);
      context.evidence.authored = { preset, play: play.properties, schemaVersion: saved.schemaVersion };
    });
    await context.check('重开后可预览共享预设、受引用时不可删除，浅色199px显示正确调用', async () => {
      await context.reopen(); await context.design('ui:main'); await context.setTheme('codexLight'); await open();
      await picker().selectOption(presetId); await field('预设预览对象').selectOption(target); await frame('x', .5).click();
      await expect(field('预设关键帧数值')).toHaveJSProperty('valueAsNumber', .18); await expect(field('动画预设名称')).toHaveAttribute('readonly', '');
      await button('编辑共享预设').click(); await button('删除动画预设').click(); await button('确认删除').click();
      await expect(workspace().locator('.ui-preset-notice')).toHaveText(/仍有.*处引用/); await expect(picker()).toHaveValue(presetId);
      await expectWorkbenchSaved(page()); await context.capture('custom-multitrack-light', workspace()); await graph();
      const node = workspace().locator('.node-kind-playUiAnimationPreset'); await expect(node).toHaveCount(1); await node.locator('.graph-node-title').click();
      await expect(inspector().getByLabel('播放界面动画预设 · 通用动画预设', { exact: true })).toHaveValue(presetId); await captureInspector('light');
    });
  },
};
