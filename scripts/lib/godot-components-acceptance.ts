import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { IrStmt } from '../../src/core/blueprints/ir';
import { addGameRuntimeObject } from '../../src/core/game-runtime';
import { createGameRuntimeBlueprint } from '../../src/core/game-runtime-blueprint-authoring';
import { validateProject } from '../../src/core/validate';
import { projectSchema, type Project, type UiComponent } from '../../src/core/model';
import { createParameterHud, createParameterProgress, updateParameterProgress } from '../../src/core/parameter-hud';
import { parameterHudVisibility, setParameterHudVisibility } from '../../src/core/parameter-hud-visibility';
import { createStoryObjectLink } from '../../src/core/story-object-link';
import { insertUiObject } from '../../src/core/ui-objects';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { addGodotComponentLists, godotComponentsFixture } from './godot-components-fixture';
import { godotComponentScriptsFixture } from './godot-components-script-fixture';
import { storyObjectsFixture } from './story-objects-fixture';

type CheckPaths = { root: string; resources: string; scratch: string; output: string };

export async function checkGodotComponents({ root, resources, scratch, output }: CheckPaths) {
  const fixture = await saveAuthorUiFixture(path.join(scratch, 'components'), '常驻蓝图', async () => {
    const project = godotComponentsFixture();
    const clock = addGameRuntimeObject(project, '计时');
    createGameRuntimeBlueprint(project, clock.id, 'timer');
    addGodotComponentLists(project);
    project.playerDefaults = { textSpeed: 0 };
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    const { sceneId, next } = passage;
    const last = passage.lines.pop()!;
    passage.next = 'clock_choice';
    project.nodes.push({ id: 'clock_choice', name: '钟塔报时', kind: 'choice', x: 900, y: 160, sceneId, prompt: '你听见了几次钟声？', choices: [
      { id: 'wait', text: '留在桥上', target: 'bridge' },
      { id: 'both', text: '听见了第四声', target: 'bridge', condition: { kind: 'compare', variableId: 'value_a', operator: 'gte', value: 14 } },
    ] }, { id: 'bridge', name: '桥上', kind: 'passage', sceneId, x: 1250, y: 160, lines: [last], next });
    return project;
  });
  const report = await runComponentCheck({ root, resources, scratch, output }, fixture, 'components');
  assert.deepEqual(report.samples.map((sample: { name: string }) => sample.name), ['first', 'choice', 'restored']);
  console.log(`Godot 组件蓝图通过 ${report.checks} 项检查，覆盖常驻与在场列表、引用消息、同图多实例、计时、启停、存读回退、退出清理和失败保护。`);
  const scripts = await saveAuthorUiFixture(path.join(scratch, 'component-scripts'), '受限脚本组件', godotComponentScriptsFixture);
  const scripted = await runComponentCheck({ root, resources, scratch, output }, scripts, 'scripts');
  assert.deepEqual(scripted.samples.map((sample: { name: string }) => sample.name), ['first', 'choice', 'restored']);
  assert.deepEqual(scripted.samples.map((sample: { home: number; scene: number }) => [sample.home, sample.scene]), [[6, 14], [8, 17], [7, 15]]);
  console.log(`Godot 第二版脚本组件通过 ${scripted.checks} 项检查，覆盖事件入口、同步函数、双向消息、启停、存读回退、离场重入和事务回滚。`);
}

function addBanquetLinks(project: Project) {
  const sender = { kind: 'actor', characterId: 'ai_voice_wangsheng' } as const;
  const receiver = { kind: 'scene', sceneId: project.scenes[0].id } as const;
  project.variables.push(
    { id: 'link_visits', name: '王生入席次数', type: 'number', initial: 0, persistent: false },
    { id: 'link_lit', name: '夜宴灯火', type: 'boolean', initial: false, persistent: false },
  );
  for (const request of [
    { event: 'show', operation: 'increment', variableId: 'link_visits' },
    { event: 'timer', operation: 'enable', variableId: 'link_lit', intervalSeconds: 1 },
    { event: 'hide', operation: 'disable', variableId: 'link_lit' },
  ] as const) {
    const link = createStoryObjectLink(project, { sender, receiver, ...request, name: `banquet_${request.event}` });
    assert.equal(link.variableId, request.variableId);
    link.sender.behavior.id = `link_send_${request.event}`;
    link.receiver.behavior.id = `link_receive_${request.event}`;
  }
}

function addBanquetHud(project: Project) {
  const visits = createParameterHud(project, 'link_visits');
  const lit = createParameterHud(project, 'link_lit');
  const originalRange = { min: -2, max: 4 };
  const progress = createParameterProgress(project, 'link_visits', originalRange);
  updateParameterProgress(project, 'link_visits', progress.memberId, originalRange, { min: 0, max: 2 });
  project.variables.push({ id: 'link_notice', name: '提示', type: 'string', initial: '灯已亮', persistent: false });
  const notice = createParameterHud(project, 'link_notice');
  const { target } = parameterHudVisibility(project, 'link_notice', 'text');
  assert.ok(target);
  setParameterHudVisibility(project, target, { variableId: 'link_lit', value: true });
  const page = project.ui.customPages.find(item => item.id === visits.pageId);
  assert.ok(page && page.id === lit.pageId && page.id === progress.pageId);
  for (const [index, placement] of [visits, lit, progress, notice].entries()) {
    const root = page.components.find(item => item.id === placement.rootId);
    const member: UiComponent | undefined = page.components.find(item => item.id === placement.memberId);
    assert.ok(root && member && member.objectId === root.id);
    if (placement === progress) {
      assert.equal(member.kind, 'progress');
      root.width = .22;
      root.height = .024;
      member.style = { ...member.style, background: '#192633', selectedBackground: '#f7ce76' };
    }
    root.x = .975 - root.width;
    root.y = .14 + index * .075;
    if (placement === notice) { root.x = .39; root.y = .12; }
  }
  insertUiObject(project, page.id, 'image', {
    name: '初次点灯', assetId: 'ai_story_banquet', x: .67, y: .14, width: .075, height: .135,
    style: { imageFit: 'cover', radius: 12, borderWidth: 3, borderColor: '#ffe9ac' },
    propertyControls: { visible: { mode: 'follow', parameterId: 'link_lit' } },
    visibleWhen: { kind: 'compare', variableId: 'link_visits', operator: 'eq', value: 1 },
  });
}

