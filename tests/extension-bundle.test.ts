import assert from 'node:assert/strict';
import test from 'node:test';
import { effectiveUiComponents, type Project } from '../src/core/model';
import { extensionCommandSchema, planExtension } from '../src/core/extensions';
import { extensionAppearanceGroups, extensionAppearanceSelection } from '../src/core/extension-bundle';
import type { ExtensionCommand, ExtensionSource } from '../src/core/extensions';
import { adopt, control, expectCandidate, install, packageSource, pageProject } from './helpers/extension-packages';

const packageId = 'ui.full_look';
function source(id = packageId, variant = false): ExtensionSource {
  const project = pageProject([control('caption', 'main', 'text', { text: '渡口' }), control('body', 'say', 'text', { text: '随包对白' })]);
  project.assets = [{ id: 'song', name: '对白标记', kind: 'image', path: 'assets/indicator.png' }];
  project.ui.continueIndicatorId = 'song'; project.ui.continueIndicatorWidth = 42;
  if (variant) project.ui.instances = [{ id: 'night', name: '夜色', components: [control('body', 'say', 'text', { text: '夜色对白' })] }];
  return packageSource(id, '1.0.0', project, [
    { kind: 'page', id: 'page_main', name: '渡口标题', slot: 'main' },
    { kind: 'page', id: 'page_say', name: '渡口对白', slot: 'say' },
    { kind: 'theme', id: 'title_music', name: '渡口图标', slot: 'continueIndicator' },
    ...(variant ? [{ kind: 'page' as const, id: 'page_night', name: '夜色对白', slot: 'say' as const, scheme: 'night' }] : []),
  ]);
}
function recipient() {
  const project = pageProject([control('old_title', 'main', 'text', { text: '自己的标题' }), control('old_body', 'say', 'text', { text: '自己的对白' })]);
  project.characters = [{ id: 'traveler', name: '旅人', color: '#ffffff', expressions: [] }];
  return project;
}
const record = (project: Project, id = packageId) => project.extensions!.installed.find(item => item.id === id)!;
function bundle(project: Project, resourceIds = ['page_main', 'page_say', 'title_music'], id = packageId) {
  return planExtension(project, { kind: 'adopt-bundle', packageId: id, schemeId: project.ui.activeInstanceId ?? 'base', resourceIds });
}

test('整套界面与配套主题在同一候选工程采用，保留剧情角色及原工程', () => {
  const project = recipient(), added = expectCandidate(install(project, source())), snapshot = structuredClone(added);
  const plan = bundle(added), adopted = expectCandidate(plan);
  assert.equal(plan.changed, true); assert.deepEqual(added, snapshot);
  assert.deepEqual(adopted.ui.components.map(component => component.text), ['渡口', '随包对白']);
  assert.equal(adopted.ui.continueIndicatorId, record(adopted).idMap.song);
  assert.equal(adopted.extensions!.adoptions.length, 2);
  assert.deepEqual(adopted.nodes, project.nodes); assert.deepEqual(adopted.characters, project.characters);
  assert.match(plan.impacts.join(), /一起生效或一起取消/);
  assert.match(plan.impacts.join(), /编辑 → 撤销.*一次撤销/);
});

test('整套采用中途遇到停用页时拒绝，前面的页面与主题都不写回', () => {
  const project = recipient(); project.ui.disabledPages = ['say'];
  const added = expectCandidate(install(project, source())), snapshot = structuredClone(added);
  const plan = bundle(added, ['page_main', 'title_music', 'page_say']);
  assert.equal(plan.canApply, false); assert.equal(plan.candidate, undefined);
  assert.match(plan.problems.join(), /对话页已停用/); assert.deepEqual(added, snapshot);
});

test('整套采用拒绝重复项目、同位置多个变体和跨包资源', () => {
  const added = expectCandidate(install(recipient(), source(packageId, true)));
  const plans = [bundle(added, ['page_main', 'page_main']), bundle(added, ['page_say', 'page_night']), bundle(added, ['page_main', 'missing'])];
  for (const plan of plans) { assert.equal(plan.canApply, false); assert.equal(plan.candidate, undefined); }
  assert.match(plans[0].problems.join(), /不重复/); assert.match(plans[1].problems.join(), /同一位置/); assert.match(plans[2].problems.join(), /此扩展/);
});

test('重复采用不生成修改或额外撤销步骤', () => {
  const added = expectCandidate(install(recipient(), source())), adopted = expectCandidate(bundle(added));
  const repeated = bundle(adopted); assert.equal(repeated.changed, false); assert.equal(repeated.candidate, adopted);
});

