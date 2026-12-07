import { expect, type Locator, type Page } from '@playwright/test';
import { openStoryMode } from './story-workspace';
import { expectWorkbenchSaved, saveWorkbenchProject, workbenchSaveState } from './ui-design-controls';

const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const heading = (scope: Locator, name: string) => scope.getByRole('heading', { name, exact: true });
const field = (scope: Locator, name: string) => scope.getByLabel(name, { exact: true });

async function horizontalFit(container: Locator) {
  await expect.poll(() => container.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
}

async function sameRow(first: Locator, second: Locator) {
  const bounds = await Promise.all([first.boundingBox(), second.boundingBox()]);
  expect(bounds.every(Boolean)).toBe(true);
  expect(Math.abs(bounds[0]!.y + bounds[0]!.height / 2 - bounds[1]!.y - bounds[1]!.height / 2)).toBeLessThanOrEqual(3);
  expect(bounds[0]!.x + bounds[0]!.width).toBeLessThanOrEqual(bounds[1]!.x + 1);
}

export async function verifyLibrariesUi(page: Page, shot: (name: string) => Promise<void>) {
  const save = async () => {
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
    await saveWorkbenchProject(page);
  };
  await expectWorkbenchSaved(page);

  await page.locator('[data-workspace-tab="characters"]').click();
  const characters = page.locator('.character-library');
  const directory = characters.getByRole('navigation', { name: '角色文件夹导航', exact: true });
  const characterDetail = characters.getByRole('region', { name: '角色编辑工作区', exact: true });
  const characterSearch = field(characters, '搜索角色');
  const characterName = field(characterDetail, '角色名称');
  const newFolder = button(characters, '新建文件夹');
  const folderName = field(characters, '角色文件夹名称');
  const createFolder = async (name: string) => { await newFolder.click(); await folderName.fill(name); await folderName.press('Enter'); await expect(folderName).toHaveCount(0); };
  await expect(heading(characters, '还没有角色')).toBeVisible();
  await shot('libraries-character-empty');
  await newFolder.click(); await folderName.fill('取消的角色目录'); await folderName.press('Escape');
  await expect(newFolder).toBeFocused(); await expect(directory.getByText('取消的角色目录', { exact: true })).toHaveCount(0); await expectWorkbenchSaved(page);
  await createFolder('岸边人物');
  await button(characters, '添加角色').click(); await characterName.fill('云岫');
  await createFolder('塔里人物');
  await expect(heading(characters, '当前目录没有角色')).toBeVisible(); await expect(characterName).toHaveCount(0);
  await button(characters, '添加角色').click(); await characterName.fill('海棠');
  await directory.getByRole('button', { name: /^岸边人物/ }).click();
  await characterSearch.fill('haitang');
  await expect(characters.locator('.character-item')).toHaveCount(1);
  await expect(characterDetail.getByRole('heading', { name: '海棠', exact: true })).toBeVisible();
  await expect(characters.locator('.character-item')).toContainText('岸边人物 / 塔里人物');
  await characterSearch.fill('找不到这个角色');
  await expect(heading(characters, '没有匹配的角色')).toBeVisible(); await expect(characterName).toHaveCount(0);
  await button(characters.locator('.library-scroll'), '清除搜索').click(); await expect(characterSearch).toBeFocused();
  await directory.getByRole('button', { name: /^全部角色/ }).click();
  const cloud = characters.locator('.character-item').filter({ hasText: '云岫' });
  const shore = characters.locator('.character-item').filter({ hasText: '海棠' });
  await cloud.click(); await cloud.press('ArrowDown'); await expect(shore).toBeFocused(); await expect(shore).toHaveAttribute('aria-pressed', 'true');
  const tabs = characterDetail.getByRole('tablist', { name: '角色编辑分类', exact: true });
  const appearance = tabs.getByRole('tab', { name: '外观与表情', exact: true });
  const staging = tabs.getByRole('tab', { name: '构图与站位', exact: true });
  await appearance.press('ArrowRight'); await expect(staging).toBeFocused(); await expect(staging).toHaveAttribute('aria-selected', 'true');
  await staging.press('Home'); await expect(appearance).toBeFocused();
  await horizontalFit(characters); await shot('libraries-character-folder-and-detail'); await save();

  await page.locator('[data-workspace-tab="variables"]').click();
  const parameters = page.locator('.parameter-sets-workspace');
  const overview = parameters.locator('.parameter-set-cards');
  const parameterDetail = parameters.getByRole('complementary', { name: '参数设置', exact: true });
  const addSet = button(parameters, '新建参数集');
  const creating = page.getByRole('dialog', { name: '新建参数集', exact: true });
  const parameterSearch = field(parameters, '搜索参数集或参数');
  await addSet.click(); await field(creating, '参数集名称').fill('取消的参数集'); await field(creating, '参数集名称').press('Escape');
  await expect(addSet).toBeFocused(); await expect(overview.getByText('取消的参数集', { exact: true })).toHaveCount(0); await expectWorkbenchSaved(page);
  await addSet.click(); await field(creating, '参数集名称').fill('云灯清单'); await button(creating, '创建参数集').click();
  await expect(heading(parameters, '这个参数集还没有参数')).toBeVisible();
  await button(parameters, '添加第一个数值参数').click();
  const parameterName = field(parameterDetail, '参数名称');
  await parameterName.fill('潮汐计数'); await parameterName.press('Enter');
  const row = parameters.locator('[data-parameter-id]').filter({ hasText: '潮汐计数' });
  await expect(row).toBeVisible();
  const initial = field(parameterDetail, '初始值');
  await initial.fill('12'); await initial.press('Tab'); await expect(row).toContainText('12');
  await sameRow(parameterName.locator('xpath=ancestor::label/span[@class="field-label"]'), parameterName);
  await row.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: '参数操作', exact: true });
  await expect(menu).toBeVisible(); await page.keyboard.press('Escape'); await expect(row).toBeFocused();
  await row.press('F2');
  const rename = page.getByRole('dialog', { name: '重命名', exact: true });
  await field(rename, '新名称').fill('取消的改名'); await button(rename, '取消').click();
  await expect(row).toBeFocused(); await expect(parameterName).toHaveValue('潮汐计数');
  await row.press('Delete');
  const remove = page.getByRole('dialog', { name: '删除参数', exact: true });
  await expect(remove).toBeVisible(); await button(remove, '取消').click();
  await expect(row).toBeFocused(); await expect(initial).toHaveValue('12');
  await button(parameters, '开关').click();
  await parameterName.fill('塔灯可用'); await parameterName.press('Enter');
  const toggle = parameters.locator('[data-parameter-id]').filter({ hasText: '塔灯可用' });
  await toggle.click(); await toggle.press('ArrowUp'); await expect(row).toBeFocused(); await expect(row).toHaveAttribute('aria-pressed', 'true');
  await horizontalFit(parameters); await horizontalFit(parameterDetail); await shot('libraries-parameter-detail');
  await button(parameters, '参数集').click(); await parameterSearch.fill('潮汐计数');
  const card = overview.locator('[data-parameter-set-id]').filter({ hasText: '云灯清单' });
  await expect(card).toContainText('1 项匹配'); await expect(card).toContainText('潮汐计数'); await expect(card).not.toContainText('塔灯可用');
  await card.click(); await expect(row).toBeVisible(); await expect(toggle).toHaveCount(0);
  await parameterSearch.press('Escape'); await expect(parameterSearch).toHaveValue(''); await expect(toggle).toBeVisible(); await save();

  await openStoryMode(page, 'script');
  const openPresets = button(page, '玩法预设');
  const presets = page.getByRole('dialog', { name: '玩法预设', exact: true });
  const newPreset = button(presets, '新建预设');
  const closePresets = button(presets, '关闭玩法预设');
  await openPresets.click(); await expect(newPreset).toBeDisabled(); await expect(presets.getByText(/先在「界面设计」中新建自定义页面/)).toBeVisible();
  await shot('libraries-preset-no-page'); await closePresets.click(); await expect(openPresets).toBeFocused();
  await page.locator('[data-workspace-tab="ui"]').click();
  await button(page, '页面选项').click(); await button(page, '新建自定义页面').click();
  await save();
  await openStoryMode(page, 'script'); await openPresets.click();
  await expect(newPreset).toBeEnabled(); await expect(heading(presets, '暂无玩法预设')).toBeVisible();
  const presetName = field(presets, '预设名称'), presetPage = field(presets, '预设游戏页面'), description = field(presets, '预设说明');
  const savePreset = button(presets, '保存预设'), cancelPreset = button(presets, '取消编辑'), editPreset = button(presets, '编辑预设');
  const presetList = presets.getByRole('navigation', { name: '玩法预设列表', exact: true });
  await newPreset.click(); await expect(presetName).toBeFocused(); await presetName.fill('取消的新预设'); await cancelPreset.click();
  await expect(newPreset).toBeFocused(); await expect(button(presetList, '取消的新预设')).toHaveCount(0); await expectWorkbenchSaved(page);
  await newPreset.click(); await expect(presetName).toBeFocused(); await presetName.press('Escape');
  await expect(presets).toBeVisible(); await expect(presetName).toHaveCount(0); await expect(newPreset).toBeFocused();
  await newPreset.click(); await presetName.fill('雾港调查'); await description.fill('初版说明');
  await sameRow(presetName.locator('xpath=preceding-sibling::span'), presetName);
  await sameRow(presetPage.locator('xpath=preceding-sibling::span'), presetPage);
  await horizontalFit(presets); await horizontalFit(presets.locator('.game-preset-detail')); await shot('libraries-preset-draft');
  await savePreset.click(); await expect(heading(presets, '雾港调查')).toBeVisible();
  await editPreset.click(); await description.fill('不会被保留的说明'); await cancelPreset.click(); await expect(editPreset).toBeFocused();
  await expect(presets.getByText('初版说明', { exact: true })).toBeVisible();
  await editPreset.click(); await description.fill('更新后的调查说明'); await savePreset.click();
  await expect(presets.getByText('更新后的调查说明', { exact: true })).toBeVisible();
  await newPreset.click(); await presetName.fill('栈桥录音'); await savePreset.click();
  const dock = button(presetList, '栈桥录音');
  await expect(dock).toBeFocused(); await dock.press('ArrowUp'); await expect(button(presetList, '雾港调查')).toBeFocused();
  await expect(heading(presets, '雾港调查')).toBeVisible();
  const presetSearch = field(presets, '搜索玩法预设');
  await presetSearch.fill('自定义界面'); await expect(presetList.getByRole('button')).toHaveCount(2);
  await presetSearch.fill('栈桥'); await expect(heading(presets, '栈桥录音')).toBeVisible(); await expect(button(presetList, '雾港调查')).toHaveCount(0);
  await presetSearch.fill('没有这个玩法'); await expect(heading(presets, '没有匹配的预设')).toBeVisible(); await expect(editPreset).toHaveCount(0);
  await presetSearch.press('Escape'); await expect(presetSearch).toHaveValue('');
  const deletePreset = button(presets, '删除预设');
  await deletePreset.click(); const deleting = presets.getByRole('alertdialog', { name: '删除玩法预设', exact: true });
  await expect(button(deleting, '取消')).toBeFocused(); await page.keyboard.press('Escape');
  await expect(deleting).toHaveCount(0); await expect(deletePreset).toBeFocused(); await expect(presetList.getByRole('button')).toHaveCount(2);
  await shot('libraries-preset-list'); await closePresets.click(); await expect(openPresets).toBeFocused(); await save();
}
