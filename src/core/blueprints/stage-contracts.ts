export const backgroundTransitions = Object.freeze({ none: '无', dissolve: '溶解', fade: '淡入淡出' });
export const stageTransitionModes = Object.freeze({ ...backgroundTransitions, move: '移动' });
export type FlowBackgroundMode = keyof typeof stageTransitionModes;

const soundChannels = Object.freeze({ sound: '音效', ambient: '环境音' });
const stopChannels = Object.freeze({ music: '背景音乐', ...soundChannels });

type StageResource =
  | { readonly kind: 'image'; readonly category: 'scene'; readonly empty: 'reject' }
  | { readonly kind: 'audio'; readonly category: 'bgm' | 'sound'; readonly empty: 'skip' };

function asset<const Resource extends StageResource>(label: string, resource: Resource, invalid: string, authoring: 'required' | 'optional' = 'required') {
  return { id: 'assetId', name: label + '素材', dataType: 'asset', label, resource, authoring, invalid } as const;
}

function loop(defaultValue: boolean, invalid: string) {
  return { id: 'loop', name: '循环播放', dataType: 'boolean', defaultValue, store: true, invalid } as const;
}

function fade(name: string, invalid: string, defaultValue = .3, store = true, label = '淡入淡出秒数') {
  return { id: 'fade', name, label, dataType: 'number', defaultValue, store, range: { min: 0, step: .1, unit: '秒' }, invalid } as const;
}

const transitionWait = {
  kind: 'transition',
  duration: { id: 'duration', name: '时长', label: '换景时长', dataType: 'number', defaultValue: .5, fadeSeconds: 1, store: false, range: { min: 0 }, invalid: '换景时长必须是有限非负秒数。' },
  flag: { id: 'wait', name: '等待完成', dataType: 'boolean', defaultValue: true, store: false, invalid: '换景的等待参数必须是布尔值。' },
} as const;
const immediate = { kind: 'none' } as const;
const volume = { id: 'volume', name: '音量（0～1）', label: '背景音乐音量', dataType: 'number', defaultValue: 1, store: false, range: { min: 0, max: 1, step: .05 }, invalid: '背景音乐音量需要 0～1 之间的数值。' } as const;

export type StageAssetInput = ReturnType<typeof asset>;
export type StageInput = StageAssetInput | ReturnType<typeof loop> | ReturnType<typeof fade> | typeof volume | typeof transitionWait.duration | typeof transitionWait.flag;

const transitionRoute = {
  kind: 'transition',
  select: { id: 'transition', label: '过渡', options: backgroundTransitions, defaultValue: 'none', initial: 'dissolve' },
  invalid: '换景的过渡类型无效。', invalidChoice: '请选择有效的出现或离开方式。', invalidSummary: '过渡方式无效',
} as const;
const musicRoute = { kind: 'music', invalid: '播放音乐必须使用音乐频道。' } as const;
const retainedSoundPins = [{ id: 'fade', direction: 'input', dataType: 'number', required: false }] as const;
const soundRoute = {
  kind: 'channel', musicTrack: false,
  select: { id: 'channel', label: '通道', options: soundChannels, defaultValue: 'sound', initial: 'sound' },
  invalid: '音效频道只能为音效或环境音。', invalidChoice: '请选择音效或环境音通道。', invalidSummary: '播放通道无效',
} as const;
const stopRoute = {
  kind: 'channel', musicTrack: true,
  select: { id: 'channel', label: '通道', options: stopChannels, defaultValue: 'music', initial: 'music' },
  invalid: '停止声音的频道只能为音乐、音效或环境音。', invalidChoice: '请选择背景音乐、音效或环境音通道。', invalidSummary: '停止通道无效',
} as const;
const trackRoute = { kind: 'track' } as const;
export type StageRoute = typeof transitionRoute | typeof musicRoute | typeof soundRoute | typeof stopRoute | typeof trackRoute;

