import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { actorKey } from '../core/actor-instance';
import type { GodotCanvasFrame, GodotCanvasStoryFrame, GodotCanvasStoryRequest, GodotStoryDraft } from '../core/godot-canvas';
import type { PublishDraft } from './useStoryCanvasDraft';
import type { PreviewStage } from '../core/line-preview';
import type { Project } from '../core/model';
import { stageVisualObjects } from '../core/stage-edit';
import type { VisualEditing } from './VisualObjectPreview';

export type StorySample = Omit<GodotCanvasStoryRequest, 'sessionId' | 'revision' | 'kind' | 'project' | 'draft'> & {
  project: Project;
  playing: boolean;
};

export function storyCanvasVisibility(editing: VisualEditing | undefined, state: PreviewStage, previous?: PreviewStage): StorySample['visibility'] {
  if (!editing) return;
  const hiddenActors = new Set<string>(), hiddenVisualObjects = new Set<string>();
  for (const stage of previous ? [state, previous] : [state]) {
    if (editing.actorVisible) {
      const actors = [...stage.actors.values()];
      for (const blend of stage.actorBlends?.values() ?? []) if (blend.previous) actors.push(blend.previous);
      for (const actor of actors) {
        if (!editing.actorVisible(actor.characterId, actor.instanceId)) hiddenActors.add(actorKey(actor));
      }
    }
    if (editing.visible) {
      for (const { rootId, object } of stageVisualObjects(stage)) {
        if (!editing.visible(rootId, object.instanceId)) hiddenVisualObjects.add(object.instanceId);
      }
    }
  }
  if (!hiddenActors.size && !hiddenVisualObjects.size && !editing.isolate && editing.backgroundVisible !== false) return;
  return {
    background: editing.backgroundVisible,
    interface: editing.isolate ? false : undefined,
    hud: editing.isolate ? false : undefined,
    hiddenActors: [...hiddenActors].sort(),
    hiddenVisualObjects: [...hiddenVisualObjects].sort(),
  };
}

function targetKey(sample: StorySample) {
  return JSON.stringify([sample.targetId, sample.lineId, sample.actionCount,
    Object.entries(sample.routeChoices).sort(([a], [b]) => a.localeCompare(b)), sample.transitionAt,
    sample.completed, sample.visibility, sample.referenceId]);
}

/** 播放与连续同向拖动可显示刚完成的帧。换向、切句或编辑会淘汰旧的在途帧。 */
export function storyCanvasQueue(session: Promise<string>, render: (request: GodotCanvasStoryRequest) => Promise<GodotCanvasFrame>,
  paint: (frame: GodotCanvasStoryFrame) => void, fail: (error: unknown) => void, invalidate: () => void) {
  let closed = false, busy = false, revision = 0, generation = 0;
  let latest: StorySample | undefined, pending: StorySample | undefined, sent: Project | undefined;
  let key = '';
  let seekDirection = 0;
  // 只保留当前目标停靠过的原始帧。1280×720 最多八帧，4K 最多一帧。
  const stops = new Map<number, GodotCanvasStoryFrame>();
  const byteLimit = 32 * 1024 * 1024;
  let gesture: { owner: object; draft: GodotStoryDraft } | undefined;
  let restoring = false;

  async function flush() {
    busy = true;
    try {
      const sessionId = await session;
      while (!closed && pending) {
        const { project, playing, ...sample } = pending;
        const draft = gesture?.draft;
        const version = generation;
        pending = undefined;
        try {
          const requestRevision = ++revision;
          const frame = await render({ ...sample, draft, kind: 'story', sessionId, revision: requestRevision,
            project: project === sent ? undefined : project });
          if (closed) return;
          if (frame.kind !== 'story' || frame.sessionId !== sessionId || frame.revision !== requestRevision
            || frame.targetId !== sample.targetId || frame.lineId !== sample.lineId || frame.time !== sample.time
            || frame.width !== project.width || frame.height !== project.height || frame.pixels.byteLength !== frame.width * frame.height * 4) {
            throw new Error('Godot 画布帧与当前剧情或画面尺寸不匹配。');
          }
          sent = project;
          if (version === generation) {
            paint(frame);
            if (!draft && !playing && !sample.completed && frame.pixels.byteLength <= byteLimit) {
              stops.set(frame.time, frame);
              if (stops.size > 8 || stops.size * frame.pixels.byteLength > byteLimit) {
                stops.delete(stops.keys().next().value!);
              }
            }
            restoring = false;
          }
        } catch (error) {
          sent = undefined;
          if (version === generation) throw error;
        }
      }
    } catch (error) {
      latest = pending = gesture = undefined;
      if (!closed) fail(error);
    } finally {
      busy = false;
    }
  }

  return {
    push(sample: StorySample) {
      if (closed) return;
      const nextKey = targetKey(sample);
      const previous = latest;
      const sameTarget = previous !== undefined && key === nextKey && previous.project === sample.project;
      if (sameTarget && previous.time === sample.time && previous.playing === sample.playing) return;
      if (!sameTarget || sample.playing !== previous.playing) stops.clear();
      const wasDragging = restoring || !!gesture;
      const finishingDrag = wasDragging && key === nextKey && previous?.project.id === sample.project.id
        && previous.time === sample.time;
      gesture = undefined;
      restoring = false;
      const direction = sameTarget ? Math.sign(sample.time - previous.time) : 0;
      if (!sameTarget || previous.playing !== sample.playing || sample.playing && direction < 0) {
        generation++;
        if (!finishingDrag) invalidate();
      } else if (wasDragging || !sample.playing && seekDirection !== direction) {
        // 换向时保留上一张已绘制的画面，避免拖动期间来回切换渲染器。
        generation++;
      }
      seekDirection = direction;
      latest = pending = sample;
      key = nextKey;
      const cached = stops.get(sample.time);
      if (cached) {
        // 换向时可立即显示已经核对过的同一时刻，正在传输的旧帧也不能覆盖它。
        generation++;
        pending = undefined;
        stops.delete(sample.time);
        stops.set(sample.time, cached);
        try { paint({ ...cached, revision: ++revision }); }
        catch (error) { fail(error); }
        return;
      }
      if (!busy) void flush();
    },
    preview(owner: object, draft?: GodotStoryDraft) {
      if (closed || !latest || latest.playing) return;
      if (draft) {
        if (gesture?.owner === owner && JSON.stringify(gesture.draft) === JSON.stringify(draft)) return;
        if (gesture?.owner !== owner) generation++;
        gesture = { owner, draft };
      } else {
        if (gesture?.owner !== owner) return;
        generation++;
        gesture = undefined;
      }
      restoring = !draft;
      pending = latest;
      if (!busy) void flush();
    },
    close() { closed = true; stops.clear(); latest = pending = sent = gesture = undefined; },
  };
}