function checkBanquetMessages(book: ReturnType<typeof compileGodotStory>['book']) {
  const host = book.componentHost;
  assert.ok(host);
  type Instance = typeof host.instances[number];
  for (const event of ['show', 'timer', 'hide']) {
    const sender: Instance | undefined = host.instances.find(owner => owner.id === `link_send_${event}`);
    const receiver: Instance | undefined = host.instances.find(owner => owner.id === `link_receive_${event}`);
    assert.ok(sender && receiver);
    assert.deepEqual(sender.events.map(binding => binding.event), [event]);
    assert.deepEqual(Object.keys(sender.fields), []);
    const increments = event === 'show';
    assert.deepEqual(Object.values(receiver.fields), [{ id: increments ? 'link_visits' : 'link_lit',
      type: increments ? 'number' : 'boolean', access: 'readWrite' }]);
    const name: string | undefined = receiver.events.find(binding => binding.event === 'message')?.message;
    assert.ok(name);
    assert.deepEqual(sender.emits, { [name]: 'void' });
    const sends: IrStmt[] = host.programs[sender.graphId].blocks.flatMap(block => block.statements)
      .filter(statement => statement.kind === 'effect' && statement.effectId === 'sendComponentMessage');
    assert.equal(sends.length, 1);
    const send: IrStmt = sends[0];
    assert.ok(send.kind === 'effect' && send.args.length === 1 && send.args[0].kind === 'const', `${event} 联动只应发送消息名`);
    assert.equal(send.args[0].value, name);
    assert.equal(send.valueType, undefined);
  }
}

export async function checkGodotStoryObjects(paths: CheckPaths) {
  const template = path.join(paths.resources, 'templates', 'aihong');
  const original = await fs.readFile(path.join(template, 'project.vns.json'));
  const fixture = await saveAuthorUiFixture(path.join(paths.scratch, 'story-objects'), '哀鸿 · 在场组件', async context => {
    const project = storyObjectsFixture(projectSchema.parse(JSON.parse(original.toString('utf8'))));
    addBanquetLinks(project);
    addBanquetHud(project);
    for (const asset of project.assets) {
      const target = path.resolve(context.fixtureDirectory, asset.path);
      assert.ok(target.startsWith(path.resolve(context.fixtureDirectory, 'assets') + path.sep));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(path.join(template, asset.path), target);
    }
    return project;
  });
  const report = await runComponentCheck(paths, fixture, 'objects');
  assert.deepEqual(report.samples.map((sample: { name: string }) => sample.name), ['first', 'reflection', 'restored', 'courtyard', 'zero']);
  assert.deepEqual(report.samples.map((sample: { hud: Record<string, string | boolean | number> }) => sample.hud), [
    { link_visits: '王生入席次数　1', link_lit: '夜宴灯火　关闭', image: false, progress: .5 },
    { link_visits: '王生入席次数　1', link_lit: '夜宴灯火　关闭', image: false, progress: .5 },
    { link_visits: '王生入席次数　1', link_lit: '夜宴灯火　开启', image: true, progress: .5, link_notice: '提示　灯已亮' },
    { link_visits: '王生入席次数　2', link_lit: '夜宴灯火　关闭', image: false, progress: 1 },
    { link_visits: '王生入席次数　0', link_lit: '夜宴灯火　关闭', image: false, progress: 0 },
  ]);
  assert.deepEqual(await fs.readFile(path.join(template, 'project.vns.json')), original);
  console.log(`Godot 在场组件通过 ${report.checks} 项检查，覆盖王生双实例、道具更新和到期、换场、零代码联动、空消息、常驻画布、暂停和存读回退。`);
}

async function runComponentCheck({ root, resources, scratch, output }: CheckPaths, fixture: Awaited<ReturnType<typeof saveAuthorUiFixture>>, mode: 'components' | 'objects' | 'scripts') {
  const executable = await godotExecutable(resources, true);
  const original = await fs.readFile(fixture.projectFile);
  assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
  const story = compileGodotStory(fixture.project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  if (mode === 'objects') {
    checkBanquetMessages(story.book);
    assert.deepEqual(story.warnings, []);
    assert.equal(story.book.hud?.layers.length, 5);
  }
  const session = await createGodotSession();
  try {
    const relative = path.relative(await fs.realpath(scratch), session.root);
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'));
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const script = path.join(root, 'tests', 'godot', `story_${mode}_acceptance.gd`);
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, windowsHide: true, timeout: 32000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const name of await fs.readdir(session.root)) if (name.startsWith(mode + '-') && /^(?:objects|components|scripts)-(?:report\.json|(?:first|choice|restored|reflection|courtyard|zero)\.png)$/.test(name)) {
          await fs.copyFile(path.join(session.root, name), path.join(output, name));
        }
      });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(stdout, new RegExp(`VNS_${mode.toUpperCase()}_ACCEPTED`));
    const report = JSON.parse(await fs.readFile(path.join(output, `${mode}-report.json`), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.ok(report.checks >= 40);
    assert.deepEqual(await fs.readFile(fixture.projectFile), original);
    return report;
  } finally { await session.dispose(); }
}