type MediaInput<Category extends StageResource['category']> = StageAssetInput & { readonly resource: { readonly category: Category } };
type AudioBehavior = { readonly wait: typeof immediate; readonly contextCapabilities: readonly [] } & (
  | { readonly flow: 'stage'; readonly route: typeof musicRoute; readonly inputs: readonly [MediaInput<'bgm'>, ReturnType<typeof loop>, ReturnType<typeof fade>] }
  | { readonly flow: 'sound'; readonly route: typeof soundRoute; readonly inputs: readonly [MediaInput<'sound'>, ReturnType<typeof loop>]; readonly retainedPins: typeof retainedSoundPins }
  | { readonly flow: 'stage'; readonly route: typeof stopRoute; readonly inputs: readonly [ReturnType<typeof fade>] }
  | { readonly flow: 'unavailable'; readonly route: typeof trackRoute; readonly inputs: readonly [typeof volume, ReturnType<typeof fade>] }
);
type StageBehavior = AudioBehavior | {
  readonly flow: 'stage'; readonly route: typeof transitionRoute; readonly inputs: readonly [MediaInput<'scene'>];
  readonly wait: typeof transitionWait; readonly contextCapabilities: readonly ['stage'];
};

function action<const StoredType extends string, const Behavior extends StageBehavior>(
  storedType: StoredType, name: string, hint: string, behavior: Behavior,
) {
  const { inputs, ...settings } = behavior;
  const { wait } = settings;
  const parameters: readonly StageInput[] = wait.kind === 'transition' ? [...inputs, wait.duration, wait.flag] : inputs;
  return {
    id: `core.stage.${storedType}` as const, storedType, contractVersion: 1,
    display: { name, category: '常用演出', hint }, inputs: parameters,
    ...settings,
  } as const;
}

function freezeDeclaration<Value>(value: Value): Value {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeDeclaration(child);
    Object.freeze(value);
  }
  return value;
}

export const stageDeclarations = freezeDeclaration({
  background: [
    action('showBackground', '切换背景', '更换舞台背景，继续当前剧情。', {
      flow: 'stage', route: transitionRoute, wait: transitionWait, contextCapabilities: ['stage'],
      inputs: [asset('背景', { kind: 'image', category: 'scene', empty: 'reject' }, '换景引用的背景图像不存在或类型不符。')],
    }),
  ],
  playback: [
    action('playMusic', '播放音乐', '播放或替换指定轨道的背景音乐，可循环或淡入。', {
      flow: 'stage', route: musicRoute, wait: immediate, contextCapabilities: [],
      inputs: [
        asset('音乐', { kind: 'audio', category: 'bgm', empty: 'skip' }, '播放音乐引用的音频素材不存在或类型不符。'),
        loop(true, '播放音乐的循环参数必须是布尔值。'), fade('淡入秒数', '音乐淡入时长必须是有限非负秒数。'),
      ],
    }),
    action('playSound', '播放音效', '播放一次音效，不影响背景音乐。', {
      flow: 'sound', route: soundRoute, wait: immediate, contextCapabilities: [],
      retainedPins: retainedSoundPins,
      inputs: [
        asset('音效', { kind: 'audio', category: 'sound', empty: 'skip' }, '播放音效引用的音频素材不存在或类型不符。'),
        loop(false, '播放音效的循环参数必须是布尔值。'),
      ],
    }),
  ],
  controls: [
    action('stopMusic', '停止音乐', '停止指定的背景音乐轨、音效或环境音，可设置淡出时间。', {
      flow: 'stage', route: stopRoute, wait: immediate, contextCapabilities: [],
      inputs: [fade('淡出秒数', '声音淡出时长必须是有限非负秒数。')],
    }),
    action('setMusicVolume', '背景音乐音量', '立即或渐变到指定轨的相对音量，不修改玩家设置或其他轨道。', {
      flow: 'unavailable', route: trackRoute, wait: immediate, contextCapabilities: [],
      inputs: [volume, fade('渐变秒数', '音量渐变秒数必须是有限非负秒数。', 0, false, '音量渐变秒数')],
    }),
  ],
} as const);

export type StageDeclaration = typeof stageDeclarations[keyof typeof stageDeclarations][number];
export type BlueprintStageType = StageDeclaration['storedType'];
export type FlowStageNode = Extract<StageDeclaration, { flow: 'stage' }>['storedType'];
export type FlowStageEffect = Exclude<StageDeclaration, { flow: 'unavailable' }>['storedType'];

export const stageNodeTypes = Object.freeze({
  background: Object.freeze(stageDeclarations.background.map(item => item.storedType)),
  playback: Object.freeze(stageDeclarations.playback.map(item => item.storedType)),
  controls: Object.freeze(stageDeclarations.controls.map(item => item.storedType)),
});
