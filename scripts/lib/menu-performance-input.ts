import assert from 'node:assert/strict';

export interface MenuInputEvent {
  eventId: number;
  phase: string;
  type: 'down' | 'move' | 'up';
  postedAt: number;
  dispatchedAt?: number;
  position: number[];
  button: number | null;
  actionIds: number[];
  dispatches: { stage: 'focus' | 'slider' | 'button'; component?: string; enteredAt: number; returnedAt?: number; exception?: string }[];
  intent?: { kind: 'hover' | 'screen'; target: string; component: string };
  presentation?: string;
  firstTargetFrameId?: number;
  firstTargetFrameStartedAt?: number;
  firstTargetFrameCompletedAt?: number;
  firstTargetReadback?: { screen: string | null; component: string | null; pointerInside: boolean };
}

export interface MenuInputAction {
  actionId: number;
  eventId: number | null;
  eventType: MenuInputEvent['type'] | null;
  phase: string;
  source: string;
  ratio: number;
  reverse: boolean;
  valueBefore: number | null;
  valueAfter: number | null;
  sourceBefore: number | null;
  sourceAfter: number | null;
  normalizedBefore: number | null;
  normalizedAfter: number | null;
  valueChanged: boolean;
  handlerEnteredAt: number;
  handlerReturnedAt: number;
  probeBeforeMs: number;
  probeAfterMs: number;
  probeError?: string;
  exception?: string;
  frameStatus?: string;
  supersededByActionId?: number;
  firstFrameId?: number;
  firstFrameStartedAt?: number;
  firstFrameCompletedAt?: number;
  firstFrameValue?: number | null;
  firstFrameSource?: number | null;
  firstFrameNormalized?: number | null;
  firstFrameBarRatio?: number | null;
  firstFrameProbeError?: string;
}

export interface MenuInputLatency {
  kind: 'slider' | 'hover' | 'screen';
  eventId: number;
  eventType: MenuInputEvent['type'];
  actionId?: number;
  frameId: number;
  toHandlerMs?: number;
  handlerMs?: number;
  handlerToFrameMs?: number;
  handlerReturnToDrawMs?: number;
  toFrameMs: number;
  valueBefore?: number | null;
  valueAfter?: number | null;
  frameValue?: number | null;
  frameSource?: number | null;
  frameNormalized?: number | null;
  frameBarRatio?: number | null;
  valueChanged?: boolean;
  presented: boolean;
}

export interface MenuInputFrame {
  frameId: number;
  startedAt: number;
  completedAt: number;
  frameMs: number | null;
  drawMs: number;
  inputProbeMs: number;
}

