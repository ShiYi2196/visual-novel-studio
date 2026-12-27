import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { bindStageHotspot, type InteractionNode } from '../../src/core/interaction-stage-edit';
import type { ActorTransitionRule, Project, StoryNode, VisualObject } from '../../src/core/model';
import { bindObjectEvent } from '../../src/core/object-event';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { validateProject } from '../../src/core/validate';
import { createVisualObject, visualPose } from '../../src/core/visual-object';
import { visualPhasePose } from '../../src/core/visual-transitions';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { pngMetadata } from '../../src/desktop/png-metadata';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { createClickAssignmentGraph } from './aihong-interaction';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';

const instanceId = 'postcard';
const shift = { mode: 'move', duration: 1 } as const;
const shortExit = { mode: 'move', duration: .5 } as const;
const pictures = { home: '雨中小院', market: '市集', banquet: '夜宴', gate: '城门', boat: '远舟', memory: '旧忆', street: '街巷' };

function postcard(assetId: keyof typeof pictures, center: number, width: number, replace?: ActorTransitionRule['mode']): VisualObject {
  const card = createVisualObject('image', assetId);
  const pose = { ...card.keyframes[0], x: center, y: .42, opacity: assetId === 'boat' ? .8 : 1 };
  if (replace) card.visualTransitions = { enter: { mode: 'move', duration: 2 }, replace: { mode: replace, duration: 1 }, exit: { mode: 'fade', duration: .25 } };
  return { ...card, instanceId, name: pictures[assetId], width, height: width, duration: 0, persistent: true,
    keyframes: [pose, { ...pose, duration: 4, x: center + .08 }] };
}

function createPictures() {
  const first = postcard('market', .48, .46);
  first.transitionWait = true;
  first.visualTransitions = { enter: shift, exit: { mode: 'fade', duration: .25 } };
  const same = { ...first, name: '重看市集', visualTransitions: { enter: shift, exit: shortExit } };
  const spread = postcard('banquet', .31, .36);
  const dissolve = postcard('gate', .67, .34, 'dissolve');
  dissolve.transitionWait = true;
  const fade = postcard('boat', .66, .27, 'fade');
  const move = postcard('memory', .30, .28, 'move');
  const mix = postcard('street', .49, .22, 'dissolve');
  const paper = { ...createVisualObject('solid'), instanceId: 'paper', color: '#f3e4c9', layer: 1, duration: 1.5 };
  const picture: VisualObject = { ...createVisualObject('image', 'boat'), instanceId: 'picture', width: .8, height: .8, startAt: .25, duration: 1,
    visualTransitions: { enter: { mode: 'move', duration: .25 }, exit: { mode: 'move', duration: .25 } } };
  const album: VisualObject = { ...createVisualObject('group'), instanceId: 'album', name: '相册末页', width: .5, height: .5, duration: 1.5,
    transitionWait: true, visualTransitions: { enter: { mode: 'dissolve', duration: .25 }, exit: { mode: 'move', duration: .25 } }, children: [paper, picture] };
  album.keyframes[0].y = .42;
  return { first, same, spread, dissolve, fade, move, mix, album, paper, picture };
}

type Pictures = ReturnType<typeof createPictures>;

function buildFlow(project: Project, cards: Pictures) {
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const { sceneId, next } = passage;
  assert.ok(next);
  const inspect = (id: string, prompt: string, target: string): InteractionNode => ({ kind: 'interaction', sceneId, id, name: prompt, prompt,
    x: id === 'inspect' ? 600 : 1200, y: 120, showHints: true, timeoutSeconds: 0, cancel: 'last_page',
    hotspots: [{ id: id + '_card', name: '收起画片', x: .05, y: .18, width: .1, height: .1, target }] });
  const active = inspect('inspect', '找出刚刚出现的街巷画片。', 'close_album');
  const leaving = inspect('leaving', '画片正随风散去。按 Esc 翻到末页。', next);
  passage.next = active.id;
  passage.lines = [
    { id: 'arrive', text: '一张画片从窗边飘了过来。', actions: [{ kind: 'background', assetId: 'home', transition: 'none' }, cards.first] },
    { id: 'again', text: '是那条熟悉的街。', actions: [cards.same] },
    { id: 'put_away', text: '我把它夹回书里。', actions: [{ kind: 'hideVisual', instanceId }] },
    { id: 'spread', text: '下一张，是旧时的夜宴。', actions: [cards.spread] },
    { id: 'dissolve', text: '灯火渐远，城门浮现。', actions: [cards.dissolve] },
    { id: 'fade', text: '合上眼，再睁开，只剩一叶舟。', actions: [cards.fade] },
    { id: 'move', text: '一阵风掠过，画片交错而过。', actions: [cards.move] },
    { id: 'mix', text: '', silent: true, actions: [cards.mix] },
  ];
  const close: Extract<StoryNode, { kind: 'passage' }> = { kind: 'passage', sceneId, id: 'close_album', name: '收起画片', x: 900, y: 120, next: leaving.id,
    lines: [{ id: 'dismiss', text: '', silent: true, actions: [{ kind: 'hideVisual', instanceId, wait: false, exitTransition: shift }] }] };
  project.nodes.push(active, close, leaving, { kind: 'passage', sceneId, id: 'last_page', name: '末页', x: 1500, y: 120, next,
    lines: [{ id: 'last_picture', text: '末页的船，终于驶出了画框。', actions: [cards.album] }] });
  for (const node of [active, leaving]) bindStageHotspot(project, node, node.hotspots[0], { kind: 'visual', instanceId });
  project.variables.push({ id: 'visual_step', type: 'number', name: '画片事件序号', initial: 0, persistent: false });
  const { graph } = createClickAssignmentGraph(project, '记录画片事件', 'visual_step');
  const events = ['arrive', 'put_away', 'dissolve', 'fade', 'dismiss'].map((lineId, index) => {
    const owner = lineId === 'dismiss' ? close : passage;
    const line = owner.lines.find(item => item.id === lineId)!;
    const actionIndex = line.actions.length - 1;
    bindObjectEvent(project, { nodeId: owner.id, lineId, index: actionIndex, expected: line.actions[actionIndex], graphId: graph.id, inputs: { click_value: index + 1 } });
    return { nodeId: owner.id, lineId, actionIndex };
  });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return events;
}

