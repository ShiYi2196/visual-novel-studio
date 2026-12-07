import assert from 'node:assert/strict';
import path from 'node:path';
import { expect } from '@playwright/test';
import { audioLabId, audioLatencyFixture, audioLifecycleFixture, audioSourceFixture, writeAudioSourceAssets } from './lib/audio-source-fixture';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openUiPreviewForTest } from './lib/ui-preview-window';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { dialogueIndicatorEditorAcceptance } from './lib/game-runtime-indicator-editor';
import { audioLatencyEvidence, installAudioLatencyProbe, verifyDelayedBackgroundReturn, verifyDelayedShortAudio, verifyFailedReplacementEnvelope, verifyShortLoopEnvelope, verifyAudioPreviewReset, verifyContinuousPauseResume } from './lib/audio-preview-latency';
import { validateProject } from '../src/core/validate';

await runDesktopAcceptance({ artifactFolder: 'audio-sources-2026-12-07', label: '通用音源', modules: {
  audio: {
    fixture: ({ name }) => audioSourceFixture(name),
    prepare: ({ projectFile }, project) => writeAudioSourceAssets(path.dirname(projectFile), project),
    async run(context) {
      let page = context.page;
      const panel = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');
      await context.design(audioLabId); await context.selectObject('audio_owner_first');
      const card = () => panel().locator('[data-ui-object-component="audio_source_first"]');
      await openDisclosureAncestors(card().locator('.ui-audio-source-fields'));
      await context.check('音源独立组件字段可编辑，撤销重做保存一致', async () => {
        const volume = card().getByRole('spinbutton', { name: '音源音量', exact: true });
        await volume.fill('.45'); await volume.press('Tab');
        const source = (await context.save()).ui.customPages.find(item => item.id === audioLabId)!.components.find(item => item.id === 'audio_source_first')!;
        assert.equal(source.audioSource!.volume, .45);
        await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(volume).toHaveValue('1');
        await page.getByRole('button', { name: '重做', exact: true }).click(); await expect(volume).toHaveValue('0.45');
        await expect(card().getByText('显示与透明度', { exact: true })).toHaveCount(0);
        await context.capture('01-audio-source-fields');
      });
      await context.check('实际预演双音源同时播放、暂停继续及损坏替换保留原播放器', async () => {
        await context.save(); const preview = await openUiPreviewForTest(context.app, page);
        try {
          await preview.getByRole('checkbox', { name: '按时间预演' }).check();
          await preview.getByRole('button', { name: '播放计时', exact: true }).click();
          const click = (id: string) => preview.locator('[data-preview-component="audio_button_' + id + '"]').click();
          const music = preview.locator('audio[data-stage-audio^="audio:"]');
          await click('play'); await expect.poll(() => music.evaluateAll(items => items.filter(item => !(item as HTMLAudioElement).paused && (item as HTMLAudioElement).readyState >= 2).length)).toBe(1);
          await click('second'); await expect.poll(() => music.evaluateAll(items => items.filter(item => !(item as HTMLAudioElement).paused).length)).toBe(2);
          await click('pause'); await expect.poll(() => music.evaluateAll(items => items.filter(item => !(item as HTMLAudioElement).paused).length)).toBe(1);
          await click('resume'); await expect.poll(() => music.evaluateAll(items => items.filter(item => !(item as HTMLAudioElement).paused).length)).toBe(2);
          await click('broken'); await expect(preview.getByRole('status').filter({ hasText: '无法播放演出音频' })).toBeVisible();
          await expect.poll(() => music.evaluateAll(items => items.filter(item => !(item as HTMLAudioElement).paused).length)).toBe(2);
          await context.capture('02-independent-preview', preview);
          await click('stop'); await expect.poll(() => music.evaluateAll(items => items.filter(item => !(item as HTMLAudioElement).paused).length)).toBe(1);
        } finally { if (!preview.isClosed()) await preview.close(); }
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(theme + '窄栏音频字段完整可读', async () => {
        await context.setTheme(theme); await context.selectObject('audio_owner_first'); await context.narrowTo199();
        await openDisclosureAncestors(card().locator('.ui-audio-source-fields')); await card().scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(theme, panel(), 199); await context.capture('03-' + theme + '-199'); await context.restoreWidth();
      });
      await context.check('保存重开保留音源、按钮蓝图与两个独立组件', async () => {
        const saved = await context.save(); await context.reopen(); page = context.page;
        const reopened = await context.read(); assert.deepEqual(reopened.ui, saved.ui); assert.deepEqual(reopened.blueprints, saved.blueprints);
        await context.design(audioLabId); await context.selectObject('audio_owner_second'); await context.capture('04-reopened');
      });
    },
  },
  latency: {
    fixture: ({ name }) => {
      const project = audioLatencyFixture(name);
      assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
      return project;
    },
    prepare: ({ projectFile }, project) => writeAudioSourceAssets(path.dirname(projectFile), project),
    async run(context) {
      await context.design(audioLabId);
      const preview = await openUiPreviewForTest(context.app, context.page);
      try {
        await installAudioLatencyProbe(preview);
        await preview.getByRole('checkbox', { name: '按时间预演' }).check();
        await preview.getByRole('button', { name: '播放计时', exact: true }).click();
        await context.check('延迟850ms加载后短音仍真实播放并完成', async () => {
          context.evidence.delayedShort = await verifyDelayedShortAudio(preview);
        });
        await context.check('试听归还等待真实加载，不把等待时间计入背景位置与淡入', async () => {
          context.evidence.delayedReturn = await verifyDelayedBackgroundReturn(preview);
          await context.capture('05-delayed-return', preview);
        });
        await context.check('损坏替换保留原播放器，长淡入不重复累计', async () => {
          context.evidence.failedReplacement = await verifyFailedReplacementEnvelope(preview);
        });
        await context.check('80毫秒循环音频按真实播放时间完成两秒淡入', async () => {
          context.evidence.shortLoop = await verifyShortLoopEnvelope(preview);
        });
      } finally { if (!preview.isClosed()) { context.evidence.mediaEvents = await audioLatencyEvidence(preview); context.evidence.previewText = await preview.locator('.ui-logic-preview').innerText(); await context.capture('latency-state', preview); await preview.close(); } }
    },
  },
  lifecycle: {
    fixture: ({ name }) => {
      const project = audioLifecycleFixture(name);
      assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
      return project;
    },
    prepare: ({ projectFile }, project) => writeAudioSourceAssets(path.dirname(projectFile), project),
    async run(context) {
      await context.design(audioLabId);
      const preview = await openUiPreviewForTest(context.app, context.page);
      try {
        await installAudioLatencyProbe(preview);
        await preview.getByRole('checkbox', { name: '按时间预演' }).check();
        await preview.getByRole('button', { name: '播放计时', exact: true }).click();
        await context.check('暂停自动播放音源后恢复测试值，从零重新开始', async () => { context.evidence.reset = await verifyAudioPreviewReset(preview); });
        await context.check('单条蓝图连续暂停恢复保留原播放器与实际进度', async () => { context.evidence.continuation = await verifyContinuousPauseResume(preview); });
        await context.capture('06-reset-and-continuation', preview);
      } finally { if (!preview.isClosed()) { context.evidence.mediaEvents = await audioLatencyEvidence(preview); await preview.close(); } }
    },
  },
  indicator: dialogueIndicatorEditorAcceptance,
} });
