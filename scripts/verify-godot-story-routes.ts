import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { effectiveCharacter, projectSchema, type Project } from '../src/core/model';
import { createGodotSession, godotExecutable, type GodotSession } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { allPicks, endingNames, expectedRoute, getNode, requireFullGraph, variableWitnesses, type ExpectedRoute } from './lib/aihong-complete-routes';
import { checkMotionParity } from './lib/godot-motion-parity';

const resources = path.resolve('resources');
const template = path.join(resources, 'templates/aihong');
const chapters = [['ai_title_one', 'opening'], ['ai_title_two', 'ai_home']] as const;

type Stop = { nodeId: string; lineId: string; tick: number; visualTick: number; caption?: string };
type Variables = Record<string, number | boolean>;
type StoryEvent = { nodeId: string; variables: Variables } & (
  | { kind: 'line'; id: string; text: string; speaker: string }
  | { kind: 'choice'; prompt: string; labels: string[]; ids: string[]; selected: string }
);
type Run = { code: string; stops: Stop[]; events: StoryEvent[]; variables: Variables };

function expectedVariables(route: ExpectedRoute, nodeId: string): Variables {
  const witness = variableWitnesses(route, nodeId);
  return { ...witness.project, ...witness.player };
}

function checkRoute(project: Project, route: ExpectedRoute, run: Run) {
  const label = `${route.code} → ${endingNames[route.ending]}`;
  const stops: { nodeId: string; lineId: string }[] = [];
  const events: StoryEvent[] = [];
  for (const nodeId of route.nodes) {
    const node = getNode(project, nodeId);
    if (node.kind === 'passage') {
      stops.push({ nodeId, lineId: node.lines[0].id });
      for (const line of node.lines) {
        if (line.silent) continue;
        const speaker = line.speakerId ? effectiveCharacter(project, line.speakerId) : undefined;
        assert.ok(!line.speakerId || speaker, `${label} 台词 ${line.id} 的角色不存在`);
        events.push({ kind: 'line', nodeId, id: line.id, text: line.text, speaker: speaker?.name ?? '', variables: expectedVariables(route, nodeId) });
      }
    } else if (node.kind === 'choice') {
      const edge = route.edges.find(item => item.from === nodeId);
      assert.ok(edge, `${label} 缺少选择端口 ${nodeId}`);
      stops.push({ nodeId, lineId: '' });
      events.push({ kind: 'choice', nodeId, prompt: node.prompt, labels: node.choices.map(choice => choice.text),
        ids: node.choices.map(choice => choice.id), selected: edge.port, variables: expectedVariables(route, nodeId) });
    }
  }
  assert.deepEqual(run.stops.map(({ nodeId, lineId }) => ({ nodeId, lineId })), stops, `${label} 段落、选择或静默演出顺序错误`);
  assert.equal(run.events.length, events.length, `${label} 台词或选择数量错误`);
  for (const [index, event] of events.entries()) {
    assert.deepEqual(run.events[index], event, `${label} 第 ${index + 1} 次交互 ${event.nodeId} 的内容、选择或变量错误`);
  }
  const ending = getNode(project, `ai_ending_${route.ending}`);
  assert.ok(ending.kind === 'passage');
  const action = ending.lines[0].actions[0];
  assert.ok(action.kind === 'blueprint' && typeof action.inputs?.caption === 'string');
  const last = run.stops.at(-1);
  assert.equal(last?.nodeId, ending.id, `${label} 结局演出错误`);
  assert.equal(last?.caption, action.inputs.caption, `${label} 结局文案错误`);
  assert.deepEqual(run.variables, expectedVariables(route, route.nodes.at(-1)!), `${label} 结束时的变量错误`);
  const waits = chapters.map(([chapter, next]) => {
    const index = run.stops.findIndex(stop => stop.nodeId === chapter);
    const start = run.stops[index], after = run.stops[index + 1];
    assert.ok(start && after?.nodeId === next, `${label} 缺少 ${chapter} 或其后继 ${next}`);
    assert.ok(start.visualTick >= start.tick, `${label} ${chapter} 未收到章节视觉演出`);
    const ticks = after.tick - start.visualTick;
    assert.ok(ticks >= 419 && ticks <= 421, `${label} ${chapter} 的 7 秒演出实际等待 ${ticks} 帧`);
    return ticks;
  });
  console.log(`${label} 通过，${events.length - route.choices.length} 句台词，${route.choices.length} 次选择，两章等待 ${waits.join(' / ')} 帧`);
}

async function runGodot(executable: string, session: GodotSession, codes: string[]): Promise<Run[]> {
  assert.equal(await fs.realpath(session.player), path.join(session.root, 'player'));
  const script = 'story_routes.gd';
  await fs.copyFile(path.resolve('tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
  const profile = path.join(session.root, 'profile');
  await fs.mkdir(profile);
  const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
    XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, TEMP: profile, TMP: profile, TMPDIR: profile };
  await checkMotionParity(executable, session, env);
  const { stdout, stderr } = await promisify(execFile)(executable, [
    '--headless', '--path', session.player, '--log-file', path.join(session.root, 'godot.log'), '--script', `res://${script}`, '--', session.book, ...codes,
  ], { cwd: session.root, env, timeout: 30000, windowsHide: true, maxBuffer: 4000000, encoding: 'utf8' });
  assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
  const prefix = 'VNS_STORY_ROUTE ';
  const runs: Run[] = stdout.split(/\r?\n/).filter(line => line.startsWith(prefix)).map(line => JSON.parse(line.slice(prefix.length)));
  assert.deepEqual(runs.map(run => run.code), codes, 'Godot 返回的验收路线缺失、重复或顺序错误');
  return runs;
}

const executable = await godotExecutable(resources, true);
const parent = await fs.realpath(os.tmpdir());
for (const directory of [path.resolve('.'), path.dirname(executable), process.env.APPDATA]) {
  if (!directory) continue;
  const relative = path.relative(await fs.realpath(directory), parent);
  assert.ok(path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep), `临时目录位于受保护目录内 ${directory}`);
}
const session = await createGodotSession();
try {
  assert.equal(path.dirname(session.root), parent);
  assert.match(path.basename(session.root), /^vns-godot-[\da-zA-Z]{6}$/);
  assert.equal(await fs.realpath(session.root), session.root);
  assert.equal((await fs.lstat(session.root)).isSymbolicLink(), false);
  const source = await fs.readFile(path.join(template, 'project.vns.json'), 'utf8');
  const project = projectSchema.parse(JSON.parse(source));
  assert.equal(project.id, 'project_aihong_ui_template');
  const routes = allPicks().map(picks => expectedRoute(project, picks));
  const codes = routes.map(route => route.code);
  assert.equal(codes.length, 14);
  assert.equal(new Set(codes).size, 14);
  const coverage = requireFullGraph(project, routes);
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.equal(story.book.entryId, project.entryId);
  assert.deepEqual(Object.keys(story.book.nodes).sort(), coverage.nodeIds);
  assert.deepEqual(await session.prepare(resources, project, template, story, new AbortController().signal), []);
  const runs = await runGodot(executable, session, codes);
  for (const [index, route] of routes.entries()) checkRoute(project, route, runs[index]);
  console.log(`Godot 哀鸿 ${runs.length} 条路线全部通过，预期分支表覆盖 ${coverage.nodeCount} 个节点、${coverage.edgeCount} 条连线`);
} finally {
  await session.dispose();
  await assert.rejects(fs.lstat(session.root), { code: 'ENOENT' });
}
