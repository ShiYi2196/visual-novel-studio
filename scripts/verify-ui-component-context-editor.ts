import assert from 'node:assert/strict';
import path from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { blueprintInputValue } from '../src/core/blueprint';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { createProject, type BlueprintNode, type UiAnimationClip, type UiComponent } from '../src/core/model';
import { componentSystemRoles, pageSupportsSystemRole } from '../src/core/ui-system-presenters';
import { uiComponentContextProjectFormat } from '../src/core/project-format';
import { systemPrefabSourceId, type SystemPrefabId } from '../src/core/ui-system-prefabs';
import { addUiAnimationTrack, createUiAnimationClip, uiPageAnimations } from '../src/core/ui-animation-clips';
import { addUiAudioSource } from '../src/core/ui-audio-source';
import { uiPageComponents } from '../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { createOptionalUiPanel } from '../src/core/ui-optional-panels';
import { uiPageEventEntries, uiPageEventList } from '../src/core/ui-page-event-list';
import { uiPlaybackGuidance } from '../src/core/ui-player-capabilities';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { migrateBundledUiObjects } from './lib/bundled-ui-objects';
import type { DesktopAcceptanceContext } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { openUiObjectPalette, openUiPageSettings, openUiPrefabLibrary, selectUiDesignScheme } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewForTest } from './lib/ui-preview-window';
import { spineFixtureAssets, writeUiSpineFixtureAssets } from './lib/ui-spine-fixture';
import { writeUiVideoFixtureAssets } from './lib/ui-video-fixture';
import { contextFixtureIds as ids, uiComponentContextFixture } from './lib/ui-component-context-fixture';

const playbackKinds = ['video', 'spine'] as const;
const ffmpeg = process.env.VNS_FFMPEG?.trim();
const playbackPages = ['ui:preferences', 'ui:voiceSettings', 'ui:pause', 'ui:staff', 'ui:say', 'ui:choice', 'playback_page'];
const recordPages = ['ui:history', 'ui:save', 'ui:gallery', 'ui:musicRoom', 'ui:voiceCollection'];
const storyPages = ['ui:chapterSelect', 'ui:flowchart'];
const examplePages = [...playbackPages, ...recordPages, ...storyPages];
const blueprintPage = 'blueprint_media';

function playbackGraph(context: DesktopAcceptanceContext) {
  const canvas = () => context.page.getByLabel('蓝图节点画布', { exact: true });
  const nodes = () => canvas().locator('.react-flow__node');
  const field = (name: string, nodeId?: string) => {
    const scope = nodeId ? canvas().locator(`.react-flow__node[data-id="${nodeId}"]`) : canvas();
    return scope.getByLabel(name, { exact: true });
  };
  const events = async () => {
    const { page } = context;
    await page.locator('[data-workspace-tab="ui"]').click();
    await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '事件图', exact: true }).click();
    await page.getByLabel('事件图页面', { exact: true }).selectOption(blueprintPage);
    await expect(canvas()).toBeVisible();
  };
  const selectObject = async (objectId: string) => {
    await context.page.locator(`.ui-event-directory:visible [data-ui-event-object-id="${objectId}"]`).click();
    return context.page.locator(`.ui-event-details:visible [data-detail-id="component:${objectId}"]:visible .ui-event-object-details`);
  };
  const member = async (component: UiComponent) => {
    assert.ok(component.objectId);
    const details = await selectObject(component.objectId);
    const group = details.locator(`[data-ui-event-component="${component.id}"]`);
    await openDisclosureAncestors(group);
    if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
    return group;
  };
  const undo = () => context.page.getByRole('button', { name: '撤销', exact: true }).click();
  return { events, nodes, field, selectObject, member, undo };
}

async function playbackFixture(name: string, projectFile: string) {
  const project = createProject(name);
  const directory = path.dirname(projectFile);
  await writeUiSpineFixtureAssets(directory);
  if (ffmpeg) process.env.VNS_FFMPEG = ffmpeg;
  try { await writeUiVideoFixtureAssets(directory); }
  finally { if (ffmpeg) delete process.env.VNS_FFMPEG; }
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.assets.push(structuredClone(spineFixtureAssets.find(asset => asset.id === 'rig_a')!),
    { id: 'movie_a', name: '示例视频', kind: 'video', category: 'video', path: 'assets/movie-a.webm' },
    { id: 'poster', name: '封面', kind: 'image', path: 'assets/movie-poster.png' });
  return project;
}