test('先单独采用并修改标题再整套采用对白时，不改变先前标题及其恢复记录', () => {
  const added = expectCandidate(install(recipient(), source())), beforeBundle = adopt(added, packageId, 'page_main');
  beforeBundle.ui.components.find(component => component.page === 'main')!.text = '先前修改的标题';
  const snapshot = structuredClone(beforeBundle), adopted = expectCandidate(bundle(beforeBundle, ['page_say']));
  assert.deepEqual(beforeBundle, snapshot);
  assert.deepEqual(adopted.ui.components.filter(component => component.page === 'main'), beforeBundle.ui.components.filter(component => component.page === 'main'));
  assert.deepEqual(adopted.extensions!.adoptions.find(adoption => adoption.slot === 'main'), beforeBundle.extensions!.adoptions.find(adoption => adoption.slot === 'main'));
  assert.equal(adopted.ui.continueIndicatorId, beforeBundle.ui.continueIndicatorId);
  assert.equal(beforeBundle.extensions!.adoptions.length, 1); assert.equal(adopted.extensions!.adoptions.length, 2);
});

test('预览后切换方案会拒绝旧整套命令，采用只改变当前方案', () => {
  const project = recipient();
  project.ui.instances = [{ id: 'day', name: '白天', components: [] }, { id: 'night', name: '夜间', components: [] }];
  project.ui.activeInstanceId = 'day';
  const added = expectCandidate(install(project, source())), beforeNight = effectiveUiComponents({ ...added.ui, activeInstanceId: 'night' });
  const selected: ExtensionCommand = { kind: 'adopt-bundle', packageId, schemeId: 'day', resourceIds: ['page_main', 'page_say'] };
  const adopted = expectCandidate(planExtension(added, selected));
  assert.deepEqual(effectiveUiComponents({ ...adopted.ui, activeInstanceId: 'night' }), beforeNight);
  assert.deepEqual(effectiveUiComponents(adopted.ui).map(component => component.text), ['渡口', '随包对白']);
  added.ui.activeInstanceId = 'night';
  assert.match(planExtension(added, selected).problems.join(), /方案已切换/);
});

test('同一位置的备选外观默认一个，优先当前已采用项', () => {
  const added = expectCandidate(install(recipient(), source(packageId, true))), installed = record(added);
  const groups = extensionAppearanceGroups(installed);
  assert.equal(groups.length, 3); assert.equal(groups.find(group => group.key === 'page:say')!.resources.length, 2);
  assert.deepEqual(extensionAppearanceSelection(added, installed), ['page_main', 'page_say', 'title_music']);
  const adopted = adopt(added, packageId, 'page_night');
  assert.deepEqual(extensionAppearanceSelection(adopted, record(adopted)), ['page_main', 'page_night', 'title_music']);
});

test('切换另一套外观保留上一包的本地改稿和完整前工程，不提供跨包整套恢复', () => {
  const otherId = 'ui.other_look', first = expectCandidate(install(recipient(), source())), both = expectCandidate(install(first, source(otherId)));
  const adopted = expectCandidate(bundle(both)); adopted.ui.components.find(component => component.page === 'say')!.text = '我修改过的对白';
  const snapshot = structuredClone(adopted), swapped = expectCandidate(bundle(adopted, undefined, otherId));
  assert.equal(swapped.ui.components.find(component => component.page === 'say')!.text, '随包对白');
  const kept = record(swapped).resources.find(resource => resource.kind === 'page' && resource.id === 'page_say');
  assert.equal(kept?.kind === 'page' && kept.local?.components[0].text, '我修改过的对白');
  assert.deepEqual(adopted, snapshot);
  assert.equal(extensionCommandSchema.safeParse({ kind: 'restore-bundle', packageId: otherId, schemeId: 'base', resourceIds: ['page_main', 'page_say', 'title_music'] }).success, false);
  const resumed = expectCandidate(bundle(swapped));
  assert.equal(resumed.ui.components.find(component => component.page === 'say')!.text, '我修改过的对白');
});

test('采用时后半项的原图片缺失，已经计算的页面替换也不写回', () => {
  const project = recipient(); project.assets = [{ id: 'old_song', name: '原图标', kind: 'image', path: 'assets/original.png' }]; project.ui.continueIndicatorId = 'old_song';
  const added = expectCandidate(install(project, source()));
  added.assets = added.assets.filter(asset => asset.id !== 'old_song');
  const snapshot = structuredClone(added), plan = bundle(added);
  assert.equal(plan.canApply, false); assert.equal(plan.candidate, undefined); assert.match(plan.problems.join(), /采用前引用的图片/); assert.deepEqual(added, snapshot);
});