function layer(object: VisualObject, elapsed: number, skipEnter = false) {
  const pose = visualPose(object, elapsed), phase = visualPhasePose(object, elapsed, skipEnter);
  return { instanceId: object.instanceId, assetId: object.assetId ?? '', elapsed, skipEnter, width: object.width, height: object.height,
    x: pose.x + phase.x, y: pose.y, opacity: pose.opacity * phase.opacity };
}

type Layer = ReturnType<typeof layer>;
type Phase = ActorTransitionRule & { elapsed: number };
type Clip = { elapsed: number; skipEnter: boolean; layers: Layer[]; replace?: Phase; exiting?: Phase; children?: Layer[] };

function blend(source: Layer, opacity: number, offset: number) {
  return { ...source, opacity: source.opacity * opacity, x: source.x + offset };
}

function show(object: VisualObject, elapsed: number): Clip {
  return { elapsed, skipEnter: false, layers: [layer(object, elapsed)] };
}

function replace(object: VisualObject, elapsed: number, frozen: Layer[]): Clip {
  const rule = object.visualTransitions!.replace!, progress = elapsed / rule.duration;
  const current = layer(object, elapsed, true);
  if (progress >= 1) return { elapsed, skipEnter: true, layers: [current] };
  const previousAlpha = rule.mode === 'fade' ? Math.max(0, 1 - 2 * progress) : 1 - progress;
  const currentAlpha = rule.mode === 'fade' ? Math.max(0, 2 * progress - 1) : progress;
  const distance = rule.mode === 'move' ? .15 : 0;
  return { elapsed, skipEnter: true, replace: { ...rule, elapsed }, layers: [blend(current, currentAlpha, distance * (progress - 1)),
    ...frozen.map(view => blend(view, previousAlpha, distance * progress))] };
}

function exit(clip: Clip, rule: ActorTransitionRule, elapsed: number): Clip | undefined {
  const progress = elapsed / rule.duration;
  if (progress >= 1) return;
  const offset = rule.mode === 'move' ? .15 * progress : 0;
  return { ...clip, exiting: { ...rule, elapsed }, layers: clip.layers.map(view => blend(view, 1 - progress, offset)) };
}

