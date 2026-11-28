import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type Project, type StageViewport } from '../src/core/model';
import { setStageViewport } from '../src/core/stage-viewport';
import { compileProject } from '../src/runtime/compiler';
import { createStageViewportRuntime } from '../src/runtime/stage-viewport-runtime';

const region: StageViewport = { x: .1, y: .2, width: .6, height: .5, fit: 'contain' };

function fixture(): Project {
  const project = createProject('舞台渲染');
  project.width = 1000;
  project.height = 500;
  project.assets.push({ id: 'background', kind: 'image', name: '背景', path: 'assets/background.png' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '背景在区域内，文字不随背景移动。';
  passage.lines[0].actions = [
    { kind: 'background', assetId: 'background', transition: 'fade', wait: false },
    { kind: 'camera', x: .5, y: .5, zoom: 1.1, rotation: 0, duration: .4, easing: 'linear', wait: false },
    { kind: 'shake', direction: 'horizontal', amplitude: 2, duration: .2, wait: false },
  ];
  return project;
}

function generated(project: Project) {
  const result = compileProject(project);
  assert.deepEqual(result.diagnostics.filter(issue => issue.severity === 'error'), []);
  return result.files;
}

test('旧作品和显式全屏不生成舞台包装代码；同一输出目录恢复全屏不依赖删除脚本', () => {
  const project = fixture(), old = generated(project);
  assert.doesNotMatch(Object.values(old).join('\n'), /vn_stage_viewport/);
  setStageViewport(project, region);
  const mapped = generated(project);
  assert.deepEqual(Object.keys(mapped).sort(), Object.keys(old).sort());
  assert.match(mapped['game/options.rpy'], /def vn_stage_viewport_master\(child\):/);
  setStageViewport(project, { x: 0, y: 0, width: 1, height: 1, fit: 'cover' });
  const full = generated(project);
  for (const name of ['game/story.rpy', 'game/screens.rpy', 'game/options.rpy']) assert.equal(full[name], old[name]);
});

test('适应和填满保留原生舞台尺寸，最后等比变换并裁切；越出画布的区域不扩张实际裁切面', () => {
  const project = fixture();
  setStageViewport(project, region);
  const contain = createStageViewportRuntime(project);
  assert.match(contain, /source = Fixed\(child, xysize=\(1000, 500\), clipping=True\)/);
  assert.match(contain, /zoom=0\.5, pos=\(absolute\(0\), absolute\(0\)\)/);
  assert.match(contain, /Fixed\(placed, pos=\(150, 100\), xysize=\(500, 250\), clipping=True\)/);
  setStageViewport(project, { ...region, fit: 'cover' });
  const cover = createStageViewportRuntime(project);
  assert.match(cover, /zoom=0\.6, pos=\(absolute\(0\), absolute\(-25\)\)/);
  assert.match(cover, /Fixed\(placed, pos=\(100, 100\), xysize=\(600, 250\), clipping=True\)/);
  setStageViewport(project, { x: -.3, y: 0, width: .7, height: .5, fit: 'contain' });
  assert.match(createStageViewportRuntime(project), /Fixed\(placed, pos=\(0, 0\), xysize=\(300, 250\), clipping=True\)/);
  setStageViewport(project, { ...region, x: 2 });
  assert.match(createStageViewportRuntime(project), /Fixed\(placed, pos=\(1000, 100\), xysize=\(0, 250\), clipping=True\)/);
});

test('派生方案只映射剧情的 master；不改开场影片、对白、选项、菜单或推进语句', () => {
  const project = fixture();
  project.ui.instances = [{ id: 'child', name: '派生', components: [] }];
  const plain = generated(project);
  setStageViewport(project, region);
  project.ui.activeInstanceId = 'child';
  const files = generated(project), settings = files['game/options.rpy'], story = files['game/story.rpy'];
  assert.match(settings, /config\.layer_transforms\["master"\] = list\(config\.layer_transforms\.get\("master", \[\]\)\) \+ \[vn_stage_viewport_master\]/);
  assert.match(settings, /"vn_current_node", None\) is not None.*not getattr\(renpy\.store, "main_menu", False\).*not getattr\(renpy\.store, "vn_flow_phase", None\)/);
  assert.doesNotMatch(settings, /layer_transforms\[(?:None|"screens"|"overlay")\]|screenshot|Layer\("master"\)|interact_callbacks/);
  assert.equal(files['game/01-vn-game-flow.rpy'], plain['game/01-vn-game-flow.rpy']);
  const authored = (script: string) => script.slice(script.indexOf('label start:')).replaceAll('vn_stage_viewport_transition(fade)', 'fade');
  assert.equal(authored(story), authored(plain['game/story.rpy']));
  assert.match(story, /renpy\.transition\(vn_stage_viewport_transition\(fade\), layer="master"\)/);
  assert.match(story, /camera master at vn_camera_/);
  assert.match(story, /show layer master at vn_blueprint_shake/);
  const screens = files['game/screens.rpy'];
  assert.match(screens, /screen vn_interaction\([^]*?    fixed:\n        at vn_stage_viewport_master\n        for hotspot, _vn_hit_rect in vn_stage_viewport_hotspots\(hotspots\):[^]*?properties \{ "focus_rect": _vn_hit_rect \}[^]*?    frame:\n        xpos/);
  assert.match(screens, /at \(vn_stage_viewport_master if _vn_layer != "master" else None\)/);
  for (const name of ['say', 'choice', 'main_menu']) {
    const start = new RegExp(`^screen ${name}\\(`, 'm');
    const section = (script: string) => script.slice(script.search(start)).split('\nscreen ')[0];
    assert.ok(start.test(screens));
    assert.equal(section(screens), section(plain['game/screens.rpy']));
  }
  setStageViewport(project, null);
  assert.equal(generated(project)['game/options.rpy'], plain['game/options.rpy']);
});
