import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs, rawSavedBlueprintAction } from '../../src/core/blueprint-authoring';
import { createProject, type Project, type StageAction } from '../../src/core/model';
import { nodeAfterOffsets, nodeMoveOffsets } from '../../src/core/move-offsets';
import { arrangePerformanceTimeline, performanceTimeline } from '../../src/core/performance-timeline';
import { addProjectGraphs, projectGraphs } from '../../src/core/project-resources';
import { createVisualObject } from '../../src/core/visual-object';
import { animationEasingLabels } from '../../src/core/animation-easing';
import { lineAuthoringProjectFormat, withAuthorWorkflowFormat } from '../../src/core/project-format';
import type { Ux26DesktopModule } from './ux26-desktop-context';

const graphName = '菱形关键帧验收';
const key = (at: number, value: number) => ({ at, value, easing: 'linear' as const });
const timeline = (project: Project) => { const graph = projectGraphs(project).find(item => item.name === graphName); assert.ok(graph); return graph; };
const authored = <Kind extends 'visual' | 'animate' | 'camera'>(project: Project, kind: Kind): Extract<StageAction, { kind: Kind }> => {
  const action = timeline(project).nodes.map(rawSavedBlueprintAction).find(action => action?.kind === kind);
  assert.ok(action); return action as Extract<StageAction, { kind: Kind }>;
};
const entrance = (project: Project) => { const node = timeline(project).nodes.find(item => item.type === 'showCharacter'); assert.ok(node); return node; };

