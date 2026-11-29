import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph } from '../../src/core/ui-logic';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openUiPageSettings } from './ui-design-controls';

const name = '侧移并旋转', target = 'preset_acceptance_window';

export const uiAnimationPresetsAcceptance: PagePresetsDesktopModule = {
  fixture: ({ name }) => {
    const project = createProject(name);
    project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
    project.ui.components.push({ id: target, name: '预设目标窗口', kind: 'panel', page: 'main', objectRoot: true, text: '', x: .25, y: .25, width: .5, height: .4 });
    createUiEventGraph(project, 'ui:main', '预设调用');
    requireProjectFormat(project, pageAndBindingFormat(project));
    return project;
  },
  run: async context => {
    const { page, check, capture } = context;
    const button = (label: string) => page.getByRole('button', { name: label, exact: true });
    const dialog = page.getByRole('dialog', { name: '界面动画预设库', exact: true });
    const field = (label: string) => dialog.getByLabel(label, { exact: true });
    const mode = () => page.getByLabel('界面编辑模式', { exact: true });
    const graph = () => mode().getByRole('button', { name: '事件图', exact: true }).click();
    const open = () => button('动画预设…').click(), close = () => button('关闭动画预设库').click();
    const official = dialog.getByRole('region', { name: '官方预设', exact: true });
    const stage = dialog.locator('[data-ui-preset-sample]');
    const baseline = await context.read();
    let presetId = '';

    await check('七种官方预设只读；两端预演不更改工程格式', async () => {
      await context.design('ui:main'); await open();
      await expect(official.locator('[data-ui-animation-preset]')).toHaveCount(7);
      await expect(field('动画预设名称')).toHaveAttribute('readonly', '');
      await official.locator('[data-ui-animation-preset="builtin_fade_out"]').click();
      await dialog.getByRole('button', { name: '预设回到起点', exact: true }).click();
      await expect(stage).toHaveCSS('opacity', '1');
      await button('播放预设预演').click(); await expect(stage).toHaveCSS('opacity', '0');
      await official.locator('[data-ui-animation-preset="builtin_scale_in"]').click();
      await dialog.getByRole('button', { name: '选择 0.17 秒关键帧', exact: true }).click();
      await expect(stage).toHaveCSS('opacity', '1'); await capture('official-scale-keyframe-dark', dialog.locator('.ui-preset-editor'));
      await close(); const current = await context.read(); assert.deepEqual(current, baseline);
    });
    await check('页面更多菜单和动画库保留输入法取消，普通 Escape 还焦并保护草稿', async () => {
      const settings = await openUiPageSettings(page), opener = settings.getByRole('button', { name: '页面更多设置', exact: true });
      await opener.click();
      const menu = page.getByRole('dialog', { name: '页面更多设置', exact: true }), menuAction = menu.getByRole('button', { name: '查看页面数据与操作…' });
      await menuAction.focus();
      for (const key of [{ isComposing: true }, { keyCode: 229 }]) {
        await menuAction.dispatchEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...key }); await expect(menu).toBeVisible();
      }
      await menuAction.dispatchEvent('compositionstart', { data: '候选' }); await menuAction.press('Escape'); await expect(menu).toBeVisible();
      await menuAction.dispatchEvent('compositionend', { data: '' }); await menuAction.press('Escape'); await expect(menu).toBeHidden(); await expect(opener).toBeFocused();

      await open(); await button('新建预设').click();
      const title = field('动画预设名称'), cdp = await page.context().newCDPSession(page);
      try {
        await title.focus(); await title.press('Control+a'); await cdp.send('Input.imeSetComposition', { text: '候选', selectionStart: 2, selectionEnd: 2 });
        await expect(title).toHaveValue('候选'); await title.press('Escape'); await expect(dialog).toBeVisible(); await expect(button('放弃修改')).toHaveCount(0);
        await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
      } finally { await cdp.detach(); }
      await title.fill('未完成的改动'); await title.press('Escape'); await expect(button('放弃修改')).toBeVisible();
      await button('返回编辑').click(); await expect(title).toHaveValue('未完成的改动');
      await official.locator('[data-ui-animation-preset="builtin_fade_out"]').click(); await expect(button('放弃修改')).toBeVisible();
      await button('返回编辑').click(); await expect(title).toHaveValue('未完成的改动'); await close(); await button('放弃修改').click();
      assert.deepEqual(await context.read(), baseline);
    });
    await check('未应用数值不能假保存；修正后快捷键只保存预设，原生宿主不泄漏工程命令', async () => {
      await open(); await button('新建预设').click(); const value = field('预设关键帧数值'), time = field('预设关键帧时间');
      const stage = dialog.getByRole('region', { name: '我的预设', exact: true });
      const notice = dialog.locator('.ui-preset-notice');
      for (const invalid of ['2', '']) {
        await value.fill(invalid); await value.press('Control+s'); await expect(notice).toHaveText(/未保存.*预设关键帧数值/);
        await expect(value).toHaveValue(invalid); await expect(stage.locator('[data-ui-animation-preset]')).toHaveCount(0);
      }
      await value.fill('2'); await button('保存预设').click(); await expect(notice).toHaveText(/未保存.*预设关键帧数值/); await expect(value).toHaveValue('2');
      await value.fill('.4'); await time.fill(await field('动画预设时长').inputValue()); await time.press('Control+s');
      await expect(notice).toHaveText(/未保存.*预设关键帧时间/); await expect(stage.locator('[data-ui-animation-preset]')).toHaveCount(0);
      await time.fill('0'); await value.fill('.45'); await value.press('Control+s'); await expect(notice).toHaveText('预设已保存。');
      await expect(stage.locator('[data-ui-animation-preset]')).toHaveCount(1); await expect(value).toHaveJSProperty('valueAsNumber', .45);
      await field('动画预设名称').fill('宿主快捷键只保存预设');
      const leaked = await dialog.evaluate(host => {
        const keys: string[] = [], receive = (event: KeyboardEvent) => { keys.push(event.key); event.preventDefault(); event.stopPropagation(); };
        document.addEventListener('keydown', receive);
        try {
          for (const key of ['s', 'F5', 'F6', 'z', 'y']) host.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: key.length === 1, bubbles: true, cancelable: true }));
        } finally { document.removeEventListener('keydown', receive); }
        return keys;
      });
      assert.deepEqual(leaked, []); await expect(stage).toContainText('宿主快捷键只保存预设'); await expect(notice).toHaveText('预设已保存。');
      assert.deepEqual(await context.read(), baseline);
      await button('删除动画预设').click(); await button('删除预设').click(); await expect(stage.locator('[data-ui-animation-preset]')).toHaveCount(0);
      await close();
    });
    await check('独立草稿可放弃；新建预设包含多轨及中间关键帧', async () => {
      await open(); await button('另存为我的预设').click();
      await field('动画预设名称').fill('不应保存的草稿'); await close(); await expect(button('放弃修改')).toBeVisible();
      await button('返回编辑').click(); await expect(field('动画预设名称')).toHaveValue('不应保存的草稿');
      await close(); await button('放弃修改').click(); await expect(dialog).toHaveCount(0);
      await open(); await button('新建预设').click(); await field('动画预设名称').fill(name); await field('动画预设时长').fill('1'); await field('动画预设时长').press('Tab');
      await field('添加预设属性轨道').selectOption('x');
      await dialog.getByRole('button', { name: '选择 0 秒关键帧', exact: true }).click();
      await field('预设关键帧数值').fill('-.15'); await field('预设关键帧数值').press('Tab');
      const ruler = field('预设预演播放头'), box = await ruler.boundingBox(); assert.ok(box); await ruler.click({position:{x:Math.round(box.width * .43), y:Math.round(box.height / 2)}});
      const position = Number(await ruler.inputValue()); assert.ok(position > 0 && position < 1);
      await button('在预设播放头添加关键帧').click(); await field('预设关键帧时间').fill('.5'); await field('预设关键帧数值').fill('.18'); await field('预设关键帧缓动').selectOption('easeout');
      await field('添加预设属性轨道').selectOption('layoutRotation');
      await dialog.getByRole('button', { name: '选择 0 秒关键帧', exact: true }).click(); await field('预设关键帧数值').fill('-15');
      await field('当前预设轨道').selectOption('x'); await dialog.getByRole('button', { name: '选择 0.5 秒关键帧', exact: true }).click();
      await expect.poll(() => stage.evaluate(element => parseFloat((element as HTMLElement).style.left))).toBeCloseTo(68, 7);
      await button('保存预设').click(); await expect(dialog.locator('.ui-preset-notice')).toHaveText('预设已保存。');
      presetId = (await dialog.getByRole('region', { name:'我的预设', exact:true }).getByRole('button', { name: new RegExp(name) }).getAttribute('data-ui-animation-preset'))!;
      assert.ok(presetId && !presetId.startsWith('builtin_')); await capture('custom-multitrack-dark', dialog.locator('.ui-preset-editor')); await close();
    });
    await check('事件图添加播放节点并指定预设、目标、时长、倍速和等待', async () => {
      await graph(); await page.locator('[data-ui-component-id="' + target + '"]').click();
      await button('播放动画预设').click();
      const inspector = page.getByRole('complementary', { name: '事件图属性', exact: true });
      const selector = inspector.getByLabel('播放界面动画预设 · 通用动画预设', { exact: true });
      await selector.selectOption(presetId); await expect(inspector.getByLabel('目标对象', { exact: true })).toHaveValue(target);
      const duration = inspector.getByLabel('覆盖时长（-1 沿用预设）', { exact: true }); await duration.fill('.8'); await duration.press('Tab');
      const speed = inspector.getByLabel('播放倍速', { exact: true }); await speed.fill('2'); await speed.press('Tab');
      await inspector.getByLabel('等待播完', { exact:true }).selectOption('false');
      const separator = page.getByRole('separator', { name:'调整事件图属性栏宽度', exact:true }); await separator.press('Home'); await expect(separator).toHaveAttribute('aria-valuenow', '199');
      assert.equal(Math.round((await inspector.boundingBox())!.width), 199); await context.assertNoHorizontalOverflow('动画节点属性深色199px', inspector);
      await capture('node-properties-dark-199', inspector);
      await button('通用动画预设库').click(); await expect(dialog).toBeVisible(); await close();
      const saved = await context.save();
      const preset = saved.ui.animationPresets!.find(item => item.id === presetId)!;
      assert.equal(saved.schemaVersion, 24); assert.equal(preset.name, name); assert.equal(preset.duration, 1);
      assert.deepEqual(preset.tracks.find(item => item.property === 'x')!.keys.map(key => [key.time, key.value]), [[0, -.15], [.5, .18], [1, 0]]);
      const play = saved.blueprints.flatMap(graph => graph.nodes).find(node => node.type === 'playUiAnimationPreset');
      assert.ok(play); assert.equal(play.properties.componentId, target); assert.equal(play.properties.presetId, presetId); assert.equal(play.properties.duration, .8); assert.equal(play.properties.speed, 2); assert.equal(play.properties.wait, false);
      context.evidence.authored = { preset, play:play.properties, schemaVersion:saved.schemaVersion };
    });
    await check('保存重开保留曲线和调用，浅色下预演及199px节点属性可读', async () => {
      await context.reopen(); const reopened = context.page;
      await context.design('ui:main'); await context.setTheme('codexLight');
      await reopened.getByRole('button', { name:'动画预设…', exact:true }).click();
      const library = reopened.getByRole('dialog', { name:'界面动画预设库', exact:true });
      await library.locator(`[data-ui-animation-preset="${presetId}"]`).click(); await library.getByLabel('当前预设轨道', {exact:true}).selectOption('x');
      await library.getByRole('button', {name:'选择 0.5 秒关键帧', exact:true}).click(); await expect(library.getByLabel('预设关键帧数值', {exact:true})).toHaveValue('0.18');
      await library.getByRole('button', {name:'删除动画预设', exact:true}).click(); await library.getByRole('button', {name:'删除预设', exact:true}).click();
      await expect(library.locator('.ui-preset-notice')).toHaveText(/仍有.*处引用/); await expect(library.locator(`[data-ui-animation-preset="${presetId}"]`)).toHaveCount(1);
      await context.capture('custom-multitrack-light', library.locator('.ui-preset-editor')); await library.getByRole('button', {name:'关闭动画预设库', exact:true}).click();
      await reopened.getByLabel('界面编辑模式', {exact:true}).getByRole('button', {name:'事件图', exact:true}).click();
      const node = reopened.locator('.node-kind-playUiAnimationPreset'); await expect(node).toHaveCount(1); await node.locator('.graph-node-title').click();
      const inspector = reopened.getByRole('complementary', { name:'事件图属性', exact:true });
      const separator = reopened.getByRole('separator', {name:'调整事件图属性栏宽度', exact:true}); await separator.press('Home'); await expect(separator).toHaveAttribute('aria-valuenow','199');
      await expect(inspector.getByLabel('播放界面动画预设 · 通用动画预设', {exact:true})).toHaveValue(presetId); assert.equal(Math.round((await inspector.boundingBox())!.width),199);
      await context.assertNoHorizontalOverflow('动画节点属性浅色199px', inspector); await context.capture('node-properties-light-199', inspector);
    });
  },
};
