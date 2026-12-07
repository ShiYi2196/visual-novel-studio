import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createProject, projectSchema, type Project } from '../../src/core/model';
import { appendUiPageEventOperation, setUiPageEventValueSource, updateUiPageEventNode } from '../../src/core/ui-page-event-authoring';
import { pageAndBindingFormat } from '../../src/core/project-format';
import { initialAudioEdits, renderAudioCopy } from '../../src/core/asset-audio-edit';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';

export const pageEventListPage = 'qa_page_events';
export function pageEventListFixture(name: string) {
  const project = createProject(name);
  project.width = 1280; project.height = 720;
  project.assets.push({ id: 'qa_event_music', name: '页面事件音乐', kind: 'audio', path: 'assets/event-music.wav', category: 'bgm' });
  project.variables.push({ id: 'qa_event_allowed', name: '允许播放', type: 'boolean', initial: true, persistent: false }, { id: 'qa_event_count', name: '执行结果', type: 'number', initial: 0, persistent: false });
  project.ui.customPages.push({ id: pageEventListPage, name: '页面操作工作台', modal: false, background: '#243343', components: [] }, { id: 'qa_empty_events', name: '空事件页面', modal: false, components: [] });
  const owner = insertUiObject(project, pageEventListPage, undefined, { name: '说明', x: .08, y: .15, width: .8, height: .2 });
  addUiObjectComponent(project, pageEventListPage, owner.id, 'text', { text: '页面操作工作台', style: { textColor: '#e7edf6', fontSize: 32 } });
  const music = appendUiPageEventOperation(project, pageEventListPage, 'show', 'playMusic');
  updateUiPageEventNode(project, music, music.nodeId, node => { Object.assign(node.properties, { assetId: 'qa_event_music', fade: .2, loop: true }); });
  const branch = appendUiPageEventOperation(project, pageEventListPage, 'show', 'branch', { ...music, port: { nodeId: music.nodeId, pinId: 'exec_out' } });
  setUiPageEventValueSource(project, branch, branch.nodeId, 'condition', { kind: 'parameter', id: 'qa_event_allowed' });
  for (const [pinId, value] of [['true', 11], ['false', 22]] as const) {
    const setter = appendUiPageEventOperation(project, pageEventListPage, 'show', 'setVariable', { ...branch, port: { nodeId: branch.nodeId, pinId } });
    updateUiPageEventNode(project, setter, setter.nodeId, node => { node.properties = { variableId: 'qa_event_count', value }; });
  }
  const closed = appendUiPageEventOperation(project, pageEventListPage, 'closed', 'setVariable');
  updateUiPageEventNode(project, closed, closed.nodeId, node => { node.properties = { variableId: 'qa_event_count', value: 99 }; });
  project.schemaVersion = pageAndBindingFormat(project);
  return projectSchema.parse(project);
}

export async function writePageEventListAssets(directory: string, project: Project) {
  const rate = 48000, samples = new Float32Array(rate * 3);
  for (let sample = 0; sample < samples.length; sample++) samples[sample] = .08 * Math.sin(sample / rate * Math.PI * 2 * 330);
  const file = path.join(directory, project.assets.find(asset => asset.id === 'qa_event_music')!.path);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, new Uint8Array(renderAudioCopy([samples], rate, initialAudioEdits(3)).bytes));
}
