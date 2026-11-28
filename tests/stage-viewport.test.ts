import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, stageViewportSchema, type StageViewport } from '../src/core/model';
import { hasStageViewport, setStageViewport, stageViewport, stageViewportMapping } from '../src/core/stage-viewport';
import { samePage } from '../src/core/extension-pages';
import { extensionResourceModified } from '../src/core/extensions';
import { adopt, expectCandidate, install, packageSource, pageProject, restore, sayControls, sayPage } from './helpers/extension-packages';

const region: StageViewport = { x: .1, y: .2, width: .6, height: .5, fit: 'contain' };

test('未配置演出区域的旧工程保持全屏且读取不写回数据', () => {
  const project = createProject(), before = structuredClone(project);
  assert.equal(hasStageViewport(project), false);
  assert.deepEqual(stageViewport(project), { x: 0, y: 0, width: 1, height: 1, fit: 'contain' });
  assert.deepEqual(stageViewportMapping(project), {
    viewport: { x: 0, y: 0, width: project.width, height: project.height },
    content: { x: 0, y: 0, width: project.width, height: project.height }, scale: 1, offsetX: 0, offsetY: 0,
  });
  assert.deepEqual(project, before);
  assert.equal(projectSchema.parse(project).ui.pages?.say?.stageViewport, undefined);
});

test('演出区域采用当前界面方案的对话页配置并允许显式恢复全屏', () => {
  const project = createProject();
  setStageViewport(project, region);
  project.ui.instances = [{ id: 'child', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'child';
  assert.deepEqual(stageViewport(project), region);
  setStageViewport(project, null);
  assert.equal(hasStageViewport(project), false);
  assert.equal(project.ui.instances[0].pages!.say!.stageViewport, null);
  setStageViewport(project, undefined);
  assert.deepEqual(stageViewport(project), region);
  assert.equal(project.ui.instances[0].pages, undefined);
  const changed = { ...region, x: .3 };
  setStageViewport(project, changed);
  changed.x = .8;
  assert.equal(stageViewport(project).x, .3);
  assert.deepEqual(project.ui.pages!.say!.stageViewport, region);
  const read = stageViewport(project);
  read.x = .9;
  assert.equal(stageViewport(project).x, .3);
});

test('演出区域按整幅作品居中适应或填充裁切，不改变演出坐标', () => {
  const project = createProject();
  project.width = 1000; project.height = 500;
  const contain = stageViewportMapping(project, region);
  assert.deepEqual(contain, {
    viewport: { x: 100, y: 100, width: 600, height: 250 },
    content: { x: 150, y: 100, width: 500, height: 250 }, scale: .5, offsetX: 150, offsetY: 100,
  });
  assert.deepEqual(stageViewportMapping(project, { ...region, fit: 'cover' }), {
    viewport: { x: 100, y: 100, width: 600, height: 250 },
    content: { x: 100, y: 75, width: 600, height: 300 }, scale: .6, offsetX: 100, offsetY: 75,
  });
});

test('演出区域拒绝零尺寸和非有限坐标，但允许部分超出画面', () => {
  for (const patch of [{ width: 0 }, { height: -1 }, { x: Infinity }, { y: NaN }, { width: Infinity }]) {
    assert.equal(stageViewportSchema.safeParse({ ...region, ...patch }).success, false);
  }
  assert.equal(stageViewportSchema.safeParse({ ...region, x: -.2, width: 2 }).success, true);
  const project = createProject();
  const before = structuredClone(project);
  assert.throws(() => setStageViewport(project, { ...region, width: 0 }));
  assert.deepEqual(project, before);
  project.ui.activeInstanceId = 'deleted';
  assert.throws(() => setStageViewport(project, region), /界面方案已不存在/);
});

test('演出区域随对话页采用、未改动升级和恢复保存，安装阶段不改变当前舞台', () => {
  const source = (version: string, viewport: StageViewport) => packageSource('sample.stage', version, pageProject(sayControls(), project => {
    setStageViewport(project, viewport);
  }), [sayPage()]);
  const first = source('1.0.0', region);
  let project = createProject();
  setStageViewport(project, { ...region, x: .02 });
  const before = structuredClone(project.ui);
  project = expectCandidate(install(project, first));
  assert.deepEqual(project.ui, before);
  project = adopt(project, first.manifest.id, 'say_page');
  assert.deepEqual(stageViewport(project), region);
  assert.equal(extensionResourceModified(project, first.manifest.id, 'say_page'), false);
  const next = { ...region, fit: 'cover' as const };
  project = expectCandidate(install(project, source('2.0.0', next)));
  assert.deepEqual(stageViewport(project), next);
  project = restore(project, first.manifest.id, 'say_page');
  assert.deepEqual(project.ui, before);
});

test('已编辑演出区域的扩展升级保留本地配置，重新采用还原保存的修改', () => {
  const source = (version: string, viewport: StageViewport) => packageSource('sample.localstage', version, pageProject(sayControls(), project => {
    setStageViewport(project, viewport);
  }), [sayPage()]);
  const first = source('1.0.0', region);
  let project = adopt(expectCandidate(install(createProject(), first)), first.manifest.id, 'say_page');
  const local = { ...region, width: .4 };
  setStageViewport(project, local);
  assert.equal(extensionResourceModified(project, first.manifest.id, 'say_page'), true);
  project = expectCandidate(install(project, source('2.0.0', { ...region, width: .7 })));
  assert.deepEqual(stageViewport(project), local);
  project = restore(project, first.manifest.id, 'say_page');
  assert.equal(hasStageViewport(project), false);
  project = adopt(project, first.manifest.id, 'say_page');
  assert.deepEqual(stageViewport(project), local);
});

test('派生方案采用未配置区域的旧扩展显式回到全屏，恢复后重新继承上级', () => {
  const source = packageSource('sample.fullstage', '1.0.0', pageProject(sayControls()), [sayPage()]);
  let project = createProject();
  setStageViewport(project, region);
  project.ui.instances = [{ id: 'child', name: '派生方案', components: sayControls(), pages: { say: { layout: 'custom' } } }];
  project.ui.activeInstanceId = 'child';
  const before = structuredClone(project.ui);
  project = adopt(expectCandidate(install(project, source)), source.manifest.id, 'say_page');
  assert.equal(hasStageViewport(project), false);
  assert.equal(project.ui.instances![0].pages!.say!.stageViewport, null);
  assert.equal(extensionResourceModified(project, source.manifest.id, 'say_page'), false);
  project = restore(project, source.manifest.id, 'say_page');
  assert.deepEqual(project.ui, before);
  assert.deepEqual(stageViewport(project), region);
  assert.equal(samePage({ components: [], settings: {} }, { components: [], settings: { stageViewport: null } }), true);
});
