import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import { configureSampleBackgroundMusic } from '../scripts/lib/sample-audio-source';
import test from 'node:test';
import { createCustomUiPage } from '../src/core/game-flow';
import { addGameFlowStep, connectGameFlowNodes, flowNodeIds } from '../src/core/game-flow-graph';
import { gameFlowTransition, setGameFlowTransition } from '../src/core/game-flow-transitions';
import { createProject } from '../src/core/model';

const dissolve = { mode: 'dissolve', duration: .8 } as const;

test('空新游戏入口仅在有效连线有设置时执行，菜单画面在清理前捕获', () => {
  const project = createProject('入口过渡编译');
  const unchanged = structuredClone(project);
  setGameFlowTransition(project, flowNodeIds.newGame, dissolve);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  connectGameFlowNodes(project, flowNodeIds.newGame, undefined);
  assert.ok(validateProject(project).some(issue => issue.severity === 'error' && issue.code === 'gameFlow.connections' && issue.gameFlow?.phase === 'beforeNewGame'));
  assert.deepEqual(gameFlowTransition(project, flowNodeIds.newGame), dissolve, '断线保留作者的过渡设置');
  connectGameFlowNodes(project, flowNodeIds.newGame, flowNodeIds.story);
  setGameFlowTransition(project, flowNodeIds.newGame, undefined);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.equal(unchanged.gameFlow, undefined);
});

test('标题音乐由真实页面事件播放，SDK开场不再预播主题配置', () => {
  const project = createProject();
  project.assets.push({ id: 'title_music', kind: 'audio', name: '标题音乐', path: 'assets\\title.ogg' });
  configureSampleBackgroundMusic(project, 'ui:main', 'title_music', .6);
  const page = createCustomUiPage(project, '静音开场');
  addGameFlowStep(project, 'beforeTitle', { id: 'opening', kind: 'page', pageId: page.id });
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('只有入口过渡或没有开场时不打断已有标题曲，未配置音乐保留明确空值', () => {
  const project = createProject();
  setGameFlowTransition(project, flowNodeIds.launch, dissolve);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});