export const acceptance: Ux26DesktopModule = {
  async fixture({ name, projectFile }) {
    const project = createProject(name), visual = createVisualObject('solid');
    visual.name = '三层同刻'; visual.duration = 2;
    const pose = visual.keyframes[0];
    visual.keyframes = [pose, { ...pose, duration: 1, y: .65 }];
    visual.variableFields = ['pose_x']; visual.variableModes = { pose_x: 'add' };
    visual.curves = { x: [{ ...key(0, -.3), mode: 'add' }, { ...key(1, .1), mode: 'add' }], opacity: [key(0, 1), { ...key(1, .5), easing: 'outquad' }] };
    const show: StageAction = { kind: 'show', characterId: 'actor', expressionId: 'neutral', x: .4, y: .75, scale: 1, layer: 0, transition: 'move', duration: 2, wait: false, moveOffsets: { x: [key(0, -.15), key(1, 0)] }, afterOffsets: { x: [key(0, .1), key(.5, .3)] } };
    const actor: StageAction = { kind: 'animate', characterId: 'actor', wait: false, repeat: false, keyframes: [{ ...pose, duration: .5 }], curves: { rotation: [key(.25, 12)] } };
    const camera: StageAction = { kind: 'camera', x: .5, y: .5, zoom: 1, rotation: 0, easing: 'linear', duration: 1, wait: false, curves: { zoom: [key(.4, 1.2)] } };
    const image = new PNG({ width: 8, height: 8 }); image.data.fill(200);
    await fs.mkdir(path.dirname(projectFile), { recursive: true }); await fs.writeFile(path.join(path.dirname(projectFile), 'portrait.png'), PNG.sync.write(image), { flag: 'wx' });
    project.assets.push({ id: 'portrait', name: '验收立绘', kind: 'image', path: 'portrait.png' });
    project.characters.push({ id: 'actor', name: '演员', color: '#ffffff', expressions: [{ id: 'neutral', name: '通常', assetId: 'portrait' }] });
    const graph = blueprintFromPerformance(project, [visual, show, actor, camera], graphName);
    graph.timelineComponent = true; graph.performanceKind = 'standalone'; addProjectGraphs(project, graph);
    exposePerformanceInputs(graph, performanceInputs(graph).filter(input => input.pinId === 'object_pose_x'));
    graph.exposedInputs[0].defaultValue = .1;
    const model = performanceTimeline(project, graph), tracks = ['色块', '入场', '角色', '镜头'].map((name, index) => ({ id: `lane_${index}`, name }));
    assert.equal(model.clips.length, tracks.length);
    arrangePerformanceTimeline(project, graph, model.clips.map((clip, index) => ({ ...clip, at: index === 2 ? 2.5 : 0, trackId: tracks[index].id })), tracks);
    const formatted = withAuthorWorkflowFormat(project);
    assert.equal(formatted.schemaVersion, lineAuthoringProjectFormat);
    return formatted;
  },
  async run(context) {
    const page = () => context.page;
    const original = await context.read(), graph = timeline(original);
    const findId = (kind: 'visual' | 'animate' | 'camera') => graph.nodes.find(node => rawSavedBlueprintAction(node)?.kind === kind)!.id;
    const clip = (id: string) => page().locator(`.timeline-clip[data-node-id="${id}"]`);
    const visual = clip(findId('visual')), actor = clip(findId('animate')), show = clip(entrance(original).id), camera = clip(findId('camera'));
    const marker = (owner: Locator, time: number) => owner.locator(`.timeline-keyframe-marker[data-time="${time}"]`);
    const menu = () => page().getByRole('menu', { name: /^关键帧操作：/ });
    const sources = () => page().getByRole('menu', { name: '选择同刻关键帧', exact: true });
    const command = (name: string) => menu().getByRole('menuitem', { name, exact: true });
    const undo = () => page().getByRole('button', { name: '撤销', exact: true }).click();
    const enter = async () => {
      await page().locator('[data-workspace-tab="assets"]').click();
      await page().getByLabel('资源显示范围', { exact: true }).selectOption('all');
      await page().getByLabel('搜索资源和蓝图', { exact: true }).fill(graphName);
      await page().locator(`[data-content-key="timeline:${graph.id}"]`).dblclick();
      await expect(page().getByLabel('时间轴画布', { exact: true })).toBeVisible();
      await page().getByLabel('轨道缩放', { exact: true }).selectOption('100');
    };
    await enter();
    await context.check('数值变量与对象关键帧同时可用，并可切换叠加/固定模式', async () => {
      await visual.click();
      await page().getByRole('tab', { name: '变量', exact: true }).click();
      const mode = page().getByLabel('水平位置变量使用方式', { exact: true });
      await expect(mode).toHaveValue('add');
      await mode.selectOption('fixed');
      const saved = await context.save(), action = authored(saved, 'visual');
      assert.equal(action.variableModes?.pose_x, 'fixed');
      assert.deepEqual(action.curves?.x, authored(original, 'visual').curves?.x);
      assert.deepEqual(timeline(saved).links, graph.links);
      await page().getByRole('tab', { name: '基础', exact: true }).click();
    });
    await context.check('同刻区分整帧与两个属性，深浅主题菜单均可键盘打开和退出', async () => {
      const target = marker(visual, 1);
      await expect(target).toHaveAttribute('data-key-count', '3');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await target.press('Shift+F10');
        await expect(sources().getByRole('menuitem')).toHaveCount(3);
        await sources().getByRole('menuitem', { name: '不透明度 % · 帧 2', exact: true }).click();
        await expect(menu().getByRole('menuitem')).toHaveCount(7);
        for (const name of Object.values(animationEasingLabels)) await expect(command(name)).toBeEnabled();
        await expect(page().getByRole('menu', { name: '片段右键菜单', exact: true })).toHaveCount(0);
        await context.assertPopoverFits('演出关键帧-' + theme, menu());
        await context.capture('performance-keys-' + theme);
        await page().keyboard.press('Escape'); await expect(target).toBeFocused();
      }
      await target.click({ button: 'right' }); await sources().getByRole('menuitem', { name: '不透明度 % · 帧 2', exact: true }).click();
      await command('瞬切').click();
      const saved = await context.save(), action = authored(saved, 'visual');
      assert.equal(action.curves?.opacity?.[1].easing, 'step'); assert.equal(saved.schemaVersion, lineAuthoringProjectFormat);
      assert.deepEqual(timeline(saved).links, graph.links);
      assert.deepEqual(action.curves?.x, authored(original, 'visual').curves?.x); assert.deepEqual(action.keyframes, authored(original, 'visual').keyframes);
    });
    await context.check('角色整帧复制、删除、逐次撤销与焦点，镜头独立曲线仅改本帧', async () => {
      const first = marker(actor, .5);
      await first.click({ button: 'right' }); await expect(command('删除关键帧')).toBeDisabled();
      await command('复制关键帧').click(); const copy = marker(actor, .6); await expect(copy).toBeFocused();
      await copy.press('Shift+F10'); await command('删除关键帧').click(); await expect(first).toBeFocused();
      await undo(); await expect(copy).toBeVisible(); await undo(); await expect(copy).toHaveCount(0);
      await marker(camera, .4).press('Shift+F10'); await command('缓入').click();
      const saved = await context.save(); assert.deepEqual(authored(saved, 'animate'), authored(original, 'animate'));
      assert.equal(authored(saved, 'camera').curves?.zoom?.[0].easing, 'easein'); assert.equal(authored(saved, 'camera').easing, 'linear');
    });
    await context.check('固定的入场偏移轨道按原节点写回，端点复制留在范围内，入场后使用独立秒表', async () => {
      await show.press('Space');
      const lane = page().getByLabel('入场偏移轨道 横向偏移', { exact: true });
      const after = page().getByLabel('入场后轨道 横向偏移', { exact: true });
      await page().getByRole('button', { name: '保留属性轨道', exact: true }).click(); await actor.press('Space');
      const endpoint = lane.locator('[data-time="2"]'); await endpoint.press('Shift+F10'); await command('复制关键帧').click();
      await expect(show).toHaveAttribute('aria-pressed', 'true');
      const created = lane.locator('[data-time="1.9"]'); await expect(created).toBeFocused();
      await created.press('Shift+F10'); await command('缓出').click();
      const later = after.locator('[data-time="0.5"]'); await later.click({ button: 'right' }); await command('瞬切').click();
      await later.press('Shift+F10'); await command('复制关键帧').click();
      await expect(after.locator('[data-time="0.6"]')).toBeFocused();
      const saved = await context.save(), source = entrance(saved), normalized = nodeMoveOffsets(source)!.x!, seconds = nodeAfterOffsets(source)!.x!;
      assert.deepEqual(normalized.map(frame => frame.at), [0, .95, 1]); assert.equal(normalized[1].easing, 'easeout');
      assert.deepEqual(seconds.map(frame => [frame.at, frame.easing]), [[0, 'linear'], [.5, 'step'], [.6, 'step']]);
      assert.deepEqual(authored(saved, 'animate'), authored(original, 'animate'));
      context.evidence.entrance = normalized; context.evidence.afterEntrance = seconds;
    });
    await context.check('实心属性菱形使用同一菜单，保存重开后保留选定过渡和原有整帧', async () => {
      await marker(visual, 1).click();
      const pose = page().getByRole('button', { name: '关键帧：水平位置 %', exact: true });
      await expect(pose).toHaveAttribute('aria-pressed', 'true'); await pose.press('Shift+F10'); await command('缓入缓出').click();
      const expected = authored(await context.save(), 'visual'); assert.equal(expected.curves?.x?.[1].easing, 'ease'); assert.equal(expected.curves?.opacity?.[1].easing, 'step');
      await context.reopen(); await enter();
      const reopened = clip(findId('visual')); await marker(reopened, 1).press('Space');
      await expect(page().getByRole('button', { name: '关键帧：水平位置 %', exact: true })).toHaveAttribute('aria-pressed', 'true');
      assert.deepEqual(authored(await context.read(), 'visual'), expected); assert.deepEqual(expected.keyframes, authored(original, 'visual').keyframes);
      await context.capture('performance-keys-reopened');
    });
  },
};