export function useGodotStoryCanvas(sample?: StorySample) {
  const surface = useRef<HTMLCanvasElement>(null);
  const queue = useRef<ReturnType<typeof storyCanvasQueue> | undefined>(undefined);
  const [painted, setPainted] = useState(false);
  const [error, setError] = useState('');
  const bridge = typeof window !== 'undefined' ? window.studio : undefined;
  const active = !!(sample && bridge?.startGodotCanvas && bridge.renderGodotCanvas && bridge.stopGodotCanvas && !error);
  const ready = active && painted;
  const preview = useCallback<PublishDraft>((owner, draft) => queue.current?.preview(owner, draft), []);

  useLayoutEffect(() => { setError(''); }, [sample?.project, sample?.targetId, sample?.lineId, sample?.referenceId]);
  useLayoutEffect(() => {
    setPainted(false);
    if (!active) return;
    // 同一次布局中被替换的视图不会领走已经预热的会话。
    const session: Promise<string> = Promise.resolve().then(() => queue.current === current ? bridge!.startGodotCanvas!() : '');
    const current = storyCanvasQueue(session, request => bridge!.renderGodotCanvas!(request), frame => {
      const canvas = surface.current;
      const context = canvas?.getContext('2d', { alpha: false });
      if (!canvas || !context) throw new Error('当前设备无法显示 Godot 画布。');
      if (canvas.width !== frame.width) canvas.width = frame.width;
      if (canvas.height !== frame.height) canvas.height = frame.height;
      const pixels = new Uint8ClampedArray(frame.pixels.buffer as ArrayBuffer, frame.pixels.byteOffset, frame.pixels.byteLength);
      context.putImageData(new ImageData(pixels, frame.width, frame.height), 0, 0);
      canvas.dataset.targetId = frame.targetId;
      canvas.dataset.lineId = frame.lineId ?? '';
      canvas.dataset.time = String(frame.time);
      canvas.dataset.processId = String(frame.processId);
      canvas.dataset.revision = String(frame.revision);
      setPainted(true);
    }, reason => setError(reason instanceof Error && reason.message ? reason.message : 'Godot 画布启动失败。'), () => setPainted(false));
    queue.current = current;
    return () => {
      current.close();
      queue.current = undefined;
      void session.then(id => id ? bridge!.stopGodotCanvas!(id) : undefined).catch(() => undefined);
    };
  }, [active, sample?.project.id]);
  useLayoutEffect(() => { if (active && sample) queue.current?.push(sample); }, [active, sample]);

  return {
    ready,
    preview: active ? preview : undefined,
    surface: active && <canvas ref={surface} className="story-godot-canvas" hidden={!ready} aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />,
    retry: error && <button type="button" className="small-button story-canvas-retry" aria-label="重试 Godot"
      title={'已切换到编辑器预览。' + error + '\n点击重试 Godot 画布'} onClick={() => setError('')}>
      <RefreshCw size={13} /><span>重试 Godot</span>
    </button>,
  };
}