function steps(cards: Pictures) {
  const at = (position: string, writes: number, clip?: Clip, remaining = 0) => ({ position, writes, clip, remaining });
  const arrive = (elapsed: number) => at('arrive', elapsed < 1 ? 0 : 1, show(cards.first, elapsed), 1 - elapsed);
  const repeated = show(cards.same, 1.25);
  const putAway = (elapsed: number) => at('put_away', elapsed < .5 ? 1 : 2, exit(repeated, shortExit, elapsed), .5 - elapsed);
  const spread = show(cards.spread, .25);
  const dissolve = (elapsed: number) => at('dissolve', elapsed < 1 ? 2 : 3, replace(cards.dissolve, elapsed, spread.layers), 1 - elapsed);
  const fade = (elapsed: number) => at('fade', 4, replace(cards.fade, elapsed, [layer(cards.dissolve, 1, true)]));
  const move = (elapsed: number) => replace(cards.move, elapsed, [layer(cards.fade, 1, true)]);
  const frozen = move(.375).layers;
  const mix = (elapsed: number) => replace(cards.mix, elapsed, frozen);
  const inspect = (elapsed: number) => ({ ...at('inspect', 4, mix(elapsed)), hotspot: elapsed > 0 ? 'available' : 'object' });
  const leaving = (elapsed: number) => ({ ...at('leaving', 5, exit(mix(.5), shift, elapsed)), hotspot: 'object' });
  const album = (elapsed: number) => {
    const clip = show(cards.album, elapsed), local = elapsed - cards.picture.startAt!;
    clip.children = [layer(cards.paper, elapsed)];
    if (local >= 0 && local < cards.picture.duration) clip.children.push(layer(cards.picture, local));
    return at('last_picture', 5, elapsed < cards.album.duration ? clip : undefined, Math.max(0, .25 - elapsed));
  };
  const point = (view: Layer) => ({ x: view.x, y: view.y });
  return [
    arrive(0), { ...arrive(.5), tick: .5, shot: 'enter' }, { ...arrive(1), tick: .5 },
    { ...at('again', 1, show(cards.same, 1)), key: 'advance' }, { ...at('again', 1, repeated), tick: .25 },
    { ...putAway(0), key: 'advance' }, { ...putAway(.25), tick: .25 }, { ...putAway(.5), tick: .25 },
    { ...at('spread', 2, spread), key: 'advance', tick: .25 }, { ...dissolve(0), key: 'advance' },
    { ...dissolve(.375), tick: .375 }, { ...dissolve(1), tick: .625 },
    { ...fade(0), key: 'advance' }, ...[.25, .5, .75, 1].map(elapsed => ({ ...fade(elapsed), tick: .25 })),
    { ...at('move', 4, move(0)), key: 'advance' }, { ...at('move', 4, move(.375)), tick: .375 },
    { ...inspect(0), key: 'advance' }, { ...inspect(0), click: point(frozen[0]) },
    { ...inspect(.5), tick: .5, shot: 'mix' }, { ...inspect(.5), click: point(frozen[1]) },
    { ...inspect(.5), key: 'pause', paused: true, tick: 2 }, { ...inspect(.5), key: 'resume' },
    { ...inspect(.5), key: 'save' }, { ...inspect(1), tick: .5 }, { ...inspect(.5), key: 'load' },
    { ...leaving(0), click: point(mix(.5).layers[0]) }, { ...leaving(.25), tick: .25, shot: 'exit' },
    { ...leaving(.25), click: point(exit(mix(.5), shift, .25)!.layers[0]) }, { ...leaving(.25), key: 'save' },
    { ...leaving(1), tick: .75 }, { ...inspect(.5), key: 'back', writes: 5, value: 4 },
    { ...leaving(.25), key: 'load' }, { ...leaving(1), tick: .75 },
    { ...album(.125), key: 'cancel', tick: .125 }, { ...album(.25), tick: .125 }, { ...album(.375), tick: .125 },
    { ...album(.75), tick: .375, shot: 'album' }, { ...album(1.125), tick: .375 }, { ...album(1.25), tick: .125 },
    { ...album(1.375), tick: .125 }, { ...album(1.5), tick: .125 },
  ];
}

export async function checkGodotVisualTransitions({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession();
  try {
    const cards = createPictures();
    let events: ReturnType<typeof buildFlow> = [];
    const fixture = await saveAuthorUiFixture(session.root, '雨中画册', async ({ project, fixtureDirectory }) => {
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      for (const [id, name] of Object.entries(pictures)) {
        const file = `assets/ai_story_${id}.png`;
        await fs.copyFile(path.join(resources, 'templates', 'aihong', file), path.join(fixtureDirectory, file));
        project.assets.push({ id, name, kind: 'image', category: 'scene', path: file });
      }
      events = buildFlow(project, cards);
    });
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const story = compileGodotStory(fixture.project, { blueprintDebug: true }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const plan = steps(cards);
    const shots = plan.flatMap(step => 'shot' in step ? [`visual-transition-${step.shot}.png`] : []);
    const reportName = 'visual-transition-report.json';
    await fs.writeFile(path.join(session.root, 'visual-transition-plan.json'), JSON.stringify({ events, steps: plan }), { flag: 'wx' });
    const script = path.join(root, 'tests', 'godot', 'visual_transition_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const env = { ...process.env, APPDATA: fixture.profile, LOCALAPPDATA: fixture.profile, USERPROFILE: fixture.profile, HOME: fixture.profile, TEMP: scratch, TMP: scratch, TMPDIR: scratch };
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (file === reportName || shots.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_VISUAL_TRANSITIONS_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.events, events);
    assert.equal(report.samples.length, plan.length);
    for (const shot of shots) {
      const { width, height } = pngMetadata(await fs.readFile(path.join(session.root, shot)));
      assert.ok(width > 0 && height > 0, `${shot} 没有窗口画面`);
    }
    console.log(`Godot 道具过渡 ${plan.length} 个采样点通过：进出场、连续替换、点击归属、显隐事件、暂停回退与读档、组合子层。`);
  } finally { await session.dispose(); }
}
