import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, type UiComponent } from '../../src/core/model';
import { creatorWorkflowProjectFormat, pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { addUiAnimationTrack, createUiAnimationClip } from '../../src/core/ui-animation-clips';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { workbenchSaveState } from './ui-design-controls';
import { uiPreviewPlacement } from './ui-preview-window';
import type { Ux26DesktopContext, Ux26DesktopModule } from './ux26-desktop-context';

const pageId = 'qa_motion_stage', lampId = 'qa_motion_lamp', shipId = 'qa_motion_ship', clipName = '照明船入港', presetName = '港口提示入场';
const labelId = (id: string) => id + '_label';
const makeObjects = (id: string, name: string, color: string, x: number, y: number): [UiComponent, UiComponent] => [
  { id, name, kind: 'panel', objectRoot: true, page: 'custom', text: '', x, y, width: .25, height: .16 },
  { id: labelId(id), name: name + '文字', kind: 'text', objectId: id, page: 'custom', text: name, x: 0, y: 0, width: 1, height: 1, style: { background: color, textColor: '#ffffff', fontSize: 32, align: 'center' } },
];
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
const field = (scope: Locator, name: string) => scope.getByLabel(name, { exact: true });

async function captureEdges(context: Ux26DesktopContext, name: string, workspace: Locator, duration: number, endText: string, shot = workspace) {
  const geometry = await workspace.evaluate((root, duration) => {
    const sheet = root.querySelector<HTMLElement>('.ui-motion-scroll')!, bounds = sheet.getBoundingClientRect();
    const gutter = sheet.querySelector('.ui-motion-gutter')!.getBoundingClientRect().right, right = bounds.left + sheet.clientLeft + sheet.clientWidth;
    const markers = [...sheet.querySelectorAll<HTMLButtonElement>('button[data-time]')].filter(key => [0, duration].includes(Number(key.dataset.time))).map(key => {
      const time = Number(key.dataset.time), lane = key.parentElement!.getBoundingClientRect(), icon = key.querySelector('svg')!.getBoundingClientRect(), hit = key.getBoundingClientRect();
      const x = icon.x + icon.width / 2, y = icon.y + icon.height / 2;
      return { time, x, y, aligned: Math.abs(x - (lane.left + lane.width * time / duration)), clearance: Math.min(hit.left - gutter, right - hit.right),
        reachable: [-3, 3].every(dx => key.contains(document.elementFromPoint(x + dx, y))) };
    });
    const labels = ['start', 'terminal'].map(edge => {
      const tick = sheet.querySelector(`[data-ruler-${edge}]`)!, text = tick.querySelector('span')!.firstChild!, value = text.textContent!;
      const chars = [0, value.length - 1].map(index => { const range = document.createRange(); range.setStart(text, index); range.setEnd(text, index + 1); const box = range.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height }; });
      return { value, chars, axis: tick.getBoundingClientRect().left, clearance: Math.min(chars[0].x - gutter, right - chars[1].x - chars[1].width) };
    });
    const lane = sheet.querySelector('.ui-motion-lane')!.getBoundingClientRect(), time = Number(sheet.querySelector('[role="slider"]')!.getAttribute('aria-valuenow'));
    const headError = Math.abs(sheet.querySelector('.ui-motion-head-line')!.getBoundingClientRect().left - (lane.x + lane.width * time / duration));
    return { markers, labels, headError };
  }, duration);
  assert.deepEqual(geometry.labels.map(label => label.value), ['00:00', endText]);
  assert.ok(geometry.labels.every(label => label.clearance >= 1 && label.chars.every(box => box.width > 1 && box.height > 4)));
  assert.ok(geometry.markers.some(key => key.time === 0) && geometry.markers.some(key => key.time === duration));
  for (const key of geometry.markers) {
    assert.ok(key.aligned < 1 && key.clearance >= 1 && key.reachable, `端点菱形偏位或有一侧被遮挡：${JSON.stringify(key)}`);
    assert.ok(Math.abs(geometry.labels[key.time === 0 ? 0 : 1].axis - key.x) < 1, '标尺刻度没有和菱形中心对齐。');
  }
  assert.ok(geometry.headError < 1, '播放头与轨道不是同一个时间坐标。');
  const bounds = await shot.boundingBox(); assert.ok(bounds);
  await context.capture(name, shot, png => {
    const image = PNG.sync.read(png);
    const pixel = (x: number, y: number) => {
      const column = Math.floor((x - bounds.x) * image.width / bounds.width), row = Math.floor((y - bounds.y) * image.height / bounds.height);
      assert.ok(column >= 0 && column < image.width && row >= 0 && row < image.height);
      const index = (row * image.width + column) * 4; return [image.data[index], image.data[index + 1], image.data[index + 2]];
    };
    const contrast = (first: number[], second: number[]) => Math.max(...first.map((value, index) => Math.abs(value - second[index])));
    for (const key of geometry.markers) for (const direction of [-1, 1]) {
      const difference = Math.max(...[2, 3].flatMap(offset => [-1, 0, 1].map(dy => {
        const x = key.x + direction * offset; return contrast(pixel(x, key.y + dy), pixel(x, key.y - 8));
      })));
      assert.ok(difference >= 25, `${name} ${key.time}s 菱形${direction < 0 ? '左' : '右'}半未绘出（像素差 ${difference}）。`);
    }
    for (const label of geometry.labels) for (const char of label.chars) {
      const low = [255, 255, 255], high = [0, 0, 0];
      for (let dx = .5; dx < char.width; dx++) for (let dy = .5; dy < char.height; dy++) pixel(char.x + dx, char.y + dy).forEach((value, index) => { low[index] = Math.min(low[index], value); high[index] = Math.max(high[index], value); });
      assert.ok(contrast(high, low) >= 25, `${name} 端点时间「${label.value}」的首字或尾字未实际绘出。`);
    }
  });
  context.evidence[`endpoints-${name}`] = { text: geometry.labels.map(label => label.value), minimumLabelClearance: Math.min(...geometry.labels.map(label => label.clearance)), diamonds: geometry.markers.length, minimumHitClearance: Math.min(...geometry.markers.map(key => key.clearance)), headError: geometry.headError };
}

