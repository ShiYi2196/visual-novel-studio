import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assetFiles, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { installDefaultBackgroundSource } from '../src/core/audio-source-defaults';
import { projectReferences } from '../src/core/project-references';
import { validateProject } from '../src/core/validate';
import { configureSampleBackgroundMusic } from './lib/sample-audio-source';

const evidence = path.resolve('artifacts/audio-sources-2026-12-07');
const file = path.resolve('resources/templates/aihong/project.vns.json');
const prior = await fs.readFile(file, 'utf8');
const raw = JSON.parse(prior) as Project;
type RetiredMedia = Omit<UiComponent, 'pageAudio' | 'pageSound'> & {
  pageAudio?: { version: number; assetId?: string; loop: boolean; volume: number; fadeIn: number; fadeOut: number; onClose: string };
  pageSound?: { version: number; hoverSoundId?: string | null; clickSoundId?: string | null };
};
const components = raw.ui.components as RetiredMedia[];
const sources = components.filter(component => component.pageAudio || component.pageSound);
assert.ok(sources.length, '样本已经更新，拒绝重复改写。');
const retired = new Set<string>();
for (const component of sources) {
  const audio = component.pageAudio, sound = component.pageSound;
  assert.equal(component.page, 'main');
  if (audio) {
    assert.equal(audio.onClose, 'keep'); assert.equal(audio.loop, true); assert.equal(audio.volume, 1); assert.ok(audio.assetId);
    delete component.pageAudio;
    configureSampleBackgroundMusic(raw, 'ui:main', audio.assetId, audio.fadeIn);
  }
  if (sound) {
    for (const peer of components) if (peer.page === component.page && peer.kind === 'button') {
      if (peer.hoverSoundId === undefined && sound.hoverSoundId !== undefined) peer.hoverSoundId = sound.hoverSoundId;
      if (peer.clickSoundId === undefined && sound.clickSoundId !== undefined) peer.clickSoundId = sound.clickSoundId;
    }
    delete component.pageSound;
  }
  retired.add(component.id);
  if (component.objectId && components.every(peer => peer.id === component.id || peer.objectId !== component.objectId && peer.parentId !== component.objectId)) retired.add(component.objectId);
}
raw.ui.components = raw.ui.components.filter(component => !retired.has(component.id));
if (raw.contentBrowser?.assignments) for (const key of Object.keys(raw.contentBrowser.assignments)) {
  if ([...retired].some(id => key.endsWith(':' + id))) delete raw.contentBrowser.assignments[key];
}
raw.gameRuntime ??= { version: 1, id: 'game_runtime', name: '游戏运行时常驻对象', objects: [] };
let identity = 0;
installDefaultBackgroundSource(raw, prefix => 'sample_audio_' + prefix + '_' + ++identity);
const project = projectSchema.parse(raw);
assert.deepEqual(project.nodes, JSON.parse(prior).nodes);
assert.deepEqual(project.scriptText, JSON.parse(prior).scriptText);
assert.deepEqual(project.assets.flatMap(assetFiles), (JSON.parse(prior) as Project).assets.flatMap(assetFiles));
assert.deepEqual(projectReferences(project).filter(reference => reference.role === 'use' && retired.has(reference.id)), []);
assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
await fs.mkdir(path.join(evidence, 'samples'), { recursive: true });
await fs.writeFile(path.join(evidence, 'samples', 'aihong-before.json'), prior, { flag: 'wx' });
const serialized = JSON.stringify(project, null, 2) + '\n';
const temporary = file + '.audio-update.tmp';
await fs.writeFile(temporary, serialized, { flag: 'wx' });
assert.equal(await fs.readFile(file, 'utf8'), prior, '样本在处理期间已改变。');
await fs.rename(temporary, file);
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
await fs.writeFile(path.join(evidence, 'samples', 'report.json'), JSON.stringify({ file, retired: [...retired], before: digest(prior), after: digest(serialized), schemaVersion: project.schemaVersion, status: 'passed' }, null, 2), { flag: 'wx' });
console.log('仓库哀鸿样本已更新，剧情和素材引用保持原样。');
