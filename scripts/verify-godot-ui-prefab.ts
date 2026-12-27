import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { connectPageToStory, createCustomUiPage } from '../src/core/game-flow';
import { ensureUiClickEvent, uiEventAuthoringGraph, uiPageComponents } from '../src/core/ui-logic';
import { insertUiAuthoringObject } from '../src/core/ui-object-recipes';
import { uiObjectMembers } from '../src/core/ui-objects';
import { createUiPrefab } from '../src/core/ui-prefab';
import { placeUiPrefab } from '../src/core/ui-prefab-placement';
import { validateProject } from '../src/core/validate';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { pngMetadata } from '../src/desktop/png-metadata';
import { compileGodotStory } from '../src/runtime/godot-story';
import { calculate } from '../tests/fixtures/godot-ui-events';
import { authorPlaybackProject } from './lib/author-playback-project';
import { saveAuthorUiFixture, type AuthorUiFixture } from './lib/author-ui-desktop-fixture';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-ui-prefab-'));
const scratch = path.join(output, 'scratch');
const shots = ['ui-prefab-start.png', 'ui-prefab-clicked.png'];

async function prepare({ project }: AuthorUiFixture) {
  const sourceScore = 'source_score', existingScore = 'existing_score';
  project.variables.push(
    { id: sourceScore, name: '原件的分数', type: 'number', initial: 0, persistent: false },
    { id: existingScore, name: '甲的分数', type: 'number', initial: 0, persistent: false },
  );
  const pageId = createCustomUiPage(project, '点击按钮计分').id;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  connectPageToStory(project, pageId, passage.id, passage.lines[0].id, true, true);
  const card = insertUiAuthoringObject(project, pageId, undefined, {
    name: '计分卡', x: .1, y: .4, width: .2, height: .24,
  });
  const face = insertUiAuthoringObject(project, pageId, 'button', {
    parentId: card.id, text: '原件', action: undefined, x: 0, y: 0, width: 1, height: .5,
    style: { fontSize: 32, textColor: '#ffffff', background: '#20665f', hoverBackground: '#277a71', radius: 9 },
  });
  const members = uiObjectMembers(uiPageComponents(project, pageId), face.id);
  const title = members.find(member => member.kind === 'text')!;
  const button = members.find(member => member.kind === 'button')!;
  insertUiAuthoringObject(project, pageId, 'text', {
    parentId: card.id, name: '分数', text: '', x: 0, y: .5, width: 1, height: .5,
    style: { align: 'center', fontSize: 28, textColor: '#ffda87' },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string',
      base: { kind: 'template', parts: [{ kind: 'variable', variableId: sourceScore }, ' 分'] } } } },
  });
  const graph = uiEventAuthoringGraph(project, pageId, '计分');
  const click = ensureUiClickEvent(project, graph, button.id, pageId);
  calculate(graph, click, sourceScore, 'add', 1);
  synchronizeBlueprintSignatures(project);

  const prefab = createUiPrefab(project, pageId, [card.id], '计分卡', [{ componentId: title.id, path: 'text', name: '标题' }]);
  assert.equal(prefab.exposed[0]?.name, '标题');
  const fieldId = prefab.exposed[0].id;
  const buttonPart = prefab.components.find(component => component.kind === 'button')!.id;
  const first = placeUiPrefab(project, prefab.id, pageId, {
    bindings: { [sourceScore]: existingScore }, fields: { [fieldId]: '甲' },
  });
  const second = placeUiPrefab(project, prefab.id, pageId, {
    bindings: {}, create: { [sourceScore]: '乙的分数' }, fields: { [fieldId]: '乙' },
  });
  assert.equal(project.ui.prefabInstances?.length, 2);
  const created = project.variables.find(variable => variable.name === '乙的分数');
  assert.ok(created && created.type === 'number' && ![sourceScore, existingScore].includes(created.id), '乙应新建独立数值参数');
  const components = uiPageComponents(project, pageId);
  function position(rootId: string, left: number, variableId: string) {
    const instance = project.ui.prefabInstances?.find(item => item.rootId === rootId);
    const owner = components.find(component => component.id === rootId);
    assert.ok(instance && owner && instance.prefabId === prefab.id, '找不到本页计分卡实例');
    assert.equal(instance.bindings[sourceScore], variableId);
    owner.x = left;
    owner.y = .4;
    return { buttonId: instance.ids[buttonPart], variableId };
  }
  const cards = {
    原件: { buttonId: button.id, variableId: sourceScore },
    甲: position(first, .4, existingScore),
    乙: position(second, .7, created.id),
  };
  await fs.writeFile(path.join(scratch, 'ui-prefab.json'), JSON.stringify(cards), { flag: 'wx' });
}

async function run() {
  const fixture = await saveAuthorUiFixture(scratch, '预制体计分卡', prepare);
  const project = authorPlaybackProject(fixture.project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual([...story.diagnostics, ...story.warnings], []);
  const { profile, fixtureDirectory } = fixture;
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    const issues = await session.prepare(resources, project, fixtureDirectory, story, new AbortController().signal);
    assert.deepEqual(issues, []);
    const script = 'ui_prefab_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile };
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, env, timeout: 30000, maxBuffer: 4000000, windowsHide: false,
    }).finally(async () => {
      for (const name of await fs.readdir(session.root)) {
        if (shots.includes(name)) await fs.copyFile(path.join(session.root, name), path.join(output, name), constants.COPYFILE_EXCL);
      }
    });
    assert.doesNotMatch(stdout + '\n' + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.match(stdout, /VNS_UI_PREFAB_ACCEPTED/);
    for (const name of shots) {
      const { width, height } = pngMetadata(await fs.readFile(path.join(output, name)));
      assert.deepEqual([width, height], [1280, 720], name);
    }
  } finally {
    await session.dispose();
  }
}

console.log(output);
const previous = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
await fs.mkdir(scratch);
try {
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  await run();
  console.log('Godot 界面预制体验收通过，原件、甲、乙分别计分。');
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