async function narrow(context: Ux26DesktopContext, workspace: Locator, name: string) {
  const panel = workspace.locator('[data-designer-motion-slot="inspector"]');
  await context.narrowTo199(panel); await context.assertNoHorizontalOverflow(name, panel, 199);
  const height = workspace.getByRole('separator', { name: '调整动画时间轴高度', exact: true });
  for (let step = 0; step < 16 && Number(await height.getAttribute('aria-valuenow')) > 50; step++) await height.press('ArrowUp');
  await expect.poll(async () => Number(await height.getAttribute('aria-valuenow'))).toBeLessThanOrEqual(50);
}

export const ux26UiTimeline: Ux26DesktopModule = {
  fixture({ name }) {
    const project = createProject(name), [lamp, label] = makeObjects(lampId, '灯塔', '#286863', .1, .15), [ship, caption] = makeObjects(shipId, '补给船', '#315385', .62, .15);
    project.id = 'qa_motion_project'; project.width = 1280; project.height = 720;
    project.ui.customPages.push({ id: pageId, name: '港口动画', modal: false, components: [lamp, label, ship, caption] });
    createUiEventGraph(project, pageId, '港口进场');
    const clip = createUiAnimationClip(project, pageId); clip.name = clipName; clip.duration = 2;
    addUiAnimationTrack(clip, lamp, 'x').keys[1].value = .55;
    addUiAnimationTrack(clip, lamp, 'opacity').keys[1].value = .45;
    addUiAnimationTrack(clip, ship, 'y').keys[1].value = .68;
    requireProjectFormat(project, pageAndBindingFormat(project)); return project;
  },
  async run(context) {
    const page = () => context.page, entry = () => page().locator('.ui-workspace:visible');
    const shelf = () => entry().getByRole('region', { name: '动画时间轴', exact: true }), sheet = () => shelf().locator('[data-ui-motion-timeline="page"]');
    const picker = () => field(shelf(), '选择动画预设'), canvas = () => field(entry(), '界面设计画布');
    const baseline = await context.read(), design = baseline.ui.customPages.find(item => item.id === pageId)!.components;
    const clip = baseline.ui.animations!.find(item => item.name === clipName)!, lampTrack = clip.tracks[0].id;
    const track = (scope: Locator, id: string) => scope.locator(`[data-animation-track="${id}"]`);
    const frame = (scope: Locator, id: string, time: number) => track(scope, id).locator(`[data-time="${time}"]`);
    const preview = (id: string) => canvas().locator(`[data-animation-preview="${id}"]`);
    const openClip = async () => {
      await context.design(pageId); await page().getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '事件图', exact: true }).click();
      const animation = page().locator(`[data-ui-animation-id="${clip.id}"]`);
      const toggle = animation.locator('..').locator('.ui-library-toggle');
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
      await button(animation, clipName).dblclick(); await expect(button(field(entry(), '界面编辑模式'), '设计')).toHaveAttribute('aria-pressed', 'true');
      await expect(field(entry(), '设计页面')).toHaveValue(pageId); await expect(field(shelf(), '当前页面动画')).toHaveValue(clip.id); await expect(sheet()).toBeVisible();
    };
    const openPresets = async (id: string) => {
      await expect(field(entry(), '设计页面')).toHaveValue(pageId);
      const toggle = button(shelf(), '动画'); if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
      const trigger = button(shelf(), '应用预设'); if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
      await picker().selectOption(id); await expect(shelf()).toHaveAttribute('data-motion-workspace', 'preset');
      await expect(shelf().locator('[data-ui-motion-timeline="preset"]')).toBeVisible(); await expect(entry().locator('[data-ui-preset-inspector]')).toHaveAttribute('data-ui-preset-inspector', id);
    };
    const seek = async (scope: Locator, label: string, at: number) => { const input = field(scope, label); await input.fill(String(at)); await input.press('Tab'); };
    let keyId = '', keyTime = 0, presetId = '';
    await context.check('页面时间轴：画布同步驱动两个对象与子组件；播放、标尺定位、轨组折叠、拉伸缩放均不写入工程', async () => {
      await openClip(); await expect(sheet().locator('.ui-motion-group')).toHaveCount(2); await expect(sheet().locator('[data-animation-track]')).toHaveCount(3);
      const group = sheet().locator(`[data-motion-group="${lampId}"]`), toggle = group.locator('.ui-motion-group-heading button');
      await toggle.click(); await expect(group.locator('[data-animation-track]')).toHaveCount(0); await toggle.click();
      const lane = track(sheet(), lampTrack).locator('.ui-motion-lane'), laneBox = await lane.boundingBox(), ruler = await sheet().locator('.ui-motion-ruler').boundingBox(); assert.ok(laneBox && ruler);
      await page().mouse.click(laneBox.x + laneBox.width / 2, ruler.y + ruler.height / 2);
      await expect(field(sheet(), '动画播放头')).toHaveAttribute('aria-valuenow', '1');
      for (const [id, name, expected] of [[lampId, 'x', .325], [labelId(lampId), 'x', .325], [shipId, 'y', .415]] as const) {
        await expect.poll(async () => Math.abs((await uiPreviewPlacement(preview(id)))[name] - expected)).toBeLessThan(.002);
      }
      await expect.poll(async () => (await uiPreviewPlacement(preview(labelId(lampId)))).opacity).toBeCloseTo(.725, 4);
      const gutter = track(sheet(), lampTrack).locator('.ui-motion-gutter'), gutterBefore = (await gutter.boundingBox())!.x;
      await field(sheet(), '轨道缩放').selectOption('240'); await sheet().locator('.ui-motion-scroll').evaluate(element => { element.scrollLeft = element.clientWidth / 3; });
      assert.ok(await sheet().locator('.ui-motion-scroll').evaluate(element => element.scrollLeft > 50)); assert.ok(Math.abs((await gutter.boundingBox())!.x - gutterBefore) < 2);
      for (const at of [clip.duration, 0]) {
        await sheet().locator('.ui-motion-scroll').evaluate((element, end) => { element.scrollLeft = end ? element.scrollWidth : 0; }, at);
        const icon = await frame(sheet(), lampTrack, at).locator('svg').boundingBox(), bar = await sheet().locator('.ui-motion-ruler').boundingBox(); assert.ok(icon && bar);
        await page().mouse.click(icon.x + icon.width / 2, bar.y + bar.height / 2);
        await expect(field(sheet(), '动画播放头')).toHaveAttribute('aria-valuenow', String(at));
        assert.ok(Math.abs((await sheet().locator('.ui-motion-head-line').boundingBox())!.x - icon.x - icon.width / 2) < 1);
      }
      await button(sheet(), '适合窗口').click(); await expect(field(sheet(), '轨道缩放')).toHaveValue('100');
      const head = field(sheet(), '动画播放头'); await head.press('Home'); await head.press('ArrowRight'); await expect(head).toHaveAttribute('aria-valuenow', '0.05');
      await button(entry(), '播放预览').click(); await expect(button(entry(), '暂停预览')).toBeVisible();
      const samples = await entry().evaluate(async (scope, ids) => {
        const items = ids.map(id => scope.querySelector<HTMLElement>(`[data-animation-preview="${id}"]`)!);
        const poses = items.map(() => new Set<string>());
        for (let index = 0; index < 15; index++) { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); items.forEach((item, index) => poses[index].add(item.style.transform)); }
        return poses.map(points => points.size);
      }, [lampId, shipId]); assert.ok(samples.every(count => count > 2)); context.evidence.playbackFrames = samples;
      await button(entry(), '停止预览').click(); await expect(head).toHaveAttribute('aria-valuenow', '0');
      await expect(workbenchSaveState(page())).toHaveAttribute('data-unsaved', 'false'); assert.deepEqual(await context.read(), baseline);
    });
    await context.check('播放头属性打帧，拖动仅提交一次；取消拖动、撤销重做、双击加帧与右键瞬切', async () => {
      const row = track(sheet(), lampTrack), lane = row.locator('.ui-motion-lane'); await row.locator('.ui-motion-gutter').click();
      await seek(sheet(), '动画播放头秒数', .7); await field(sheet(), '播放头属性值').fill('.43'); await field(sheet(), '播放头属性值').press('Tab');
      const created = frame(sheet(), lampTrack, .7); await expect(created).toHaveClass(/selected/); keyId = (await created.getAttribute('data-animation-key'))!;
      const marker = row.locator(`[data-animation-key="${keyId}"]`);
      const drag = async (delta: number, cancel: boolean) => {
        const bounds = await marker.boundingBox(), bar = await lane.boundingBox(); assert.ok(bounds && bar);
        const start = Number(await marker.getAttribute('data-time')), x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
        await page().mouse.move(x, y); await page().mouse.down();
        try {
          await page().mouse.move(x + delta * bar.width, y, { steps: 7 });
          await expect.poll(async () => Math.abs(Number(await field(sheet(), '动画播放头').getAttribute('aria-valuenow')) - (start + delta * clip.duration))).toBeLessThan(.006);
          await expect(marker).toHaveAttribute('data-time', String(start));
          await expect.poll(async () => (await uiPreviewPlacement(preview(labelId(lampId)))).x).toBeCloseTo(.43, 3);
          if (cancel) await page().keyboard.press('Escape');
        } finally { await page().mouse.up(); }
      };
      await drag(.15, true); await expect(marker).toHaveAttribute('data-time', '0.7'); await expect(row.locator('[data-time]')).toHaveCount(3);
      await expect(field(sheet(), '动画播放头')).toHaveAttribute('aria-valuenow', '0.7');
      await drag(.15, false); keyTime = Number(await marker.getAttribute('data-time')); assert.ok(Math.abs(keyTime - 1) < .006);
      await button(sheet(), '回到起点').press('Control+z'); await expect(marker).toHaveAttribute('data-time', '0.7'); await page().keyboard.press('Control+y'); await expect(marker).toHaveAttribute('data-time', String(keyTime));
      const bar = await lane.boundingBox(); assert.ok(bar); await page().mouse.dblclick(bar.x + bar.width * .8, bar.y + bar.height / 2); await expect(row.locator('[data-time]')).toHaveCount(4);
      assert.ok(Math.abs(Number(await row.locator('[data-time].selected').getAttribute('data-time')) - 1.6) < .005);
      await row.locator('[data-time].selected').press('Delete'); await expect(row.locator('[data-time]')).toHaveCount(3);
      await marker.click({ button: 'right' }); const menu = page().getByRole('menu', { name: /关键帧操作/ }); await context.assertPopoverFits('页面轨道右键菜单', menu);
      await menu.getByRole('menuitem', { name: '瞬切', exact: true }).click(); await expect(field(entry(), '到达此帧的缓动')).toHaveValue('step');
      await seek(sheet(), '动画播放头秒数', keyTime - .01); await expect.poll(async () => (await uiPreviewPlacement(preview(labelId(lampId)))).x).toBeCloseTo(.1, 3);
      await marker.click(); await expect.poll(async () => (await uiPreviewPlacement(preview(labelId(lampId)))).x).toBeCloseTo(.43, 3);
      await narrow(context, entry(), '深色页面动画轨道属性199px'); await captureEdges(context, 'ui-timeline-page-multitrack-dark', shelf(), 2, '00:02', entry());
      const saved = await context.save(), current = saved.ui.animations!.find(item => item.id === clip.id)!;
      assert.deepEqual(saved.ui.customPages.find(item => item.id === pageId)!.components, design); assert.deepEqual(current.tracks.slice(1), clip.tracks.slice(1));
      assert.deepEqual(current.tracks[0].keys[1], { id: keyId, time: keyTime, easing: 'step', value: .43 }); assert.equal(saved.schemaVersion, creatorWorkflowProjectFormat);
    });
    await context.check('预设在当前页预演两个对象、复制官方曲线、记录相对姿态并使用工程撤销重做', async () => {
      await openPresets('builtin_scale_in'); const workspace = shelf(), designer = entry();
      await expect(workspace.locator('[data-animation-track]')).toHaveCount(3); await expect(field(designer, '动画预设名称')).toHaveAttribute('readonly', '');
      await field(designer, '预设预览对象').selectOption(shipId);
      const real = preview(shipId); await frame(workspace, 'scaleX', .17).click();
      await expect.poll(() => real.evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).a)).toBeCloseTo(1.035, 4);
      await expect(canvas().locator('[data-motion-handle]')).toHaveCount(0);
      await field(designer, '预设预览对象').selectOption(lampId);
      const actualScale = () => preview(lampId).evaluate(element => { const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform); return Math.hypot(matrix.a, matrix.b); });
      await frame(workspace, 'scaleX', .17).click(); await expect.poll(actualScale).toBeCloseTo(1.035, 4); await expect(preview(labelId(lampId))).toHaveCSS('opacity', '1');
      await frame(workspace, 'scaleX', .17).press('Shift+F10'); const menu = page().getByRole('menu', { name: /关键帧操作/ }); await expect(menu).toBeVisible(); await expect(menu.getByRole('menuitem', { name:'复制关键帧' })).toBeDisabled(); await menu.press('Escape');
      await button(workspace, '另存为我的预设').click(); presetId = await picker().inputValue(); assert.ok(presetId && !presetId.startsWith('builtin_'));
      await field(designer, '动画预设名称').fill(presetName); await field(designer, '动画预设名称').press('Enter');
      await picker().selectOption('builtin_scale_in'); await picker().selectOption(presetId); await expect(field(designer, '动画预设名称')).toHaveAttribute('readonly', '');
      await button(workspace, '编辑共享预设').click(); await field(designer, '预设预览对象').selectOption(shipId); await frame(workspace, 'scaleX', .17).click();
      const handle = canvas().locator(`[data-motion-gizmo="${shipId}"] [data-motion-handle="move"]`), viewport = canvas().locator('.ui-motion-viewport');
      const start = await handle.boundingBox(), bounds = await viewport.boundingBox(), before = await uiPreviewPlacement(real); assert.ok(start && bounds);
      const pointer = { x: start.x + start.width / 2, y: start.y + start.height / 2 }, offset = { x: .035, y: .07 };
      await page().mouse.move(pointer.x, pointer.y); await page().mouse.down();
      try {
        await page().mouse.move(pointer.x + bounds.width * offset.x, pointer.y + bounds.height * offset.y, { steps: 7 });
        for (const axis of ['x', 'y'] as const) await expect.poll(async () => Math.abs((await uiPreviewPlacement(real))[axis] - before[axis] - offset[axis])).toBeLessThan(.005);
        await expect(workspace.locator('[data-animation-track]')).toHaveCount(3);
      } finally { await page().mouse.up(); }
      const relative: Partial<typeof offset> = {};
      for (const axis of ['x', 'y'] as const) {
        await frame(workspace, axis, .17).click(); const value = Number(await field(designer, '预设关键帧数值').inputValue());
        assert.ok(Math.abs(value - offset[axis]) < .005, `${axis} 未记录相对位移：${value}`); relative[axis] = value;
      }
      const undo = page().getByRole('button', { name: '撤销', exact: true }), redo = page().getByRole('button', { name: '重做', exact: true });
      await undo.click(); await expect(workspace.locator('[data-animation-track]')).toHaveCount(3);
      await expect(field(designer, '动画预设名称')).toHaveValue(presetName); await expect(field(designer, '预设预览对象')).toHaveValue(shipId);
      await redo.click(); await expect(frame(workspace, 'x', .17)).toBeVisible(); await expect(frame(workspace, 'y', .17)).toBeVisible();
      await undo.click(); await expect(workspace.locator('[data-animation-track]')).toHaveCount(3);
      context.evidence.presetCanvasGesture = { target: shipId, time: .17, expected: offset, recorded: relative };
      await field(designer, '预设预览对象').selectOption(lampId);
      const row = track(workspace, 'scaleX'), selected = frame(workspace, 'scaleX', .17);
      await selected.click({ button:'right' }); await menu.getByRole('menuitem', { name:'瞬切', exact:true }).click(); await expect(field(designer,'预设关键帧缓动')).toHaveValue('step');
      await selected.press('Shift+F10'); await menu.getByRole('menuitem', { name:'复制关键帧', exact:true }).click(); await expect(row.locator('[data-time]')).toHaveCount(4);
      const duplicateTime = Number(await row.locator('[data-time].selected').getAttribute('data-time')); assert.ok(duplicateTime > .17 && duplicateTime < .26);
      await undo.click(); await expect(row.locator('[data-time]')).toHaveCount(3); await redo.click(); await expect(row.locator('[data-time]')).toHaveCount(4);
      await frame(workspace, 'scaleX', duplicateTime).press('Delete'); await expect(row.locator('[data-time]')).toHaveCount(3);
      await seek(workspace, '预设播放头秒数', .09); await expect.poll(actualScale).toBeCloseTo(.84, 4); await field(workspace, '播放头属性值').fill('.94'); await field(workspace,'播放头属性值').press('Tab');
      await expect(frame(workspace,'scaleX',.09)).toBeVisible(); await expect.poll(actualScale).toBeCloseTo(.94, 4);
      await button(workspace, '结束共享编辑').click(); await expect(field(designer,'动画预设名称')).toHaveAttribute('readonly', '');
      await expect(workbenchSaveState(page())).toHaveAttribute('data-unsaved', 'true'); assert.ok(!(await context.read()).ui.animationPresets?.some(item => item.id === presetId));
      await narrow(context, designer, '深色预设动画属性199px'); await captureEdges(context, 'ui-timeline-preset-shared-dark', workspace, .26, '00:00.26', designer);
      const saved = await context.save(), preset = saved.ui.animationPresets!.find(item => item.id === presetId)!;
      assert.equal(preset.name, presetName); assert.deepEqual(preset.tracks[0].keys.map(item => [item.time, item.value, item.easing]), [[0,.84,'linear'], [.09,.94,'linear'], [.17,1.035,'step'], [.26,1,'ease']]);
      assert.deepEqual(Object.keys(preset).sort(), ['duration','id','name','tracks']); assert.deepEqual(saved.ui.customPages.find(item => item.id === pageId)!.components, design);
    });
    await context.check('保存重开后浅色同页动画架保持原曲线，199px 属性栏和真实对象预演可用', async () => {
      await context.reopen(); await context.setTheme('codexLight'); await openClip();
      await frame(entry(), lampTrack, keyTime).click(); await expect(field(entry(), '到达此帧的缓动')).toHaveValue('step'); await expect(field(entry(),'关键帧数值')).toHaveJSProperty('valueAsNumber', .43);
      await narrow(context, entry(), '浅色页面动画属性199px'); await captureEdges(context, 'ui-timeline-page-multitrack-light', shelf(), 2, '00:02', entry());
      await openPresets(presetId); const workspace = shelf(); await field(entry(), '预设预览对象').selectOption(lampId);
      await frame(workspace,'scaleX',.17).click(); await expect(field(entry(),'预设关键帧缓动')).toHaveValue('step'); await narrow(context, entry(), '浅色预设动画属性199px');
      await frame(workspace,'scaleX',.17).press('Shift+F10'); const menu = page().getByRole('menu', { name:/关键帧操作/ });
      await context.assertPopoverFits('同页动画架浅色关键帧菜单', menu); await context.capture('ui-timeline-preset-key-menu-light');
      await page().keyboard.press('Escape'); await expect(menu).toBeHidden(); await captureEdges(context, 'ui-timeline-preset-endpoints-light', workspace, .26, '00:00.26', entry());
      await button(workspace, '回到起点').click(); const real = preview(lampId); await expect(real).toHaveCSS('opacity','0');
      await button(entry(),'播放预览').click(); await expect(real).toHaveCSS('opacity','1');
      await button(workspace,'动画').click(); await expect(workspace).toHaveAttribute('data-expanded', 'false'); await expect(workbenchSaveState(page())).toHaveAttribute('data-unsaved','false');
      context.evidence.motionTimeline = { clipId: clip.id, trackId: lampTrack, keyId, keyTime, presetId, componentsUnchanged: true };
    });
  },
};
