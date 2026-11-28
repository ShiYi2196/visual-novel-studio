import { createProject, type PassageNode, type Project, type StoryLine } from '../../src/core/model';

export const storyFlowVoicePath = 'assets/voice/fixture.wav';

export function storyFlowEditorFixture(): Project {
  const project = createProject('剧本流程编辑验收');
  project.id = 'story_flow_editor_fixture';
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.chapters = [{ id: 'coast', name: '潮岸' }, { id: 'harbor', name: '归港' }];
  project.scenes = [
    { id: 'arrival', chapterId: 'coast', name: '抵达海岸' },
    { id: 'lighthouse', chapterId: 'coast', name: '灯塔小径' },
    { id: 'pier', chapterId: 'harbor', name: '石码头' },
    { id: 'ferry', chapterId: 'harbor', name: '夜航渡口' },
  ];
  project.characters = [{ id: 'keeper', name: '守灯人', color: '#346a94', expressions: [] }];
  project.variables = [{ id: 'tide_level', name: '潮位', type: 'number', initial: 7, persistent: false }];
  project.assets = [{ id: 'harbor_voice', name: '练习配音', kind: 'audio', category: 'voice', path: storyFlowVoicePath }];
  const passage = (id: string, name: string, sceneId: string, x: number, lines: StoryLine[], next?: string): PassageNode => ({
    id, kind: 'passage', name, sceneId, x, y: 40, lines, next,
  });
  project.entryId = 'arrival_open';
  project.nodes = [
    passage('arrival_open', '潮边问候', 'arrival', 20, [
      { id: 'arrival_narration', text: '潮水漫过石阶。', actions: [] },
      { id: 'arrival_voiced', text: '灯还亮着。', speakerId: 'keeper', voiceId: 'harbor_voice', actions: [{ kind: 'pause', seconds: .15 }], textPresentation: { speed: 'instant' } },
      { id: 'arrival_repeat', text: '灯还亮着。', speakerId: 'keeper', actions: [] },
      { id: 'arrival_extra', text: '远处传来船铃。', actions: [] },
    ], 'choose_route'),
    { id: 'choose_route', kind: 'choice', name: '海岸岔路', sceneId: 'arrival', x: 445, y: 40, prompt: '从哪里离开海岸？', choices: [
      { id: 'take_light', text: '去灯塔', target: 'light_story' },
      { id: 'take_pier', text: '去码头', target: 'pier_story' },
    ], transitions: { take_light: { mode: 'dissolve', duration: .3 }, take_pier: { mode: 'none' } } },
    passage('light_story', '塔下回望', 'lighthouse', 20, [{ id: 'light_words', text: '屋檐还在滴水。', actions: [] }], 'light_cue'),
    passage('light_cue', '雾中换景', 'lighthouse', 445, [{ id: 'fog_hold', text: '', silent: true, actions: [{ kind: 'pause', seconds: .2 }] }], 'pier_story'),
    passage('pier_story', '码头回声', 'pier', 20, [{ id: 'pier_words', text: '有人在码头系缆绳。', actions: [] }], 'pier_tide'),
    { id: 'pier_tide', kind: 'condition', name: '测潮后决定', sceneId: 'pier', x: 445, y: 40,
      condition: { kind: 'compare', variableId: 'tide_level', operator: 'gte', value: 6 }, yes: 'ferry_story', no: 'light_story' },
    passage('ferry_story', '登上夜船', 'ferry', 20, [{ id: 'ferry_words', text: '夜船从渡口慢慢驶离。', actions: [] }], 'ferry_end'),
    { id: 'ferry_end', kind: 'end', name: '旅程结束', sceneId: 'ferry', x: 445, y: 40 },
  ];
  return project;
}

export function storyFlowVoiceWav(): Buffer {
  const sampleRate = 16_000;
  const sampleCount = sampleRate / 4;
  const bytesPerSample = 2;
  const audio = Buffer.alloc(44 + sampleCount * bytesPerSample);
  audio.write('RIFF', 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(sampleRate, 24);
  audio.writeUInt32LE(sampleRate * bytesPerSample, 28);
  audio.writeUInt16LE(bytesPerSample, 32);
  audio.writeUInt16LE(bytesPerSample * 8, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(sampleCount * bytesPerSample, 40);
  for (let sample = 0; sample < sampleCount; sample++) {
    const envelope = Math.min(1, sample / 160, (sampleCount - sample) / 160);
    audio.writeInt16LE(Math.round(Math.sin(sample * 2 * Math.PI * 330 / sampleRate) * envelope * 450), 44 + sample * bytesPerSample);
  }
  return audio;
}
