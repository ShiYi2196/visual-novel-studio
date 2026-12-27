import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { linePlaybackPlan, linePreviewSnapshot, sampleLinePlaybackFrame } from '../src/core/line-preview';
import { createProject, projectSchema } from '../src/core/model';
import { createParameterHud } from '../src/core/parameter-hud';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { applyTextScript } from '../src/core/text-script';
import type { TextPreviewProps } from '../src/renderer/StoryPreview';

function fixture() {
  const project = createProject('航道');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const { sceneId, next } = passage;
  project.variables.push({ id: 'tide', name: '潮位', type: 'string', initial: '低潮', persistent: false });
  createParameterHud(project, 'tide');
  project.assets.push({ id: 'sea', name: '海面', kind: 'image', path: 'assets/sea.png' });
  passage.lines = [
    { id: 'wave', text: '浪花散去。', actions: [{ kind: 'background', assetId: 'sea', transition: 'none' }] },
    { id: 'fog', text: '薄雾没过船头。', actions: [{ kind: 'hideInterface' }] },
    { id: 'channel', text: '前方有两条航道。', actions: [] },
  ];
  passage.next = 'route';
  project.nodes.push(
    { id: 'route', kind: 'choice', sceneId, name: '航道', x: 500, y: 0, prompt: '从哪里靠岸？', choices: [
      { id: 'west', text: '驶向西码头', target: 'pier' }, { id: 'east', text: '绕过东灯塔', target: 'tower' },
      { id: 'reef', text: '穿过暗礁', target: 'tower', condition: { kind: 'compare', variableId: 'tide', operator: 'eq', value: '高潮' } },
    ] },
    { id: 'pier', kind: 'passage', sceneId, name: '西码头', x: 700, y: 0, next: 'merge', lines: [{ id: 'lights', text: '灯亮了。', actions: [{ kind: 'showInterface' }] }] },
    { id: 'tower', kind: 'passage', sceneId, name: '东灯塔', x: 700, y: 200, next: 'merge', lines: [{ id: 'still', text: '还有雾。', actions: [] }] },
    { id: 'merge', kind: 'passage', sceneId, name: '靠岸', x: 900, y: 0, next, lines: [{ id: 'shore', text: '靠岸。', actions: [] }] },
  );
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { project, passage };
}

test('延迟台词前的显隐跨句生效，等待结束后才继承尾部指令，回拖可恢复', () => {
  const { project, passage } = fixture();
  const sheet = createLinePerformance();
  const commands = addLineTrack(sheet, 'command');
  putLineCue(sheet, commands.id, .25, { kind: 'hideInterface' });
  putLineCue(sheet, addLineTrack(sheet, 'dialogue').id, .5, { kind: 'lineText' });
  putLineCue(sheet, commands.id, .75, { kind: 'showInterface' });
  passage.lines[1].actions = [sheet];
  const snapshot = linePreviewSnapshot(project, { nodeId: passage.id, lineId: 'fog' });
  const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
  const frame = (time: number) => sampleLinePlaybackFrame(snapshot.before, plan, time).state;
  assert.deepEqual([249, 250, 749, 750, 500, 0].map(time => frame(time).interfaceVisible !== false), [true, false, false, true, false, true]);
  assert.equal(frame(250).dialogue?.id, 'wave');
  const next = () => linePreviewSnapshot(project, { nodeId: passage.id, lineId: 'channel' }).before;
  assert.equal(next().interfaceVisible, false);
  sheet.waitForEnd = true;
  assert.equal(next().interfaceVisible, true);
});

test('本句定时转入选项时保留转入前的隐藏指令，清除旧对白', () => {
  const { project, passage } = fixture();
  const sheet = createLinePerformance();
  const track = addLineTrack(sheet, 'command');
  putLineCue(sheet, track.id, .25, { kind: 'hideInterface' });
  putLineCue(sheet, track.id, .5, { kind: 'storyCue', command: { operation: 'route', targetId: 'route' } });
  putLineCue(sheet, track.id, .75, { kind: 'showInterface' });
  passage.lines[1].actions = [sheet];
  passage.next = 'tower';
  const { after } = linePreviewSnapshot(project, { nodeId: 'route' });
  assert.equal(after.interfaceVisible, false);
  assert.equal(after.dialogue, undefined);
  assert.equal(after.backgroundId, 'sea');
});

test('导演视窗与本句预览同步显隐，选项独立显示，文本光标不提前执行显示', async () => {
  const result = await build({ entryPoints: [fileURLToPath(new URL('../src/renderer/StoryPreview.tsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.css': 'empty' },
    define: { 'document.fullscreenEnabled': 'false', 'document.body': 'null' }, logLevel: 'silent' });
  const module = { exports: {} as typeof import('../src/renderer/StoryPreview') };
  const load = createRequire(import.meta.url);
  const loadForServer = (name: string) => name === 'react-dom' ? { ...load(name), createPortal: () => null } : load(name);
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, loadForServer);
  const { project, passage } = fixture();
  const saved = projectSchema.parse(project);
  const render = (props: Partial<TextPreviewProps>) => renderToStaticMarkup(createElement(module.exports.TextPreview, {
    project: saved, source: '', sourceMap: [], assetUrl: id => id && '/fixture/' + id, ...props,
  }));
  const interfaceMarkup = /ui-dialogue-preview|ui-dialogue-quick-menu|data-hud-id/;
  for (const openLineSheet of [undefined, '']) {
    for (const lineId of ['fog', 'channel']) {
      const frame = render({ openLineSheet, selection: { nodeId: passage.id, lineId } });
      assert.match(frame, /text-stage-background/);
      assert.doesNotMatch(frame, interfaceMarkup);
    }
    const branch = (id: string) => render({ openLineSheet, selection: { nodeId: 'merge', lineId: 'shore', routeChoices: { 'route:0': id } } });
    assert.doesNotMatch(branch('east'), interfaceMarkup);
    const restored = branch('west');
    assert.match(restored, /ui-dialogue-preview/);
    assert.match(restored, /data-hud-id/);
  }
  const choice = render({ nodeSelection: 'route' });
  assert.match(choice, /text-stage-background.*从哪里靠岸？.*驶向西码头.*绕过东灯塔/);
  assert.doesNotMatch(choice, interfaceMarkup);
  assert.doesNotMatch(choice, /穿过暗礁/);
  passage.lines.push({ id: 'cut', silent: true, text: '', actions: [{ kind: 'showInterface' }, { kind: 'hideInterface' }] });
  const cut = render({ project, selection: { nodeId: passage.id, lineId: 'cut' }, embeddedTimeline: true });
  assert.match(cut, /从哪里靠岸？/);
  assert.doesNotMatch(cut, interfaceMarkup);
  const source = '旁白：浪花散去。\n@隐藏界面\n@等待：1\n@显示界面\n旁白：靠岸。';
  const parsed = applyTextScript(createProject(), source);
  const cursor = (command: string) => render({ project: parsed.project, source, sourceMap: parsed.sourceMap, cursorOffset: source.indexOf(command) });
  assert.doesNotMatch(cursor('@隐藏界面'), interfaceMarkup);
  assert.doesNotMatch(cursor('@等待'), interfaceMarkup);
  assert.match(cursor('@显示界面'), /ui-dialogue-preview/);
});
