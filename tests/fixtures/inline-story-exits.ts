import { createProject, newNode, type PassageNode, type Project } from '../../src/core/model';

export const inlineStoryIds = {
  scene: 'inline_home', destinationScene: 'inline_harbor', alternateScene: 'inline_hill',
  entryOwner: 'inline_entry_owner', entryJump: 'inline_entry_jump',
  plain: 'inline_plain', plainFirst: 'inline_plain_first', plainSecond: 'inline_plain_second', following: 'inline_following',
  legacy: 'inline_legacy', legacyJump: 'inline_legacy_jump',
  shared: 'inline_shared', sharedJump: 'inline_shared_jump', sharedReader: 'inline_shared_reader',
  condition: 'inline_condition', assignment: 'inline_assignment', call: 'inline_call', return: 'inline_return',
  interaction: 'inline_interaction', minigame: 'inline_minigame', end: 'inline_home_end',
  destination: 'inline_destination', alternate: 'inline_alternate',
} as const;

export const inlineStoryEditedWords = '路灯仍然亮着，我们沿海岸继续前行。';

export function inlineStoryExitsFixture(): Project {
  const project = createProject('台词与跳转页内编辑验收');
  const ids = inlineStoryIds;
  project.id = 'inline_story_exits_fixture';
  project.playerDefaults = { masterVolume: 0 };
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.chapters = [
    { id: 'inline_coast_chapter', name: '沿岸' },
    { id: 'inline_harbor_chapter', name: '港口' },
    { id: 'inline_hill_chapter', name: '山路' },
  ];
  project.scenes = [
    { id: ids.scene, name: '路灯下', chapterId: project.chapters[0].id },
    { id: ids.destinationScene, name: '到达港口', chapterId: project.chapters[1].id },
    { id: ids.alternateScene, name: '登上山路', chapterId: project.chapters[2].id },
  ];
  project.characters = [{ id: 'inline_traveller', name: '旅人', color: '#9ac5dd', expressions: [] }];
  project.variables = [{ id: 'inline_distance', name: '路程', type: 'number', initial: 2, persistent: false }];
  project.assets = [];
  const passage = (id: string, name: string, text: string, next?: string, sceneId: string = ids.scene): PassageNode => ({
    id, kind: 'passage', name, sceneId, x: 40, y: 40,
    lines: [{ id: `${id}_line`, text, actions: [], textPresentation: { speed: 'instant' } }], next,
  });
  const plain = passage(ids.plain, '普通台词段落', '海风拂过路灯。', ids.following);
  plain.lines = [
    { id: ids.plainFirst, text: '海风拂过路灯。', actions: [], textPresentation: { speed: 'instant' } },
    { id: ids.plainSecond, text: '路灯仍然亮着。', speakerId: 'inline_traveller', actions: [{ kind: 'pause', seconds: .01 }], textPresentation: { speed: 'instant' } },
  ];
  const interaction = newNode('interaction', ids.scene);
  interaction.id = ids.interaction; interaction.name = '轻点路标';
  if (interaction.kind === 'interaction') {
    interaction.prompt = '选择路标';
    interaction.hotspots[0].id = 'inline_sign';
    interaction.hotspots[0].name = '路标';
    interaction.hotspots[0].target = ids.destination;
    interaction.cancel = ids.alternate;
  }
  const minigame = newNode('minigame', ids.scene);
  minigame.id = ids.minigame; minigame.name = '路牌密码';
  if (minigame.kind === 'minigame') {
    minigame.template = 'password'; minigame.title = '路牌密码'; minigame.prompt = '输入路牌上的数字'; minigame.password = '1234';
    minigame.success = ids.destination; minigame.failure = ids.alternate; minigame.cancel = ids.alternate;
  }
  project.entryId = ids.entryJump;
  project.nodes = [
    passage(ids.entryOwner, '入口跳转的前段', '这段不会吞掉故事入口。', ids.entryJump),
    { id: ids.entryJump, kind: 'jump', name: '独立故事入口', sceneId: ids.scene, x: 480, y: 40, target: ids.plain },
    plain,
    passage(ids.following, '原来的后续段落', '这是原来的后续段落。', ids.legacy),
    passage(ids.legacy, '保留旧跳转的段落', '旧跳转仍保留原来的编号和设置。', ids.legacyJump),
    { id: ids.legacyJump, kind: 'jump', name: '旧独占跳转', sceneId: ids.scene, x: 480, y: 180, target: ids.destination,
      sceneTransition: { mode: 'dissolve', duration: 0, color: '#171717', fromSceneId: ids.scene, toSceneId: ids.destinationScene, parameters: { direction: '海边', count: 3 } } },
    passage(ids.shared, '共享跳转的前段', '共享跳转仍然单独显示。', ids.sharedJump),
    { id: ids.sharedJump, kind: 'jump', name: '多人引用的跳转', sceneId: ids.scene, x: 480, y: 320, target: ids.destination },
    { id: ids.sharedReader, kind: 'choice', name: '共享跳转的另一来源', sceneId: ids.scene, x: 920, y: 320, prompt: '选择路线', choices: [
      { id: 'inline_shared_option', text: '沿海岸', target: ids.sharedJump },
      { id: 'inline_hill_option', text: '走山路', target: ids.alternate },
    ] },
    { id: ids.condition, kind: 'condition', name: '检查路程', sceneId: ids.scene, x: 40, y: 500,
      condition: { kind: 'compare', variableId: 'inline_distance', operator: 'gte', value: 2 }, yes: ids.destination, no: ids.alternate },
    { id: ids.assignment, kind: 'set', name: '记录路程', sceneId: ids.scene, x: 480, y: 500, variableId: 'inline_distance', operation: 'add', value: 1, next: ids.destination },
    { id: ids.call, kind: 'call', name: '借用一段路线', sceneId: ids.scene, x: 920, y: 500, target: ids.return, next: ids.destination },
    { id: ids.return, kind: 'return', name: '返回来路', sceneId: ids.scene, x: 1360, y: 500 },
    interaction, minigame,
    { id: ids.end, kind: 'end', name: '结束当前旅程', sceneId: ids.scene, x: 1800, y: 500 },
    passage(ids.destination, '港口落脚', '船已经停靠港口。', 'inline_destination_end', ids.destinationScene),
    { id: 'inline_destination_end', kind: 'end', name: '港口结尾', sceneId: ids.destinationScene, x: 480, y: 40 },
    passage(ids.alternate, '山路落脚', '山路就在眼前。', 'inline_alternate_end', ids.alternateScene),
    { id: 'inline_alternate_end', kind: 'end', name: '山路结尾', sceneId: ids.alternateScene, x: 480, y: 40 },
  ];
  return project;
}