await runDesktopAcceptance({ artifactFolder: process.env.VNS_ARTIFACT_FOLDER ?? 'ui-component-context-2026-12-06', label: '通用页面组件', modules: {
  'playback-nodes': {
    async fixture({ name, projectFile }) {
      const project = await playbackFixture(name, projectFile);
      project.assets.push(structuredClone(spineFixtureAssets.find(asset => asset.id === 'rig_b')!));
      insertUiObject(project, 'ui:main', 'spine', { name: '其他页的骨骼' });
      insertUiObject(project, 'ui:main', 'video', { name: '其他页的视频' });
      project.ui.customPages.push({ id: blueprintPage, name: '展台控制', modal: false, components: [] });
      for (const alternate of [false, true]) {
        const root = insertUiObject(project, blueprintPage, undefined, { name: alternate ? '右侧展台' : '左侧展台', x: alternate ? .55 : .05, y: .15, width: .4, height: .7 });
        addUiObjectComponent(project, blueprintPage, root.id, 'video', { name: '背景视频', assetId: 'movie_a', loop: true });
        addUiObjectComponent(project, blueprintPage, root.id, 'spine', { name: '展台动画', assetId: alternate ? 'rig_b' : 'rig_a',
          spine: { animation: alternate ? 'bounce' : 'quick', loop: alternate, autoplay: true } });
      }
      return project;
    },
    async run(context) {
      const { events, nodes, field, member, undo } = playbackGraph(context);
      const peers = uiPageComponents(await context.read(), blueprintPage);
      const [left, right] = peers.filter(item => item.kind === 'spine');
      const video = peers.find(item => item.kind === 'video' && item.objectId === right.objectId)!;
      const action = async (component: typeof video, name: string) => (await member(component)).getByRole('button', { name, exact: true });
      await context.check('同页两个骨骼：使用左侧展台设计动作，切换右侧展台同步回落，撤销原子恢复', async () => {
        await context.setTheme('codexDark'); await events();
        await (await action(left, '播放骨骼动画')).click();
        const target = field('播放骨骼动画 · 骨骼组件'), animation = field('播放骨骼动画 · 动画');
        await expect(target).toHaveValue(left.id);
        await expect(target.locator('option')).toHaveCount(3);
        await expect(target.locator('option:checked')).toContainText('左侧展台');
        await expect(animation).toHaveValue('quick');
        await expect(animation.locator('option[value="bounce"]')).toHaveCount(0);
        await expect(animation.locator('option:checked')).toContainText('0.60 秒');
        await expect(field('播放骨骼动画 · 循环播放').locator('option:checked')).toHaveText('播放一次');
        await context.save();
        await target.selectOption(right.id);
        await expect(animation).toHaveValue('bounce');
        await expect(animation.locator('option[value="quick"]')).toHaveCount(0);
        await context.capture('01-switch-animation');
        await undo();
        await expect(target).toHaveValue(left.id); await expect(animation).toHaveValue('quick');
      });
      await context.check('视频重播和继续保留不同参数；播放失败事件点击两次只建一次', async () => {
        await context.setTheme('codexLight');
        const group = await member(video);
        await expect(group.getByText(/关闭循环后/)).toBeVisible();
        await expect(group.getByRole('button', { name: '视频播放结束时', exact: true })).toBeVisible();
        await group.getByRole('group', { name: '添加播放节点' }).scrollIntoViewIfNeeded();
        await context.capture('02-video-node-actions');
        await group.getByRole('button', { name: '从头播放视频', exact: true }).click();
        await expect(field('播放视频 · 视频组件')).toHaveValue(video.id);
        await expect(field('播放视频 · 重新开始').locator('option:checked')).toHaveText('从头播放');
        await (await action(video, '继续视频')).click();
        await expect(field('暂停或继续视频 · 暂停').locator('option:checked')).toHaveText('继续');
        await (await action(video, '视频播放失败时')).click();
        const entry = await action(video, '视频播放失败时');
        await expect(entry).toHaveText('定位 →'); await entry.click();
        await expect(nodes()).toHaveCount(5);
      });
      await context.check('保存重启后目标、动作、开关和唯一事件仍然正确', async () => {
        const saved = await context.save(), graph = saved.blueprints.find(item => item.uiPageId === blueprintPage)!;
        assert.equal(graph.nodes.length, 5);
        const play = graph.nodes.find(item => item.type === 'playSpine')!;
        assert.equal(play.properties.componentId, left.id);
        assert.equal(play.properties.animation, 'quick'); assert.equal(play.properties.loop, false);
        for (const type of ['playUiVideo', 'pauseUiVideo', 'eventVideo']) {
          const node = graph.nodes.find(item => item.type === type)!;
          assert.equal(node.properties.componentId, video.id);
          if (type === 'playUiVideo') assert.equal(node.properties.restart, true);
          if (type === 'pauseUiVideo') assert.equal(node.properties.paused, false);
          if (type === 'eventVideo') assert.equal(node.properties.trigger, 'failed');
        }
        await context.reopen(); await events();
        await expect(nodes()).toHaveCount(5);
        assert.deepEqual(await context.read(), saved);
        await expect(await action(left, '骨骼动画完成时')).toBeVisible();
        await context.capture('03-saved-playback-nodes');
      });
    },
  },
  'audio-animation-nodes': {
    fixture({ name }) {
      const project = createProject(name);
      project.ui.customPages.push({ id: blueprintPage, name: '站台广播', modal: false, components: [] });
      const panel = insertUiObject(project, blueprintPage, undefined, { name: '广播面板' });
      const caption = addUiObjectComponent(project, blueprintPage, panel.id, 'text', { name: '站名', text: '下一站' });
      const lamp = insertUiObject(project, blueprintPage, undefined, { name: '提示灯' });
      const foreign = insertUiObject(project, 'ui:main', undefined, { name: '标题页提示' });
      const { root } = addGameRuntimeUiObject(project, '环境音');
      addUiAudioSource(project, blueprintPage, panel.id);
      addUiAudioSource(project, blueprintPage, lamp.id);
      addUiAudioSource(project, 'ui:main', foreign.id);
      addUiAudioSource(project, project.gameRuntime!.pageId!, root.id);
      for (const [pageId, target, clipName, duration] of [
        [blueprintPage, panel, '面板淡出', 2],
        [blueprintPage, caption, '站名淡出', 1.25],
        [blueprintPage, lamp, '提示灯闪烁', 0.5],
        ['ui:main', foreign, '标题页淡出', 3],
      ] as const) {
        const clip = createUiAnimationClip(project, pageId);
        clip.name = clipName;
        clip.duration = duration;
        addUiAnimationTrack(clip, target, 'opacity').keys[1].value = 0;
      }
      return project;
    },
    async run(context) {
      const { events, nodes, field, selectObject, member, undo } = playbackGraph(context);
      const project = await context.read();
      const [panel, lamp] = uiPageComponents(project, blueprintPage).filter(item => item.audioSource);
      const caption = uiPageComponents(project, blueprintPage).find(item => item.kind === 'text')!;
      const resident = uiPageComponents(project, project.gameRuntime!.pageId!).find(item => item.audioSource)!;
      const sources = [panel, lamp, resident];
      const [panelClip, captionClip, lampClip] = uiPageAnimations(project, blueprintPage);
      const clips = [panelClip, captionClip, lampClip];
      const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
      const audioActions = async (source: UiComponent) => (await member(source)).getByRole('group', { name: '添加播放节点', exact: true });
      const related = (details: Locator, clip: UiAnimationClip) => details.getByRole('group', { name: '关联动画 · ' + clip.name, exact: true });
      const selectClip = async (clip: UiAnimationClip) => {
        const row = context.page.locator(`.ui-event-directory:visible [data-ui-animation-id="${clip.id}"]`);
        await button(row, clip.name).click();
        return context.page.locator(`.ui-event-details:visible [data-detail-id="animation:${clip.id}"]:visible`);
      };
      const expectTargets = async (select: Locator, allowed: { id: string }[]) => {
        await expect(select.locator('option:not([value=""])')).toHaveCount(allowed.length);
        for (const target of allowed) await expect(select.locator(`option[value="${target.id}"]`)).toBeEnabled();
      };
      const expectAnimationActions = async (scope: Locator) => {
        for (const name of ['正放界面动画', '倒放界面动画', '往返播放界面动画', '停止界面动画']) await expect(button(scope, name)).toBeEnabled();
      };
      const captureActions = async (name: string, actions: Locator, target: Locator) => {
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme);
          await actions.scrollIntoViewIfNeeded();
          await expect(actions).toBeInViewport({ ratio: .99 });
          await expect(target).toBeInViewport({ ratio: .99 });
          await context.capture(name + '-' + theme);
        }
      };
      await context.check('音频快捷节点绑定成员，目标仅限本页与常驻音源，切换可撤销', async () => {
        await events();
        await button(await audioActions(panel), '从头播放音频').click();
        const target = field('播放音频 · 音频组件');
        await expect(target).toHaveValue(panel.id);
        await expect(field('播放音频 · 重新开始').locator('option:checked')).toHaveText('从头播放');
        await expectTargets(target, sources);
        const inspector = context.page.locator('.ui-event-node-properties:visible');
        const source = inspector.getByLabel('音频组件', { exact: true });
        await expect(source).toHaveValue(panel.id);
        await expectTargets(source, sources);
        await expect(inspector.getByPlaceholder('沿用组件素材', { exact: true })).toBeVisible();
        await expect(inspector.getByText(/固定音频素材/)).toBeVisible();
        await expect(inspector.getByText(/仅支持界面预演/)).toHaveCount(0);
        await context.capture('00-audio-inspector');
        await context.save();
        await source.selectOption(lamp.id);
        await expect(target).toHaveValue(lamp.id);
        await undo();
        await expect(target).toHaveValue(panel.id);
        await expect(source).toHaveValue(panel.id);
        await target.selectOption(resident.id);
        await expect(target).toHaveValue(resident.id);
        await expect(source).toHaveValue(resident.id);
        await expect(inspector.getByText(/请在常驻画布中编辑/)).toBeVisible();
        await expect(target.locator('option:checked')).toContainText('常驻');
        const actions = await audioActions(lamp);
        await captureActions('01-audio-actions', actions, target);
        await button(actions, '继续音频').click();
        await expect(field('暂停或继续音频 · 暂停').locator('option:checked')).toHaveText('继续');
        await expectTargets(field('暂停或继续音频 · 音频组件'), sources);
        await button(await audioActions(panel), '暂停音频').click();
        await button(await audioActions(lamp), '播放音频').click();
        await button(await audioActions(panel), '停止音频').click();
        await expectTargets(field('停止音频 · 音频组件'), sources);
      });
      await context.check('关联动画按对象与实挂成员筛选，倒放节点切换本页片段后撤销', async () => {
        const lampDetails = await selectObject(lamp.objectId!);
        await expect(lampDetails.getByRole('group', { name: /^关联动画 · /u })).toHaveCount(1);
        await expect(related(lampDetails, lampClip)).toBeVisible();
        const details = await selectObject(panel.objectId!);
        await expect(details.getByRole('group', { name: /^关联动画 · /u })).toHaveCount(2);
        await expect(related(details, panelClip)).toBeVisible();
        const actions = related(details, captionClip);
        await expectAnimationActions(actions);
        await button(actions, '倒放界面动画').click();
        const target = field('播放界面动画 · 界面动画');
        await expect(target).toHaveValue(captionClip.id);
        await expectTargets(target, clips);
        const inspector = context.page.locator('.ui-event-node-properties:visible');
        const selectedClip = inspector.getByLabel('播放界面动画 · 界面动画', { exact: true });
        await expect(selectedClip).toHaveValue(captionClip.id);
        await expect(inspector.getByLabel('播放界面动画 · 播放方向', { exact: true })).toHaveValue('reverse');
        const labels = inspector.locator('.blueprint-inline-field > span').filter({ hasText: /^(界面动画|播放方向)$/u });
        await expect(labels).toHaveCount(2);
        assert.ok(await labels.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth + 1)));
        await context.capture('02-animation-inspector');
        await expect(target.locator('option:checked')).toContainText(captionClip.name);
        await expect(target.locator('option:checked')).toContainText(captionClip.duration + ' 秒');
        await context.save();
        await target.selectOption(lampClip.id);
        await expect(target).toHaveValue(lampClip.id);
        await expect(selectedClip).toHaveValue(lampClip.id);
        await undo();
        await expect(target).toHaveValue(captionClip.id);
        await expect(field('播放界面动画 · 播放方向')).toHaveValue('reverse');
        await selectObject(panel.objectId!);
        await captureActions('02-related-animations', actions, target);
        await button(related(details, panelClip), '正放界面动画').click();
      });
      await context.check('左侧动画目录提供相同操作，可往返播放并停止指定片段', async () => {
        await expect(context.page.locator('.ui-event-directory:visible [data-ui-animation-id]')).toHaveCount(clips.length);
        const detail = await selectClip(lampClip);
        await expectAnimationActions(detail);
        await related(detail, lampClip).scrollIntoViewIfNeeded();
        await context.capture('03-animation-directory');
        await button(detail, '往返播放界面动画').click();
        await button(await selectClip(captionClip), '停止界面动画').click();
        const target = field('停止界面动画 · 界面动画');
        await expect(target).toHaveValue(captionClip.id);
        await expectTargets(target, clips);
      });
      await context.check('动画预设可在卡片直接更改，音源与纯音频对象不作为画面目标', async () => {
        await button(await member(caption), '播放动画预设').click();
        const target = field('播放界面动画预设 · 目标对象');
        await expect(target).toHaveValue(caption.id);
        await expectTargets(target, [caption, { id: panel.objectId! }]);
        const preset = field('播放界面动画预设 · 通用动画预设');
        await expect(preset).toHaveValue('builtin_fade_in');
        await preset.selectOption('builtin_fade_out');
        await expect(preset).toHaveValue('builtin_fade_out');
        await context.capture('04-animation-preset');
      });
      await context.check('保存重开保留音源、空素材、播放开关、预设及片段方向', async () => {
        const saved = await context.save();
        const graph = saved.blueprints.find(item => item.uiPageId === blueprintPage)!;
        const byType = (type: BlueprintNode['type']) => graph.nodes.filter(node => node.type === type);
        assert.equal(graph.nodes.length, 11);
        const plays = byType('playAudio');
        assert.deepEqual(plays.map(node => [node.properties.componentId, node.properties.restart, blueprintInputValue(node, 'assetId')]),
          [[resident.id, true, ''], [lamp.id, false, '']]);
        assert.deepEqual(byType('pauseAudio').map(node => [node.properties.componentId, node.properties.paused]), [[lamp.id, false], [panel.id, true]]);
        assert.deepEqual(byType('stopAudio').map(node => node.properties.componentId), [panel.id]);
        const animations = byType('playUiAnimation');
        assert.deepEqual(animations.map(node => [node.properties.animationId, node.properties.playMode]),
          [[captionClip.id, 'reverse'], [panelClip.id, 'forward'], [lampClip.id, 'pingpong']]);
        assert.deepEqual(byType('stopUiAnimationPlayback').map(node => node.properties.animationId), [captionClip.id]);
        assert.equal(byType('playUiAnimationPreset')[0].properties.presetId, 'builtin_fade_out');
        await context.reopen();
        await events();
        await expect(nodes()).toHaveCount(graph.nodes.length);
        await expect(field('播放音频 · 音频组件', plays[0].id)).toHaveValue(resident.id);
        await expect(field('播放界面动画 · 界面动画', animations[0].id)).toHaveValue(captionClip.id);
        assert.deepEqual(await context.read(), saved);
        await fitBlueprintCanvas(context.page);
        await context.capture('05-reopened-audio-animation-nodes');
      });
    },
  },
  playback: {
    async fixture({ name, projectFile }) {
      const project = await playbackFixture(name, projectFile);
      for (const role of ['voiceSettings', 'pause', 'staff', 'chapterSelect'] as const) createOptionalUiPanel(project, role);
      project.ui.pages = { ...project.ui.pages, preferences: { layout: 'custom' }, history: { layout: 'custom' }, save: { layout: 'custom' },
        gallery: { layout: 'custom' }, musicRoom: { layout: 'custom' }, voiceCollection: { layout: 'custom' }, flowchart: { layout: 'custom' } };
      insertUiObject(project, 'ui:preferences', 'button', { text: '返回', action: 'return' });
      const area = insertUiObject(project, 'ui:history', undefined, { name: '回顾列表', x: .1, y: .2, width: .8, height: .65 });
      const row = insertUiObject(project, 'ui:history', undefined, { name: '回顾行', parentId: area.id, x: 0, y: 0, width: 1, height: .15 });
      row.repeat = { source: 'history' };
      addUiRepeatContent(project, row.id);
      insertUiObject(project, 'ui:save', 'saveSlots');
      insertUiObject(project, 'ui:gallery', 'galleryGrid', { list: { assetIds: ['poster'] } });
      const music = insertUiObject(project, 'ui:musicRoom', 'musicTrackList');
      const voices = insertUiObject(project, 'ui:voiceCollection', 'voiceCollection');
      const chapters = uiPageComponents(project, 'ui:chapterSelect').find(item => item.kind === 'chapterList');
      const chart = insertUiObject(project, 'ui:flowchart', 'flowchart', { x: .06, y: .17, width: .88, height: .75, list: { layout: 'flow' } });
      const control = uiPageComponents(project, 'ui:flowchart').find(item => item.kind === 'flowchart');
      assert.ok(chapters?.objectId && control);
      project.ui.instances = [
        { id: 'system_settings', name: '系统设置布局', components: [], hiddenComponentIds: [music.id, voices.id, chapters.objectId, chart.id],
          pages: { preferences: { layout: 'native' }, musicRoom: { layout: 'native' }, flowchart: { layout: 'native' } } },
        { id: 'directory', name: '剧情目录列表', components: [{ ...control, list: { layout: 'grid' } }] },
      ];
      project.ui.customPages.push({ id: 'playback_page', name: '播放示例', background: '#16252c', modal: false, components: [] });
      for (const pageId of [...playbackPages, ...recordPages]) {
        if (pageId === 'ui:history') continue;
        const kind = ['ui:voiceSettings', 'ui:staff', 'ui:gallery', 'ui:voiceCollection'].includes(pageId) ? 'spine' : 'video';
        insertUiObject(project, pageId, kind, { name: '媒体示例' });
      }
      return project;
    },
    async run(context) {
      const page = context.page;
      for (const pageId of ['ui:history', ...storyPages]) await context.check(pageId + ' 创建独立视频对象并添加骨骼组件，保存后两者归属同一对象', async () => {
        await context.design(pageId);
        const menu = await openUiObjectPalette(page);
        await menu.locator('[data-ui-create-kind="video"]').click();
        await expect(menu).toBeHidden();
        const components = uiPageComponents(await context.save(), pageId);
        const video = components.find(item => item.kind === 'video');
        assert.ok(video?.objectId && video.assetId === 'movie_a');
        const owner = components.find(item => item.id === video.objectId);
        assert.ok(owner?.objectRoot && !owner.parentId && !owner.repeat);
        await context.selectObject(owner.id);
        await page.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
        const panel = page.getByRole('group', { name: '可添加的对象组件', exact: true });
        await panel.locator('[data-ui-add-option="spine"]').click();
        await expect(panel).toBeHidden();
        const members = uiPageComponents(await context.save(), pageId).filter(item => item.objectId === owner.id);
        assert.ok(members.some(item => item.id === video.id && item.assetId === 'movie_a'));
        assert.ok(members.some(item => item.kind === 'spine' && item.assetId === 'rig_a'));
      });
      for (const pageId of storyPages) await context.check(pageId + ' 在页面显示时播放本页视频和骨骼动画', async () => {
        await context.design(pageId);
        const components = uiPageComponents(await context.read(), pageId);
        const video = components.find(item => item.kind === 'video');
        const spine = components.find(item => item.kind === 'spine');
        assert.ok(video && spine);
        const settings = await openUiPageSettings(page, '页面事件');
        const show = settings.locator('[data-page-event-phase="show"]');
        const operations = [
          { type: 'playUiVideo', title: '播放视频', target: '视频组件', id: video.id },
          { type: 'playSpine', title: '播放骨骼动画', target: '骨骼组件', id: spine.id },
        ];
        for (const operation of operations) {
          await show.getByRole('button', { name: /^(为本页显示时)?添加操作$/u }).click();
          const picker = page.getByRole('dialog', { name: '添加页面操作', exact: true });
          await picker.getByRole('textbox', { name: '搜索要添加的节点', exact: true }).fill(operation.title);
          await picker.locator('[data-node-picker-item="' + operation.type + '"]').click();
          const row = show.locator('[data-event-type="' + operation.type + '"]');
          await row.getByRole('button', { name: '展开' + operation.title, exact: true }).click();
          const target = row.getByLabel(operation.title + ' · ' + operation.target, { exact: true });
          await expect(target).toHaveValue(operation.id);
          if (operation.type === 'playSpine') await expect(row.getByLabel('播放骨骼动画 · 动画', { exact: true })).toHaveValue('swing');
          await row.getByRole('button', { name: '收起' + operation.title, exact: true }).click();
        }
        const entries = uiPageEventEntries(await context.save(), pageId, 'show');
        assert.equal(entries.length, 1);
        const { graph, node, editable } = entries[0];
        assert.ok(editable && node && graph.uiPageId === pageId);
        const { rows } = uiPageEventList(graph, node.id);
        assert.deepEqual(rows.map(row => [row.node.type, row.node.properties.componentId]), operations.map(operation => [operation.type, operation.id]));
        assert.equal(rows[1].node.properties.animation, 'swing');
      });
      const project = await context.read();
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        const inspect = async (pageId: string, hint?: string, capture?: string) => {
          await context.design(pageId);
          const menu = await openUiObjectPalette(page);
          const objects = playbackKinds.map(kind => menu.locator('[data-ui-create-kind="' + kind + '"]'));
          for (const option of objects) {
            await expect(option).toBeVisible();
            if (hint) {
              await expect(option.locator('small')).toHaveText(hint);
              await expect(option).toHaveAttribute('aria-description', hint);
              assert.ok((await option.getAttribute('title'))?.includes(uiPlaybackGuidance));
            } else {
              await expect(option).toBeEnabled();
              await expect(option.locator('small')).toHaveCount(0);
              await expect(option).toHaveAttribute('title', /播放.*素材/);
            }
          }
          if (capture) {
            await context.assertPopoverFits(capture + '-objects-' + theme, menu);
            const enabled = menu.locator('button:not(:disabled)');
            await assertPopoverItemsReachable(menu, [enabled.first(), enabled.last()]);
            await menu.getByLabel('搜索可创建的对象').fill('播放');
            await assertPopoverItemsReachable(menu, objects);
            await context.capture('media-placement-' + capture + '-' + theme);
          }
          await page.keyboard.press('Escape');
          await expect(menu).toBeHidden();
          if (!examplePages.includes(pageId)) return;
          const members = uiPageComponents(project, pageId).filter(item => item.kind === 'video' || item.kind === 'spine');
          const owner = members[0]?.objectId;
          assert.ok(owner, pageId);
          await context.selectObject(owner);
          if (capture) await context.narrowTo199();
          for (const media of members) {
            assert.equal(media.objectId, owner);
            const card = page.locator('[data-ui-object-component="' + media.id + '"] > details');
            await expect(card).toBeVisible();
            if (await card.getAttribute('open') === null) await card.locator(':scope > summary').click();
            await expect(card.locator(':scope > .ui-group-body')).toBeVisible();
            const warning = card.locator('.ui-object-help[role="note"]');
            const loop = card.getByRole('checkbox', { name: media.kind === 'video' ? '循环播放' : '动画循环', exact: true });
            if (hint) {
              await expect(warning).toHaveText(hint + '。');
              await expect(warning).toHaveAttribute('title', uiPlaybackGuidance);
              await expect(warning).toHaveAttribute('aria-description', uiPlaybackGuidance);
            } else {
              await expect(warning).toHaveCount(0);
              await expect(loop).toBeVisible();
              await expect(loop).toBeEnabled();
              const events = card.locator('[data-ui-inspector-group="member-' + media.id + '-interaction"]');
              if (await events.getAttribute('open') === null) await events.locator(':scope > summary').click();
              const triggers = media.kind === 'video' ? ['视频播放结束时', '视频播放失败时'] : ['骨骼动画完成时', '骨骼播放失败时'];
              for (const trigger of triggers) {
                const action = events.getByRole('button', { name: '添加' + trigger + '事件', exact: true });
                await expect(action).toBeVisible();
                await expect(action).toBeEnabled();
              }
            }
            if (capture) {
              const target = hint ? warning : loop;
              const label = media.kind === 'spine' ? capture + '-spine' : capture;
              await target.scrollIntoViewIfNeeded();
              await expect(target).toBeInViewport({ ratio: .99 });
              await context.assertNoHorizontalOverflow(label + '-properties-' + theme, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
              await context.capture('media-properties-' + label + '-' + theme);
            }
          }
          await page.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
          const panel = page.getByRole('group', { name: '可添加的对象组件', exact: true });
          const components = playbackKinds.map(kind => panel.locator('[data-ui-add-option="' + kind + '"]'));
          for (const option of components) {
            await expect(option).toBeVisible();
            if (!hint) await expect(option).toBeEnabled();
            await expect(option.locator('small:not(.ui-menu-problem)')).toHaveText(hint ?? /播放.*素材/);
          }
          if (capture) {
            await context.assertPopoverFits(capture + '-components-' + theme, panel);
            const enabled = panel.locator('[data-ui-add-option]:not(:disabled)');
            await assertPopoverItemsReachable(panel, [enabled.first(), enabled.last()]);
            const search = panel.getByRole('searchbox');
            await search.fill('播放');
            await assertPopoverItemsReachable(panel, components);
            await context.capture('media-component-' + capture + '-' + theme);
            await search.fill('');
          }
          await page.keyboard.press('Escape');
          await expect(panel).toBeHidden();
          if (capture) await context.restoreWidth();
        };
        await context.check(theme + ' 作者布局的设置、角色音量、暂停菜单和制作人员支持视频与骨骼', async () => {
          for (const pageId of [...playbackPages, 'ui:main', 'ui:gameOver']) await inspect(pageId, undefined, pageId === 'ui:preferences' ? 'settings' : undefined);
        });
        await context.check(theme + ' 回顾、存读档、画廊、音乐室和语音收藏的列表外支持视频与骨骼', async () => {
          for (const pageId of recordPages) await inspect(pageId, undefined, pageId === 'ui:history' ? 'history' : undefined);
        });
        await context.check(theme + ' 自定义章节选择和剧情分支图支持视频、骨骼及其事件', async () => {
          await inspect('ui:chapterSelect', undefined, 'chapters');
          await inspect('ui:flowchart', undefined, 'flowchart');
        });
        await context.check(theme + ' 回顾重复行禁用视频和骨骼组件', async () => {
          await context.design('ui:history');
          const row = uiPageComponents(project, 'ui:history').find(item => item.repeat?.source === 'history');
          assert.ok(row);
          await context.selectObject(row.id);
          await page.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
          const panel = page.getByRole('group', { name: '可添加的对象组件', exact: true });
          for (const kind of playbackKinds) {
            const option = panel.locator('[data-ui-add-option="' + kind + '"]');
            await expect(option).toBeDisabled();
            await expect(option.locator('.ui-menu-problem')).toHaveText('重复行内无法播放，请移到行外');
          }
          await page.keyboard.press('Escape');
          await expect(panel).toBeHidden();
        });
        await context.check(theme + ' 确认框保留播放限制', async () => {
          await inspect('ui:messageBox', '此页暂不支持播放');
        });
        await context.check(theme + ' 切换方案后区分目录列表、系统布局和缺失列表', async () => {
          await selectUiDesignScheme(page, 'directory');
          await inspect('ui:flowchart', '请将「玩家剧情图」的展示方式改为「分支图」', 'directory');
          await context.design('ui:preferences');
          await selectUiDesignScheme(page, 'system_settings');
          await inspect('ui:preferences', '系统布局不显示额外控件，请使用自定义布局', 'native');
          await inspect('ui:musicRoom', '系统布局不显示额外控件，请使用自定义布局');
          await inspect('ui:voiceCollection', '请添加或启用「语音收藏列表」');
          await inspect('ui:chapterSelect', '请添加或启用「章节列表」');
          await inspect('ui:flowchart', '请添加或启用「玩家剧情图」，并选择「分支图」');
          await selectUiDesignScheme(page, '');
          await context.save();
        });
      }
    },
  },
  authoring: {
    fixture: ({ name }) => migrateBundledUiObjects(uiComponentContextFixture(name)),
    async run(context) {
      let page = context.page;
      const open = async (id: SystemPrefabId) => {
        const dialog = await openUiPrefabLibrary(page);
        await dialog.locator(`[data-system-prefab-id="${id}"]`).click();
        await expect(dialog.getByText('推荐用途：', { exact: false })).toBeVisible();
        return dialog;
      };
      const source = await context.read();
      let dialogueRoot = '';
      await context.check('普通自定义页可实际放入对话布局，不自动增加系统用途或默认路由', async () => {
        await context.design(ids.dialogue);
        const dialog = await open('say');
        await expect(dialog.getByRole('button', { name: '放入当前页面', exact: true })).toBeEnabled();
        await context.capture('01-any-page-prefab');
        await dialog.getByRole('button', { name: '放入当前页面', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        const saved = await context.save(), components = uiPageComponents(saved, ids.dialogue);
        const instance = saved.ui.prefabInstances?.find(item => item.pageId === ids.dialogue && item.prefabId === systemPrefabSourceId('say'));
        assert.ok(instance); dialogueRoot = instance.rootId;
        assert.ok(components.some(item => item.stageDisplay?.source === 'story'));
        assert.equal(components.some(item => item.scriptBehaviors?.some(mount => mount.builtin?.type === 'systemPresenter')), false);
        assert.deepEqual(componentSystemRoles(components), []);
        assert.equal(pageSupportsSystemRole(saved, ids.dialogue, 'say'), false);
        assert.deepEqual(saved.ui.systemPageDefaults, source.ui.systemPageDefaults);
        assert.equal(saved.schemaVersion, uiComponentContextProjectFormat);
        await context.capture('02-dialogue-layout');
      });
      await context.check('一次撤销与重做涵盖全部内部引用和预制体关联', async () => {
        const placed = await context.save();
        await page.getByRole('button', { name: '撤销', exact: true }).click();
        assert.deepEqual(uiPageComponents(await context.save(), ids.dialogue), []);
        await page.getByRole('button', { name: '重做', exact: true }).click();
        const redone = await context.save();
        assert.deepEqual(uiPageComponents(redone, ids.dialogue), uiPageComponents(placed, ids.dialogue));
        assert.deepEqual(redone.ui.prefabInstances, placed.ui.prefabInstances);
      });
      await context.check('历史布局可放入普通空对象，设置布局可放入普通页', async () => {
        await context.design(ids.history); await context.selectObject(ids.parent);
        let dialog = await open('history');
        await expect(dialog.getByRole('button', { name: '放入选中对象', exact: true })).toBeEnabled();
        await dialog.getByRole('button', { name: '放入选中对象', exact: true }).click();
        let saved = await context.save();
        assert.ok(uiPageComponents(saved, ids.history).some(item => item.parentId === ids.parent));
        assert.deepEqual(componentSystemRoles(uiPageComponents(saved, ids.history)), []);
        await context.capture('03-history-in-object');
        await context.design(ids.settings); dialog = await open('preferences');
        await dialog.getByRole('button', { name: '放入当前页面', exact: true }).click();
        saved = await context.save();
        assert.ok(uiPageComponents(saved, ids.settings).some(item => item.kind === 'preference'));
        assert.deepEqual(componentSystemRoles(uiPageComponents(saved, ids.settings)), []);
        await context.capture('04-global-settings');
      });
      await context.check('锁定和已有内容的父对象仍明确拒绝，不改变任何保存数据', async () => {
        const before = await context.save();
        await context.design(ids.targets);
        for (const [target, reason] of [[ids.locked, /锁/], [ids.occupied, /空对象|已有内容/]] as const) {
          await context.selectObject(target); const dialog = await open('say');
          const action = dialog.getByRole('button', { name: '放入选中对象', exact: true });
          await expect(action).toBeDisabled(); await expect(action).toHaveAttribute('title', reason);
          await context.capture('05-refuse-' + target);
          await dialog.getByRole('button', { name: '关闭预制体库', exact: true }).click();
        }
        assert.deepEqual((await context.save()).ui, before.ui);
      });
      await context.check('普通对象添加菜单提供系统视图组件，不再按页面名称过滤', async () => {
        await context.design(ids.targets); await context.selectObject(ids.empty);
        await page.getByRole('button', { name: '创建对象', exact: true }).click();
        const createMenu = page.getByLabel('创建对象菜单', { exact: true });
        await expect(createMenu.locator('[data-ui-create-preset="volumeRow"]')).toBeEnabled();
        await createMenu.locator('[data-ui-create-preset="volumeRow"]').click();
        assert.ok(uiPageComponents(await context.save(), ids.targets).some(item => item.kind === 'preference' && item.preference === 'musicVolume'));
        await context.selectObject(ids.empty);
        await page.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
        const menu = page.getByRole('group', { name: '可添加的对象组件', exact: true });
        await expect(menu).toBeVisible();
        for (const kind of ['choiceList', 'saveSlots', 'historyList']) await expect(menu.locator(`[data-ui-add-option="${kind}"]`)).toBeEnabled();
        await context.capture('06-component-menu'); await page.keyboard.press('Escape');
      });
      await context.check('独立预览缺少请求时为空态，不能确认或推进其他页面', async () => {
        await context.design(ids.mixed); await context.save();
        const preview = await openUiPreviewForTest(context.app, page);
        try {
          const frame = preview.getByLabel('参数联动预演画面', { exact: true });
          const layer = frame.locator(`[data-preview-page="${ids.mixed}"]`);
          await expect(layer).toBeVisible();
          for (const key of ['speaker', 'words', 'choices', 'slots', 'keyboard', 'chapter']) await expect(layer.locator(`[data-preview-component="context_mixed_${key}"]`)).toHaveCount(0);
          await expect(layer.locator('[data-preview-component="context_mixed_settings"] input[type="range"]')).toBeEnabled();
          for (const key of ['advance', 'yes']) await expect(layer.locator(`[data-preview-component="context_mixed_${key}"]`)).toHaveAttribute('aria-disabled', 'true');
          await context.capture('07-ordinary-empty-context', preview);
        } finally { if (!preview.isClosed()) await preview.close(); }
        const current = await context.read();
        const result = previewUiLogic(current, uiPageComponents(current, ids.mixed), ids.mixed);
        assert.equal(result.storyPlayback, undefined); assert.equal(result.layers[0].systemRole, undefined);
        context.evidence.emptyContext = result.layers[0].components.map(row => ({ id: row.component.id, visible: row.visible, state: row.state }));
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(theme + '199px页面组合说明和组件参数可读无横向溢出', async () => {
        await context.setTheme(theme); await context.design(ids.dialogue); await context.selectObject(dialogueRoot);
        await context.narrowTo199();
        await context.assertNoHorizontalOverflow(theme, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
        await context.capture('08-' + theme + '-199'); await context.restoreWidth();
      });
      await context.check('保存重开保留三个跨页实例、原引用和默认路由', async () => {
        const saved = await context.save(); await context.reopen(); page = context.page;
        await context.design(ids.dialogue); await context.selectObject(dialogueRoot);
        const reopened = await context.read();
        for (const id of [ids.dialogue, ids.history, ids.settings]) assert.deepEqual(uiPageComponents(reopened, id), uiPageComponents(saved, id));
        assert.deepEqual(reopened.ui.prefabInstances, saved.ui.prefabInstances);
        assert.deepEqual(reopened.ui.systemPageDefaults, source.ui.systemPageDefaults);
        context.evidence.pages = [ids.dialogue, ids.history, ids.settings].map(id => ({ id, components: uiPageComponents(reopened, id).length, roles: componentSystemRoles(uiPageComponents(reopened, id)) }));
        await context.capture('09-reopened');
      });
    },
  },
} });
