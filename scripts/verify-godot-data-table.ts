import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { addRewards } from './lib/data-table-reference-fixture';
import { createItemTableResource } from '../src/core/content-browser';
import { createTableRow } from '../src/core/data-table';
import { createTableShop } from '../src/core/data-table-shop';
import { planResourceShare, mergeResourceShare } from '../src/core/resource-share';
import { createProject, newNode, type Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { checkReleaseMedia } from '../src/desktop/godot-release-media';
import { packageResources, releaseManifest } from '../src/desktop/godot-release-pack';
import { createGodotSession, godotExecutable, godotVersion, type GodotSession } from '../src/desktop/godot-session';
import { loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-data-table-'));
const scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'profile');
const directory = path.join(scratch, 'project');
const isolated = {
  TEMP: scratch, TMP: scratch, TMPDIR: scratch, APPDATA: profile, LOCALAPPDATA: profile, HOME: profile,
  USERPROFILE: profile, XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile,
  ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
};
const previous = Object.keys(isolated).map(key => [key, process.env[key]] as const);

const probe = 'data_table_acceptance';
const probeFiles = [probe + '.gd', probe + '.tscn'];

async function releaseProbe(session: GodotSession, pack: Awaited<ReturnType<typeof releaseManifest>>) {
  const file = 'windows_release_x86_64.exe';
  const binary = path.dirname(executable);
  const template = await fs.realpath(path.join(binary, file)).catch(() =>
    fs.realpath(path.join(binary, 'editor_data', 'export_templates', godotVersion + '.stable', file)));
  const target = path.join(session.root, 'shop.exe');
  const files = JSON.parse(await fs.readFile(pack.manifest, 'utf8'));
  for (const name of probeFiles) files['res://' + name] = path.join(root, 'tests/godot', name);
  const config = files['res://project.godot'];
  const settings = await fs.readFile(config, 'utf8');
  assert.ok(settings.includes('run/main_scene="res://main.tscn"'));
  await fs.writeFile(config, settings.replace('run/main_scene="res://main.tscn"', 'run/main_scene="res://' + probe + '.tscn"'));
  await fs.writeFile(pack.manifest, JSON.stringify(files));
  await packageResources(session, { executable, pack: path.join(resources, 'godot/tools/pack.gd') },
    { ...pack, count: Object.keys(files).length }, path.join(session.root, 'shop.pck'));
  await fs.copyFile(template, target, constants.COPYFILE_EXCL);
  return target;
}

function copyShop(source: Project, presetId: string) {
  const plan = planResourceShare(source, ['gamePreset:' + presetId]);
  assert.ok(plan.data, plan.problems.join());
  const { project } = mergeResourceShare(createProject('商店副本'), plan.data);
  const start = project.nodes.find(node => node.kind === 'start')!;
  const call = newNode('minigame', start.sceneId);
  assert.ok(call.kind === 'minigame');
  project.nodes.push({ ...call, template: 'preset', presetId: project.gamePresets![0].id,
    success: start.next, failure: start.next, cancel: start.next });
  start.next = call.id;
  assert.notEqual(project.dataTables![0].id, source.dataTables![0].id);
  assert.deepEqual(project.dataTables![0].rows, source.dataTables![0].rows);
  assert.notEqual(project.dataTables![1].id, source.dataTables![1].id);
  assert.equal(project.dataTables![0].structure.columns.at(-1)?.targetTableId, project.dataTables![1].id);
  return project;
}

async function verify() {
  const authored = createProject('旅行商店');
  const tableId = createItemTableResource(authored);
  const shop = createTableShop(authored, tableId, true);
  addRewards(authored, shop);
  const items = authored.dataTables![0];
  items.structure.columns.find(column => column.id === 'category')!.enumeration!.options.push({ id: 'gear', name: '装备' });
  // 先生成商店，再调换表行顺序。原始三件商品现在位于列表末页，铜钥匙是筛选后的第四项。
  const extra = Array.from({ length: 27 }, (_, index) => {
    const row = createTableRow(items);
    row.cells.title = '旅行物品 ' + (index + 1);
    if ([1, 6, 18].includes(index)) row.cells.category = 'key';
    return row;
  });
  items.rows.unshift({ ...createTableRow(items), enabled: false, cells: { title: '已下架', category: 'key' } }, ...extra);
  const file = path.join(directory, PROJECT_FILENAME);
  await fs.mkdir(directory, { recursive: true });
  await saveProject(file, authored);
  const source = (await loadProject(file, authored.id, null)).project;
  assert.deepEqual(source.dataTables, authored.dataTables);
  const copy = copyShop(source, shop.presetId);
  const copyFile = path.join(scratch, 'copy', PROJECT_FILENAME);
  await fs.mkdir(path.dirname(copyFile));
  await saveProject(copyFile, copy);
  for (const release of [false, true]) {
    const project = release ? (await loadProject(copyFile, copy.id, null)).project : source;
    const folder = release ? path.dirname(copyFile) : directory;
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    const [table, rewards] = project.dataTables!;
    const allRows = table.rows.filter(row => row.enabled);
    assert.equal(allRows.length, 30);
    const order = allRows.slice(-3).map(row => row.id);
    const components = project.ui.customPages[0].components;
    const controls = Object.fromEntries(components.filter(item => item.tableControl).map(item => [item.tableControl!.role, item.id]));
    assert.equal(Object.keys(controls).length, 6);
    const plan = { tableId: table.id, order, balance: project.variables.find(variable => variable.type === 'number')!.id,
      controls, allRows: allRows.map(row => row.id), keys: allRows.filter(row => row.cells.category === 'key').map(row => row.id),
      rewardTable: rewards.id, rewardRow: rewards.rows[1].id, hint: project.variables.find(variable => variable.type === 'string')!.id,
      progress: project.variables.find(variable => variable.type === 'boolean')!.id,
      buttonId: components.find(component => component.kind === 'button' && component.text === '购买')!.id };
    const session = release ? await createGodotSession(undefined, project.id) : await createGodotSession(profile);
    const tag = release ? 'windows' : 'preview';
    try {
      assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
      const story = compileGodotStory(project, release ? { flowStart: 'launch', blueprintDebug: false } : {}, release ? 'release' : randomUUID());
      assert.deepEqual([...story.diagnostics, ...story.warnings], []);
      if (release) assert.deepEqual((await checkReleaseMedia(project, folder, story))?.diagnostics ?? [], []);
      assert.deepEqual(await session.prepare(resources, project, folder, story, new AbortController().signal), []);
      if (!release) for (const name of probeFiles) await fs.copyFile(path.join(root, 'tests/godot', name), path.join(session.player, name), constants.COPYFILE_EXCL);
      const binary = release ? await releaseProbe(session, await releaseManifest(session, project)) : executable;
      for (const mode of ['save', 'load']) {
        await fs.writeFile(path.join(session.root, 'plan.json'), JSON.stringify({ ...plan, mode }));
        const log = path.join(output, tag + '-' + mode + '.log');
        const args = ['--fixed-fps', '30', '--log-file', log, ...(release ? [] : ['--path', session.player, 'res://' + probe + '.tscn']), '--', session.book];
        const { stdout, stderr } = await promisify(execFile)(binary, args, { cwd: session.root, timeout: 25000, maxBuffer: 4000000 });
        assert.doesNotMatch([stdout, stderr, await fs.readFile(log, 'utf8')].join('\n'), /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"|Program crashed/i);
        const report = JSON.parse(await fs.readFile(path.join(session.root, mode + '.json'), 'utf8'));
        await fs.writeFile(path.join(output, tag + '-' + mode + '.json'), JSON.stringify({ ...plan, ...report }, null, 2));
        const state = mode === 'save' ? report.bought : report.restored;
        assert.deepEqual(order.map(id => state.rows[id].title), ['面包', '铜钥匙', '药水']);
        assert.deepEqual(order.map(id => Number(state.rows[id].price)), [10, 30, 15]);
        assert.deepEqual(order.map(id => Number(state.rows[id].quantity)), [0, 1, 0]);
        assert.equal(state.rows[order[1]].category, '关键道具');
        assert.equal(state.hint, '星辉卡');
        assert.deepEqual(order.map(id => state.rows[id].earned), ['', '星辉卡', '']);
        assert.deepEqual(state.changes, { [table.id]: { [order[1]]: {
          quantity: { initial: 0, value: 1, type: 'number' },
          earned: { initial: '', value: plan.rewardRow, type: 'tableRow', targetTableId: rewards.id },
        } } });
      }
    } finally {
      for (const name of await fs.readdir(session.root)) {
        if (name.endsWith('.png')) await fs.copyFile(path.join(session.root, name), path.join(output, tag + '-' + name));
      }
      await session.dispose();
    }
  }
}

try {
  await fs.mkdir(profile, { recursive: true });
  Object.assign(process.env, isolated);
  console.log('物品表验收：' + output);
  await verify();
  console.log('Godot 试玩、Windows 发行模板与隔离 PCK 通过 30 件商品滚动、筛选、空列表、跨表奖励、购买、背包、任务和跨进程读档验收。');
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, maxRetries: 6, retryDelay: 100 });
}