export function auditMenuInputTrace(metrics: {
  inputTraceVersion?: number;
  inputEvents?: MenuInputEvent[];
  actions: MenuInputAction[];
  phases: { name: string; inputEventIds: number[]; actionIds: number[]; unpresentedInputs: number; inputLatencies: MenuInputLatency[]; frames: MenuInputFrame[] }[];
}) {
  const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
  const close = (actual: number | undefined, expected: number, message: string) => assert.ok(finite(actual) && Math.abs(actual - expected) < .001, message);
  assert.equal(metrics.inputTraceVersion, 2, 'This run must use event IDs rather than lastMove timestamps.');
  const events = new Map((metrics.inputEvents ?? []).map(event => [event.eventId, event]));
  assert.equal(events.size, metrics.inputEvents?.length, 'Every posted event has a unique ID.');
  const actions = new Map(metrics.actions.map(action => [action.actionId, action]));
  assert.equal(actions.size, metrics.actions.length, 'Every callback has a unique action ID.');
  const phases = new Map(metrics.phases.map(phase => [phase.name, phase]));
  assert.equal(phases.size, metrics.phases.length, 'Phase names must be unique.');
  for (const event of events.values()) {
    assert.ok(['down', 'move', 'up'].includes(event.type));
    assert.ok(Number.isSafeInteger(event.eventId) && event.eventId > 0 && finite(event.postedAt));
    assert.ok(phases.get(event.phase)?.inputEventIds.includes(event.eventId));
    assert.ok(event.dispatchedAt === undefined || event.dispatchedAt >= event.postedAt);
    assert.equal(new Set(event.actionIds).size, event.actionIds.length);
    assert.equal(event.dispatchedAt, event.dispatches[0]?.enteredAt, 'First dispatch timestamp must identify the first observed dispatch.');
    for (const dispatch of event.dispatches) {
      assert.ok(['focus', 'slider', 'button'].includes(dispatch.stage));
      assert.ok(finite(dispatch.enteredAt) && dispatch.enteredAt >= event.postedAt);
      assert.ok(dispatch.returnedAt === undefined || finite(dispatch.returnedAt) && dispatch.returnedAt >= dispatch.enteredAt);
      if (dispatch.stage !== 'focus') assert.equal(typeof dispatch.component, 'string');
    }
    for (const identity of event.actionIds) assert.equal(actions.get(identity)?.eventId, event.eventId);
  }
  for (const action of actions.values()) {
    const event = action.eventId === null ? undefined : events.get(action.eventId);
    assert.ok(event, 'Timed slider callbacks must be associated with their actual SDL event; unassociated callbacks remain in metrics.');
    assert.equal(event.type, action.eventType);
    assert.equal(event.phase, action.phase);
    assert.ok(event.actionIds.includes(action.actionId));
    assert.ok(phases.get(action.phase)?.actionIds.includes(action.actionId));
    assert.ok(Number.isSafeInteger(action.actionId) && action.actionId > 0);
    assert.ok(finite(action.handlerEnteredAt) && finite(action.handlerReturnedAt) && action.handlerEnteredAt >= event.postedAt && action.handlerReturnedAt >= action.handlerEnteredAt);
    assert.ok(event.dispatches.some(dispatch => dispatch.stage === 'slider' && dispatch.component === action.source && dispatch.enteredAt <= action.handlerEnteredAt && dispatch.returnedAt !== undefined && dispatch.returnedAt >= action.handlerReturnedAt), 'A matching slider dispatch must enclose the original callback.');
    assert.equal(action.probeError, undefined, 'Readbacks must succeed.');
    assert.equal(action.exception, undefined, 'The product callback must finish normally.');
    for (const value of [action.ratio, action.valueBefore, action.valueAfter, action.sourceBefore, action.sourceAfter, action.normalizedBefore, action.normalizedAfter]) assert.ok(finite(value));
    assert.ok(action.normalizedBefore! >= 0 && action.normalizedBefore! <= 1 && action.normalizedAfter! >= 0 && action.normalizedAfter! <= 1);
    assert.equal(typeof action.reverse, 'boolean');
    assert.ok(finite(action.probeBeforeMs) && action.probeBeforeMs >= 0 && finite(action.probeAfterMs) && action.probeAfterMs >= 0);
    assert.equal(action.valueChanged, action.valueBefore !== action.valueAfter);
    assert.ok(Math.abs(action.valueBefore! - action.sourceBefore!) < .0001, 'The UI/source pre-state must be retained, not inferred from the pointer ratio.');
    assert.ok(Math.abs(action.valueAfter! - action.sourceAfter!) < .0001, 'The actual UI value must agree with musicVolume after each callback.');
  }
  const latencyActions = new Set<number>();
  const latencyPresentations = new Set<number>();
  const frameIds = new Set<number>();
  for (const phase of phases.values()) {
    assert.equal(new Set(phase.inputEventIds).size, phase.inputEventIds.length);
    assert.equal(new Set(phase.actionIds).size, phase.actionIds.length);
    for (const identity of phase.inputEventIds) assert.equal(events.get(identity)?.phase, phase.name);
    for (const identity of phase.actionIds) assert.equal(actions.get(identity)?.phase, phase.name);
    const frames = new Map(phase.frames.map(frame => [frame.frameId, frame]));
    for (const [index, frame] of phase.frames.entries()) {
      assert.ok(Number.isSafeInteger(frame.frameId) && frame.frameId > 0 && !frameIds.has(frame.frameId), 'Frame IDs must be unique across phases.');
      frameIds.add(frame.frameId);
      assert.ok(finite(frame.startedAt) && finite(frame.completedAt) && frame.completedAt >= frame.startedAt);
      assert.ok(index === 0 || frame.startedAt >= phase.frames[index - 1].completedAt);
      close(frame.drawMs, (frame.completedAt - frame.startedAt) * 1000, 'Draw duration must use this actual frame.');
      if (index === 0) assert.equal(frame.frameMs, null);
      else close(frame.frameMs ?? undefined, (frame.completedAt - phase.frames[index - 1].completedAt) * 1000, 'Frame interval must use adjacent completed draws.');
      assert.ok(finite(frame.inputProbeMs) && frame.inputProbeMs >= 0, 'Draw readback overhead must remain visible.');
    }
    for (const latency of phase.inputLatencies) {
      const event = events.get(latency.eventId), frame = frames.get(latency.frameId);
      assert.ok(event && frame);
      assert.equal(event.phase, phase.name);
      assert.equal(event.type, latency.eventType);
      assert.ok(event.postedAt <= frame.startedAt);
      close(latency.toFrameMs, (frame.completedAt - event.postedAt) * 1000, 'Input latency must start at its own posted event.');
      if (latency.actionId !== undefined) {
        assert.equal(latency.kind, 'slider');
        const action = actions.get(latency.actionId);
        assert.ok(action && action.eventId === event.eventId && action.firstFrameId === frame.frameId);
        assert.ok(!latencyActions.has(action.actionId), 'A callback is linked to its first eligible frame only once.');
        latencyActions.add(action.actionId);
        assert.equal(latency.valueChanged, action.valueChanged);
        assert.equal(latency.valueBefore, action.valueBefore); assert.equal(latency.valueAfter, action.valueAfter);
        assert.equal(latency.frameValue, action.firstFrameValue); assert.equal(latency.frameSource, action.firstFrameSource);
        assert.equal(latency.frameNormalized, action.firstFrameNormalized); assert.equal(latency.frameBarRatio, action.firstFrameBarRatio);
        assert.equal(action.firstFrameStartedAt, frame.startedAt); assert.equal(action.firstFrameCompletedAt, frame.completedAt);
        assert.ok(frame.startedAt >= action.handlerReturnedAt);
        assert.equal(phase.frames.find(candidate => candidate.startedAt >= action.handlerReturnedAt)?.frameId, frame.frameId, 'Do not skip a slow or mismatching first eligible frame.');
        close(latency.toHandlerMs, (action.handlerEnteredAt - event.postedAt) * 1000, 'Event→handler timing must recompute.');
        close(latency.handlerMs, (action.handlerReturnedAt - action.handlerEnteredAt) * 1000, 'Original callback duration must recompute.');
        close(latency.handlerToFrameMs, (frame.completedAt - action.handlerEnteredAt) * 1000, 'Handler→frame timing must recompute.');
        close(latency.handlerReturnToDrawMs, (frame.startedAt - action.handlerReturnedAt) * 1000, 'Handler return→draw timing must recompute.');
        assert.equal(action.firstFrameProbeError, undefined);
        assert.ok(['presented', 'superseded-before-frame'].includes(action.frameStatus ?? ''), 'Missing readbacks, stale visuals or unexplained value changes cannot be excluded as superseded.');
        for (const value of [action.firstFrameValue, action.firstFrameSource, action.firstFrameNormalized, action.firstFrameBarRatio]) assert.ok(finite(value));
        assert.ok(action.firstFrameNormalized! >= 0 && action.firstFrameNormalized! <= 1);
        assert.ok(Math.abs(action.firstFrameValue! - action.firstFrameSource!) < .0001);
        const expectedBarRatio = action.reverse ? 1 - action.firstFrameNormalized! : action.firstFrameNormalized!;
        assert.ok(Math.abs(action.firstFrameBarRatio! - expectedBarRatio) < .000001, 'The drawn bar adjustment must agree with the current normalized source value.');
        const matches = action.firstFrameValue === action.valueAfter && action.firstFrameSource === action.sourceAfter && action.firstFrameNormalized === action.normalizedAfter;
        assert.equal(latency.presented, matches);
        assert.equal(action.frameStatus === 'presented', matches);
        if (matches) assert.equal(action.supersededByActionId, undefined);
        else {
          const later = action.supersededByActionId === undefined ? undefined : actions.get(action.supersededByActionId);
          assert.ok(later && later.actionId > action.actionId && later.phase === action.phase && later.source === action.source && later.handlerReturnedAt <= frame.startedAt, 'Supersession needs an actual later callback before the same draw.');
          assert.equal(action.firstFrameValue, later.valueAfter); assert.equal(action.firstFrameSource, later.sourceAfter); assert.equal(action.firstFrameNormalized, later.normalizedAfter);
          assert.equal(metrics.actions.filter(candidate => candidate.actionId > action.actionId && candidate.phase === action.phase && candidate.source === action.source && candidate.handlerReturnedAt <= frame.startedAt).at(-1)?.actionId, later.actionId, 'Supersession must identify the latest eligible write.');
        }
      } else {
        assert.ok(latency.kind === 'hover' || latency.kind === 'screen');
        assert.equal(event.intent?.kind, latency.kind);
        assert.ok(!latencyPresentations.has(event.eventId), 'Each presentation intent is measured once.');
        latencyPresentations.add(event.eventId);
        assert.equal(event.presentation, 'presented'); assert.equal(latency.presented, true);
        assert.equal(event.firstTargetFrameId, frame.frameId); assert.equal(event.firstTargetFrameStartedAt, frame.startedAt); assert.equal(event.firstTargetFrameCompletedAt, frame.completedAt);
        const dispatch = event.dispatches.find(item => item.stage === 'button' && item.component === event.intent?.component && item.enteredAt <= frame.startedAt && (latency.kind === 'screen' || item.returnedAt !== undefined && item.returnedAt <= frame.startedAt));
        assert.ok(dispatch, 'A target button must receive this actual event before the target frame.');
        close(latency.toHandlerMs, (dispatch.enteredAt - event.postedAt) * 1000, 'Target handler latency must recompute.');
        if (latency.kind === 'screen') {
          assert.equal(event.type, 'up'); assert.equal(event.button, 1);
          assert.equal(event.firstTargetReadback?.screen, event.intent?.target, 'Opening latency needs the actual target screen at draw completion.');
        } else {
          assert.equal(event.type, 'move'); assert.equal(event.firstTargetReadback?.component, event.intent?.component); assert.equal(event.firstTargetReadback?.pointerInside, true);
        }
      }
    }
    const unpresentedActions = metrics.actions.filter(action => action.phase === phase.name && action.frameStatus === 'unpresented-at-phase-end');
    const unpresentedIntents = [...events.values()].filter(event => event.phase === phase.name && ['unpresented-at-phase-end', 'superseded-by-next-intent'].includes(event.presentation ?? ''));
    assert.equal(phase.unpresentedInputs, unpresentedActions.length + unpresentedIntents.length, 'Unpresented evidence must be retained without losing or duplicating records.');
    if (phase.name === 'preferences_slider') {
      assert.ok(phase.inputLatencies.filter(input => input.kind === 'slider' && input.valueChanged && input.presented).length >= 20, 'The two 20-step drags must still produce at least 20 actually presented value changes.');
    }
  }
  for (const action of actions.values()) {
    assert.ok(latencyActions.has(action.actionId) || action.frameStatus === 'unpresented-at-phase-end', 'Every callback is retained as a latency or an explicit unpresented action.');
    if (action.frameStatus === 'unpresented-at-phase-end') {
      assert.equal(action.firstFrameId, undefined);
      assert.ok(!phases.get(action.phase)!.frames.some(frame => frame.startedAt >= action.handlerReturnedAt), 'An available first frame cannot be reclassified as unpresented.');
    }
  }
  for (const event of events.values()) {
    const requested = event.intent?.kind === 'hover' && event.type === 'move' || event.intent?.kind === 'screen' && event.type === 'up' && event.button === 1;
    if (!requested) { assert.equal(event.presentation, undefined); continue; }
    assert.ok(['presented', 'unpresented-at-phase-end', 'superseded-by-next-intent'].includes(event.presentation ?? ''), 'Every requested target has a final presentation status.');
    assert.equal(event.presentation === 'presented', latencyPresentations.has(event.eventId));
  }
  return {
    version: 2,
    events: events.size,
    eventTypes: Object.fromEntries(['down', 'move', 'up'].map(type => [type, [...events.values()].filter(event => event.type === type).length])),
    eventsNotObservedAtDispatch: [...events.values()].filter(event => event.dispatchedAt === undefined).map(event => event.eventId),
    callbacks: actions.size,
    valueChangingCallbacks: [...actions.values()].filter(action => action.valueChanged).length,
    sameValueCallbacks: [...actions.values()].filter(action => !action.valueChanged).length,
    presentedValueChangingCallbacks: [...actions.values()].filter(action => action.valueChanged && action.frameStatus === 'presented').length,
    presentedSameValueCallbacks: [...actions.values()].filter(action => !action.valueChanged && action.frameStatus === 'presented').length,
    supersededCallbacks: [...actions.values()].filter(action => action.frameStatus === 'superseded-before-frame').map(action => action.actionId),
    unpresentedCallbacks: [...actions.values()].filter(action => action.frameStatus === 'unpresented-at-phase-end').map(action => action.actionId),
    unpresentedTargetEvents: [...events.values()].filter(event => ['unpresented-at-phase-end', 'superseded-by-next-intent'].includes(event.presentation ?? '')).map(event => ({ eventId: event.eventId, status: event.presentation })),
  };
}
