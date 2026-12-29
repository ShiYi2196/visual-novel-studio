import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { writeTestTone } from './lib/test-tone';
import { createUiDesignObject, openUiDesignMemberCard } from './lib/ui-design-controls';

const imageA = { id: 'qa_avatar_a', name: '头像甲', kind: 'image', path: 'assets/avatar-a.png', width: 24, height: 36 } as const;
const imageB = { id: 'qa_avatar_b', name: '头像乙', kind: 'image', path: 'assets/avatar-b.png', width: 36, height: 24 } as const;
const audio = { id: 'qa_audio', name: '测试提示音', kind: 'audio', path: 'assets/notice.wav' } as const;
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });

const acceptance: DesktopAcceptanceModule = {
  async fixture({ name, projectFile }) {
    const project = createProject(name);
    project.assets = [imageA, imageB, audio];
    project.ui.pages = { main: { layout: 'custom' } };
    const directory = path.dirname(projectFile);
    await mkdir(path.join(directory, 'assets'), { recursive: true });
    for (const [asset, color] of [[imageA, [235, 145, 55, 255]], [imageB, [40, 170, 215, 255]]] as const) {
      const png = new PNG({ width: asset.width, height: asset.height });
      png.data = Buffer.alloc(png.data.length, Buffer.from(color));
      await writeFile(path.join(directory, asset.path), PNG.sync.write(png));
    }
    await writeTestTone(path.join(directory, audio.path), .1, 0);
    return project;
  },
  async run(context) {
    const detail = () => context.page.getByRole('complementary', { name: '参数设置', exact: true });
    const field = (name: string) => detail().getByLabel(name, { exact: true });
    const selected = () => context.page.locator('.parameter-table [data-parameter-id].selected');
    const toolbar = () => context.page.locator('.parameter-add-kinds');
    const openParameters = async () => {
      await context.page.locator('[data-workspace-tab="variables"]').click();
      await expect(context.page.locator('.parameter-sets-workspace')).toBeVisible();
      const story = context.page.locator('[data-parameter-set-id="parameters_story"]');
      if (await story.isVisible()) await story.click();
      await expect(toolbar()).toBeVisible();
    };
    const rename = async (name: string) => { await field('参数名称').fill(name); await field('参数名称').press('Enter'); };
    const pickAsset = async (name: string, absent: string) => {
      await button(detail(), '浏览初始值').click();
      const browser = context.page.getByRole('dialog', { name: '初始值资源浏览器', exact: true });
      await expect(button(browser, '预览资源 ' + absent)).toHaveCount(0);
      await button(browser, '预览资源 ' + name).dblclick();
      await expect(browser).toBeHidden();
    };
    const verifyImage = async (asset: typeof imageA | typeof imageB) => {
      const probe = context.page.locator('.ui-canvas:visible img[data-ui-image-probe="' + asset.id + '"]');
      await expect.poll(() => probe.evaluate((element: HTMLImageElement, width) => element.complete && element.naturalWidth === width, asset.width)).toBe(true);
      await expect(context.page.locator('.ui-canvas:visible [data-ui-image-source="' + asset.id + '"] image')).toBeVisible();
    };
    let avatarId = '', audioId = '', imageMember = '';

    await context.check('素材引用从统一入口新建，类型、种类和初始值独立显示', async () => {
      await openParameters();
      await toolbar().locator('summary').filter({ hasText: '素材引用' }).click();
      const choices = context.page.getByRole('group', { name: '素材引用', exact: true });
      await expect(choices.getByRole('button')).toHaveText(['图片', '音频', '视频']);
      await button(choices, '图片').click();
      await expect(field('参数类型').locator('option')).toHaveText(['数值', '开关', '文字', '素材引用']);
      await expect(field('参数类型')).toHaveValue('asset');
      await expect(field('素材种类')).toHaveValue('image');
      await rename('头像');
      await pickAsset(imageA.name, audio.name);
      await expect(selected()).toContainText(imageA.name);
      await expect(selected().locator('.parameter-row-type')).toContainText('素材引用');
      await expect(detail().locator('summary').filter({ hasText: '界面控件' })).toHaveCount(0);
      avatarId = (await selected().getAttribute('data-parameter-id'))!;
      await context.capture('image-parameter-dark');
    });

    await context.check('界面图片只接受图片引用，参数换图后画布跟随', async () => {
      await context.design('main');
      const imageOwner = await createUiDesignObject(context.page, 'image');
      const { card, id } = await openUiDesignMemberCard(context.page, imageOwner);
      imageMember = id;
      const label = card.locator('[data-ui-property="image"] .field-label').filter({ hasText: '默认图片' });
      await label.click({ button: 'right' });
      await context.page.getByRole('menuitem', { name: '关联参数…', exact: true }).click();
      const binding = context.page.getByRole('dialog', { name: '属性控制设置', exact: true });
      await binding.getByLabel('控制方式', { exact: true }).selectOption('follow');
      await binding.getByLabel('来源参数', { exact: true }).selectOption(avatarId);
      await button(binding, '应用设置').click();
      await verifyImage(imageA);
      await openParameters();
      await context.page.locator('[data-parameter-id="' + avatarId + '"]').click();
      await pickAsset(imageB.name, audio.name);
      await context.design('main');
      await verifyImage(imageB);
      await context.capture('image-follows-parameter');
    });

    await context.check('右键创建音频引用，改种类可撤销并还原稳定素材 ID', async () => {
      await openParameters();
      await context.page.getByRole('region', { name: '参数集配置', exact: true }).getByText('参数集名称', { exact: true }).click({ button: 'right' });
      const actions = context.page.getByRole('menu', { name: '参数操作', exact: true });
      await actions.getByRole('menuitem', { name: '新建素材引用…', exact: true }).click();
      await context.page.getByRole('menu', { name: '素材种类', exact: true }).getByRole('menuitem', { name: '音频', exact: true }).click();
      await expect(field('参数类型')).toHaveValue('asset');
      await expect(field('素材种类')).toHaveValue('audio');
      await rename('提示音');
      await pickAsset(audio.name, imageA.name);
      audioId = (await selected().getAttribute('data-parameter-id'))!;
      await field('素材种类').selectOption('video');
      const change = context.page.getByRole('dialog', { name: '更改参数类型', exact: true });
      await expect(change.getByRole('heading', { level: 2 })).toContainText('视频');
      await button(change, '取消').click();
      await expect(field('素材种类')).toHaveValue('audio');
      await expect(selected()).toContainText(audio.name);
      await field('素材种类').selectOption('video');
      await button(change, '确认更改类型').click();
      await expect(field('素材种类')).toHaveValue('video');
      await expect(field('初始值')).toHaveValue('');
      await button(context.page, '撤销').click();
      await expect(field('素材种类')).toHaveValue('audio');
      await expect(selected()).toContainText(audio.name);
      await button(context.page, '重做').click();
      await expect(field('素材种类')).toHaveValue('video');
      await button(context.page, '撤销').click();
      await context.setTheme('codexLight');
      await context.setWindowWidth(1024);
      await context.assertNoHorizontalOverflow('素材参数列表', context.page.locator('.parameter-set-main:visible'));
      await context.assertNoHorizontalOverflow('素材参数详情', detail());
      await context.capture('audio-parameter-light');
    });

    await context.check('数值可直接改成视频引用，保存重开保留素材和画布绑定', async () => {
      await button(toolbar(), '数值').click();
      await rename('解锁过场');
      await field('初始值').fill('1.25');
      await field('初始值').press('Tab');
      await field('参数类型').selectOption('asset');
      const change = context.page.getByRole('dialog', { name: '更改参数类型', exact: true });
      await change.getByLabel('素材种类', { exact: true }).selectOption('video');
      await button(change, '确认更改类型').click();
      await expect(field('参数类型')).toHaveValue('asset');
      await expect(field('素材种类')).toHaveValue('video');
      await button(context.page, '撤销').click();
      await expect(field('参数类型')).toHaveValue('number');
      await expect(field('初始值')).toHaveValue('1.25');
      await button(context.page, '重做').click();
      await expect(field('素材种类')).toHaveValue('video');
      const saved = await context.save();
      assert.deepEqual(saved.variables.map(item => [item.name, item.type, item.assetKind, item.initial]), [
        ['头像', 'asset', 'image', imageB.id], ['提示音', 'asset', 'audio', audio.id], ['解锁过场', 'asset', 'video', ''],
      ]);
      const component = saved.ui.components.find(item => item.id === imageMember);
      assert.equal(component?.propertyControls?.image?.parameterId, avatarId);
      assert.notEqual(component?.assetId, imageB.id);
      assert.deepEqual(validateProject(saved).filter(item => item.severity === 'error'), []);
      await context.reopen();
      await openParameters();
      await context.page.locator('[data-parameter-id="' + audioId + '"]').click();
      await expect(field('参数类型')).toHaveValue('asset');
      await expect(field('素材种类')).toHaveValue('audio');
      await expect(field('初始值')).toHaveValue(audio.name);
      await context.design('main');
      await verifyImage(imageB);
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'asset-parameters-editor', label: '素材引用验收', modules: { assets: acceptance } });
