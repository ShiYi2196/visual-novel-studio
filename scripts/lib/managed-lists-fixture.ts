import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { buildManagedUiList } from '../../src/core/ui-managed-list-build';
import type { ManagedList, ManagedListItemInput, ManagedListKind } from '../../src/core/ui-managed-list-schema';

export const fixtureList = (project: Project, hostId: string): ManagedList => project.ui.components.find(component => component.id === hostId)!.scriptBehaviors![0].builtin!.list!;
export function managedListFixture(name = '独立列表验收'): Project {
  const project = createProject(name); project.id = 'qa_managed_lists'; project.schemaVersion = 32;
  project.ui.pages = { main: { layout: 'custom' } };
  project.characters = ['lin', 'yu', 'wen'].map((id, index) => ({ id, name: ['林','余','文'][index], color: '#eeeeee', expressions: [] }));
  project.assets = ['jade', 'amber', 'ink'].map(id => ({ id, kind: 'image', name: id, path: `assets/${id}.png` }));
  project.assets.push({ id: 'tone', name: '弦音', kind: 'audio', path: 'assets/tone.wav' }, { id:'bed',name:'背景',kind:'audio',path:'assets/bed.wav' });
  const add = (id: string, kind: ManagedListKind, x: number, y: number, items: ManagedListItemInput[], rows = 1) => {
    let sequence = 0;
    const host: UiComponent = { id, name: id, page: 'main', kind: 'panel', objectRoot: true, text: '', x, y, width: .46, height: .39 };
    project.ui.components.push(host, ...buildManagedUiList(project, host, kind, items, { makeId: prefix => `${id}_${prefix}_${++sequence}`, rows, columns: 1, lockedAssetId: kind === 'gallery' ? 'ink' : undefined }));
  };
  const gallery = [{ id: 'first', label: '翠玉', variants: ['jade','amber'] }, { id: 'second', label: '琥珀', variants: ['amber'] }];
  add('gallery_left', 'gallery', .02, .025, gallery); add('gallery_right', 'gallery', .52, .025, gallery);
  add('voice_host', 'voice', .02, .49, [{ id: 'first', characterId: 'lin', sampleAssetId: 'tone' }, { id: 'second', characterId: 'yu', sampleAssetId: 'tone' }], 2);
  add('music_host', 'music', .52, .49, [{ id: 'track', assetId: 'tone', unlocked: true }]);
  project.ui.components.push({ id: 'open_system_menu', kind: 'button', page: 'main', text: '设置', action: 'preferences', x: .83, y: .92, width: .15, height: .07 });
  return project;
}

export async function writeManagedListAssets(directory: string) {
  const assets = path.join(directory, 'assets'); await fs.mkdir(assets, { recursive: true });
  for (const [id, rgb] of [['jade', [37,177,146]], ['amber', [221,148,47]], ['ink', [81,70,92]]] as const) {
    const image = new PNG({ width: 192, height: 96 }); image.data.fill(Buffer.from([...rgb, 255]));
    await fs.writeFile(path.join(assets, `${id}.png`), PNG.sync.write(image));
  }
  const rate = 16000, samples = rate * 8, wave = Buffer.alloc(44 + samples * 2);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 2, 28); wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample++) wave.writeInt16LE(Math.round(2400 * Math.sin(sample * Math.PI * 2 * 392 / rate)), 44 + sample * 2);
  await fs.writeFile(path.join(assets, 'tone.wav'), wave);
  await fs.writeFile(path.join(assets, 'bed.wav'), wave);
}
