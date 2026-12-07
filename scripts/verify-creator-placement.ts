import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { resolveShowAction } from '../src/core/character-presets';
import { createProject, type StageAction } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { saveProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const mode = process.argv[2]; assert.ok(mode === 'editor' || mode === 'native'); assert.ok(!process.env.VNS_INSTALLED_EXE);
const output = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/creator-backlog-2026-12-01', 'placement', mode + '-' + randomUUID());
const source = path.join(output, 'source'), game = path.join(output, 'game'), sdk = process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk';
const project = createProject('构图与站位验收'); project.width = 800; project.height = 500;
project.playerDefaults = { fullscreen: false, textSpeed: 0 };
project.assets = [{ id: 'padded', name: '透明留白立绘', kind: 'image', width: 240, height: 440, path: 'padded.png', visibleBounds: { x: 20, y: 30, width: 120, height: 370 } }];
const png = new PNG({ width: 240, height: 440 });
for (let row = 30; row < 400; row++) for (let column = 20; column < 140; column++) png.data.set(row < 130 ? [239, 193, 145, 255] : [35, 125, 120, 255], (row * png.width + column) * 4);
project.characters = [{ id: 'actor', name: '验收角色', color: '#ffffff', expressions: [{ id: 'base', name: '标准', assetId: 'padded' }], defaultDisplayPresetId: 'right', defaultFramingId: 'closeup', framingPresets: [{ id: 'closeup', name: '特写', top: .1, bottom: 1.6 }, ...Array.from({ length: 8 }, (_, index) => ({ id: 'example_' + index, name: `构图 ${index + 1}`, top: 0, bottom: 1 }))], displayPresets: [{ id: 'legacy', name: '旧原图', x: .34, y: .8, scale: .65, useDefaultFraming: false }] }];
const passage = project.nodes.find(node => node.kind === 'passage')!; project.entryId = passage.id; passage.next = passage.id;
project.characters[0].actorTransitions = { enter: { mode: 'none', duration: 0 }, expression: { mode: 'none', duration: 0 } };
const settings: [string, string | undefined, string | undefined][] = [['left_half', 'left', 'half'], ['right_half', 'right', 'half'], ['left_full', 'left', 'full'], ['right_full', 'right', 'full'], ['frame_only', undefined, 'full'], ['slot_only', 'left', undefined], ['defaults', 'default', undefined], ['legacy', 'legacy', undefined], ['blueprint_frame', 'left', 'closeup']];
const steps = settings.map(([id, presetId, framingId]) => ({ id, action: { kind: 'show', characterId: 'actor', expressionId: '', presetId, framingId, x: .5, y: 1, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none' } satisfies StageAction }));
const graph = blueprintFromPerformance(project, [steps.at(-1)!.action], '动态构图'); const show = graph.nodes.find(node => node.type === 'showCharacter')!, literal = blueprintNodeDefaults('literal'); literal.properties.value = 'closeup'; graph.nodes.push(literal); assert.equal(connectBlueprintPins(graph, literal.id, 'value', show.id, 'framingId'), undefined); project.blueprints.push(graph);
passage.lines = steps.map(({ id, action }) => ({ id, text: 'Placement ' + id + '.', speakerId: 'actor', actions: [id === 'blueprint_frame' ? { kind: 'blueprint', blueprintId: graph.id } : action] }));
const checks: string[] = [], report: Record<string, unknown> = { mode, checks, output }, shots = path.join(output, 'screenshots');
async function desktop(page: Page) {
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  await page.locator('[data-workspace-tab="characters"]').click(); await page.locator('[data-character-id="actor"]').click(); await page.getByRole('tab', { name: '构图与站位' }).click();
  const card = page.locator('.portrait-composer'), preview = card.getByLabel('站位与构图组合预览'), frames = card.locator('[aria-label="立绘构图"]'), slots = card.locator('[aria-label="角色站位"]');
  for (const [slot, id] of [['左', 'left'], ['右', 'right']]) for (const [frame, frameId] of [['半身', 'half'], ['全身', 'full']]) {
    await slots.getByRole('button', { name: slot, exact: true }).click(); await frames.getByRole('button', { name: frame, exact: true }).click();
    await expect(preview).toHaveAttribute('data-position', id); await expect(preview).toHaveAttribute('data-framing', frameId);
    await expect(frames.getByRole('button', { name: '特写设为默认立绘构图' })).toHaveAttribute('aria-pressed', 'true');
  }
  checks.push('四种显式组合不改默认'); assert.ok(await frames.locator(':scope > div').evaluate(element => element.scrollHeight > element.clientHeight));
  await card.getByRole('button', { name: '新增立绘构图' }).click(); await card.getByRole('textbox', { name: '构图名称' }).fill('屏外构图');
  const bottom = card.getByRole('spinbutton', { name: '立绘底部' }); await bottom.fill('160'); await bottom.press('Tab');
  const guide = card.getByRole('button', { name: '拖动立绘顶部' }); await guide.scrollIntoViewIfNeeded(); const box = (await guide.boundingBox())!, start = await card.getByRole('spinbutton', { name: '立绘顶部' }).inputValue();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 8, { steps: 4 }); await page.mouse.up(); await expect(card.getByRole('spinbutton', { name: '立绘顶部' })).not.toHaveValue(start); await expect(bottom).toHaveValue('160');
  await card.screenshot({ path: path.join(shots, '01-combined.png') }); checks.push('上下边界独立拖动，屏外不截断');
  await card.evaluate(element => { element.style.width = '199px'; element.style.boxSizing = 'border-box'; });
  assert.ok(await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1)); await card.screenshot({ path: path.join(shots, '02-narrow.png') });
  await card.evaluate(element => { element.style.removeProperty('width'); element.style.removeProperty('box-sizing'); }); checks.push('199px 窄栏');
  await openStoryMode(page, 'script'); const row = page.locator('#line-left_half'); await row.locator('.line-effect-chip[data-action-kind="show"]').click();
  const panel = row.getByRole('region', { name: '编辑显示角色' }); await panel.getByRole('combobox', { name: '立绘构图' }).selectOption('full'); await panel.getByRole('combobox', { name: '摆放方式' }).selectOption('manual');
  await panel.locator('summary').filter({ hasText: '变换 ·' }).click(); const actual = Number(await panel.getByLabel('缩放 %', { exact: true }).inputValue());
  assert.ok(Math.abs(actual - resolveShowAction(project, { ...steps[0].action, framingId: 'full', expressionId: 'base' }).scale * 100) < .001); await panel.screenshot({ path: path.join(shots, '03-manual.png') }); checks.push('演出面板切手动不跳位');
}
const originalSavePath = process.env.RENPY_PATH_TO_SAVES;
try {
  await fs.mkdir(source, { recursive: true }); await fs.mkdir(shots, { recursive: true }); await fs.writeFile(path.join(source, 'padded.png'), PNG.sync.write(png));
  const valid = withAuthorWorkflowFormat(project);
  const projectFile = path.join(source, 'project.vns.json'); await saveProject(projectFile, valid);
  if (mode === 'editor') {
    const app = await launchDesktopFixture({ root: process.cwd(), projectFile, profile: path.join(output, 'profile'), sdkRoot: sdk });
    try { const page = await app.firstWindow(); const errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); await desktop(page); assert.deepEqual(errors, []); }
    finally { await app.close(); }
  } else {
    await isolateRenpySaves(output);
    const built = await buildProject({ project: valid, projectDir: source, outputDir: game, sdkRoot: sdk, development: true }); assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
    const cases = 'testsuite global:\n    teardown:\n        exit\n\ntestcase creator_placement:\n    click id "vn_main_start"\n' + steps.map(({ id, action }, index) => {
      const pose = resolveShowAction(project, { ...action, expressionId: 'base' });
      return `${index ? '    $ renpy.test.testmouse.click_mouse(1, 700, 100)\n' : ''}    pause until "Placement ${id}."\n    assert eval renpy.showing("vn_actor_actor")\n    assert eval max(abs(real - expected) for real, expected in zip(vn_actor_instances["vn_actor_actor"]["pose"][:3], (${pose.x}, ${pose.y}, ${pose.scale}))) < 0.000001\n` + (index === 0 || index === 3 || index === 8 ? `    $ renpy.screenshot(${JSON.stringify(path.join(shots, id + '.png').replaceAll('\\', '/'))})\n` : '');
    }).join('');
    await fs.writeFile(path.join(game, 'game/testcases.rpy'), cases); await fs.writeFile(path.join(output, 'testcases.rpy'), cases);
    const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 120000 }); await fs.writeFile(path.join(output, 'renpy.log'), native.log);
    assert.equal(native.code, 0, native.log.slice(-3500)); assert.match(native.log, /Assertions\s*:\s*18\s*\|\s*18 passed/); checks.push('9 个实际显示姿态与预演一致，18 条原生断言');
  }
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = String(error); throw error; }
finally {
  if (originalSavePath === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = originalSavePath;
  const cleanup = await cleanVerificationDirectories(output, ['source', 'profile', 'game', 'saves', 'renpy-saves']); report.cleanup = cleanup;
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output); assert.deepEqual(cleanup.errors, []);
}
