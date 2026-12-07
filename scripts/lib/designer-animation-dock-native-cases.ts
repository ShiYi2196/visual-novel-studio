import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { z } from 'zod';
import type { Project, UiAnimationClip } from '../../src/core/model';
import { sampleUiAnimationTrack, uiAnimationInitial } from '../../src/core/ui-animation-clips';
import { applyUiAnimationPresetValue, sampleUiAnimationPreset, type UiAnimationPreset } from '../../src/core/ui-animation-presets';
import { resolveUiHierarchy } from '../../src/core/ui-hierarchy';
import { applyUiPropertySnapshot } from '../../src/core/ui-properties';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { readPlain } from './game-template-files';
import { motionPage, motionSubjects } from './ui-motion-designer-native-cases';
import { nativeHeader, nativeSuite } from './ui-preset-native-cases';

export const dockMidpoint = .17;
const fadeTime = .085;
const fields = ['x', 'y', 'scaleX', 'scaleY', 'opacity'] as const;
const [beacon] = motionSubjects;

export function dockNativeCases(output: string, preset: UiAnimationPreset, local?: UiAnimationClip) {
  const helpers = `    import os as qa_dock_os
    qa_dock_page = ${py(motionPage)}
    qa_dock_targets = ${py(motionSubjects)}
    qa_dock_fields = ${py(fields)}
    qa_dock_preset = ${py(preset.id)}
    qa_dock_local = ${py(local?.id ?? null)}

    def qa_dock_owner():
        return ("page", qa_dock_page, vn_ui_page_token(qa_dock_page))

    def qa_dock_shared(target):
        return vn_ui_preset_playbacks.get((qa_dock_owner(), target), {})

    def qa_dock_tracks(target):
        return {field:record for (identity, field), record in vn_ui_animations.items() if identity == target}

    def qa_dock_record(target):
        tracks = qa_dock_tracks(target)
        if qa_dock_local and target == qa_dock_targets[0]:
            return tracks.get("x", {})
        return qa_dock_shared(target)

    def qa_dock_routes():
        for target in qa_dock_targets:
            tracks, shared = qa_dock_tracks(target), qa_dock_shared(target)
            if qa_dock_local and target == qa_dock_targets[0]:
                if shared or set(tracks) != set(qa_dock_fields) or any(record.get("clip") != qa_dock_local for record in tracks.values()): return False
                if len({record["token"] for record in tracks.values()}) != 1: return False
            elif tracks or shared.get("preset") != qa_dock_preset or shared.get("done"):
                return False
        first, second = [qa_dock_record(target).get("token") for target in qa_dock_targets]
        return bool(first and second and first != second)

    def qa_dock_trace(name):
        session = vn_ui_page_sessions[qa_dock_page]
        get = vn_ui_preset_screen_get(qa_dock_page, session)
        rows = vn_ui_layout_resolve(vn_ui_layout_pages[qa_dock_page], get)
        observations = {}
        for target in qa_dock_targets:
            record = qa_dock_record(target)
            artwork = target + "_image"
            observations[target] = dict(
                elapsed=record.get("elapsed"), token=record.get("token"),
                clip=record.get("clip"), preset=record.get("preset"), done=record.get("done"),
                base={field:vn_ui_get(target, field, owner=qa_dock_owner()) for field in qa_dock_fields},
                pose={field:get(target, field) for field in qa_dock_fields}, bounds=list(rows[artwork]["bounds"]),
                painted=vn_ui_layout_paintable(artwork, rows) and not rows[artwork]["clippedOut"])
        qa_trace(name, owner=list(qa_dock_owner()), observations=observations)

    def qa_dock_natural():
        if not vn_ui_page_sessions.get(qa_dock_page, {}).get("didShow") or not qa_dock_routes(): return False
        if not all(.015 < qa_dock_record(target)["elapsed"] < .24 for target in qa_dock_targets): return False
        qa_dock_trace("natural")
        return True

    def qa_dock_seek(position):
        if not qa_dock_routes(): raise AssertionError("the authored page event did not start both expected play nodes")
        for target in qa_dock_targets:
            key = (qa_dock_owner(), target)
            if key in vn_ui_preset_playbacks:
                state = vn_ui_preset_playbacks[key]
                vn_ui_preset_playbacks[key] = dict(state, elapsed=position)
            for field, state in qa_dock_tracks(target).items():
                vn_ui_animations[(target, field)] = dict(state, elapsed=position / state["speed"])
        vn_ui_animation_tick(False)

    def qa_dock_hold():
        for target in qa_dock_targets:
            key = (qa_dock_owner(), target)
            if key in vn_ui_preset_playbacks: vn_ui_preset_playbacks[key] = dict(vn_ui_preset_playbacks[key], done=True)
            for field, state in qa_dock_tracks(target).items():
                vn_ui_animation_tick.samples.pop((state["token"], (target, field)), None)
                vn_ui_animations.pop((target, field))
        renpy.restart_interaction()

    def qa_dock_sample(name, position):
        qa_dock_seek(position)
        valid = qa_dock_routes()
        qa_dock_trace(name)
        qa_dock_hold()
        return valid

    def qa_dock_finished():
        return all(not qa_dock_tracks(target) and (qa_dock_shared(target).get("done") if not qa_dock_local or target != qa_dock_targets[0] else not qa_dock_shared(target)) for target in qa_dock_targets)
`;
  const open = ['pause until screen "main_menu"', 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)', 'click id "vn_main_start" pos (.5, .5)', 'pause until screen "say"', '$ vn_ui_open_page(qa_dock_page)'];
  return nativeSuite([
    ['saved_on_show_events_advance_and_finish', [...open, 'pause until eval qa_dock_natural()', 'assert eval qa_dock_routes() or qa_dock_finished()',
      'pause until eval qa_dock_finished()', '$ qa_dock_trace("finished")', 'screenshot "finished"', '$ qa_trace("process", pid=qa_dock_os.getpid(), savedir=qa_engine.config.savedir)']],
    ...([['fade', fadeTime], ['keyframe', dockMidpoint]] as const).map(([name, position]): [string, string[]] => [`saved_${name}_pose`, [...open,
      'pause until eval qa_dock_routes()', `$ qa_dock_sample_ok = qa_dock_sample(${py(name)}, ${position})`, 'assert eval qa_dock_sample_ok',
      'pause .10', `screenshot ${py(name)}`]]),
  ], nativeHeader(output, helpers));
}

const values = z.object({ x: z.number(), y: z.number(), scaleX: z.number(), scaleY: z.number(), opacity: z.number() });
const observation = z.object({ elapsed: z.number().nullable(), token: z.number().int().positive().nullable(), clip: z.string().nullable(), preset: z.string().nullable(), done: z.boolean().nullable(),
  base: values, pose: values, bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]), painted: z.boolean() });
const traceSchema = z.object({ name: z.string(), values: z.object({ owner: z.tuple([z.literal('page'), z.literal(motionPage), z.number().int().positive()]), observations: z.record(z.string(), observation) }) });

function near(actual: number, expected: number, label: string, tolerance = 1e-7) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
}

function pixel(image: PNG, column: number, row: number) {
  assert.ok(column >= 0 && column < image.width && row >= 0 && row < image.height);
  const offset = 4 * (Math.floor(row) * image.width + Math.floor(column));
  return [image.data[offset], image.data[offset + 1], image.data[offset + 2]];
}

export async function compareDockEvidence(output: string, game: string, project: Project, preset: UiAnimationPreset, artwork: ReadonlyMap<string, PNG>, local?: UiAnimationClip) {
  const page = project.ui.customPages.find(item => item.id === motionPage);
  assert.ok(page?.background);
  const viewport = { width: project.width, height: project.height };
  const background = [1, 3, 5].map(offset => Number.parseInt(page.background!.slice(offset, offset + 2), 16));
  const comparisons = [], screenshots = [];
  let keyframe: z.infer<typeof traceSchema>['values']['observations'] | undefined;
  for (const [name, fixedTime] of [['natural', undefined], ['finished', preset.duration], ['fade', fadeTime], ['keyframe', dockMidpoint]] as const) {
    const trace = traceSchema.parse(JSON.parse((await readPlain(output, `traces/${name}.json`)).toString('utf8')));
    assert.equal(trace.name, name);
    const observed = trace.values.observations;
    assert.deepEqual(Object.keys(observed).sort(), [...motionSubjects].sort());
    if (name !== 'finished') assert.notEqual(observed[motionSubjects[0]].token, observed[motionSubjects[1]].token);
    if (name === 'keyframe') keyframe = observed;
    const rendered = page.components.map(component => {
      if (!motionSubjects.some(target => target === component.id)) return component;
      const actual = observed[component.id], localClip = component.id === beacon ? local : undefined;
      if (name === 'finished') assert.equal(actual.done, localClip ? null : true);
      else {
        assert.ok(actual.token && actual.elapsed !== null);
        if (fixedTime === undefined) assert.ok(actual.elapsed > .015 && actual.elapsed < .24);
        else near(actual.elapsed, fixedTime, `${name} ${component.id} time`);
        assert.equal(actual.clip, localClip?.id ?? null);
        assert.equal(actual.preset, localClip ? null : preset.id);
      }
      assert.equal(actual.painted, true);
      const time = fixedTime ?? actual.elapsed!;
      const relative = sampleUiAnimationPreset(preset, time), next = structuredClone(component);
      for (const field of fields) {
        const initial = uiAnimationInitial(component, field), track = localClip?.tracks.find(item => item.componentId === component.id && item.property === field);
        const base = track ? sampleUiAnimationTrack(track, time, initial) : initial;
        const expected = relative[field] === undefined || localClip ? base : applyUiAnimationPresetValue(field, base, relative[field]);
        near(actual.base[field], base, `${name} ${component.id} base ${field}`);
        near(actual.pose[field], expected, `${name} ${component.id} display ${field}`);
        applyUiPropertySnapshot(next, field, expected);
      }
      return next;
    });
    const rows = resolveUiHierarchy(rendered, { viewport });
    const image = name === 'natural' ? undefined : PNG.sync.read(await readPlain(game, `tests/screenshots/${name}.png`));
    for (const id of motionSubjects) {
      const actual = observed[id], row = rows.find(item => item.component.id === `${id}_image`);
      assert.ok(row?.geometry);
      const { x, y, width, height } = row.geometry.bounds;
      [x, y, width, height].forEach((expected, index) => near(actual.bounds[index], expected, `${name} ${id} bound ${index}`, 1e-5));
      if (!image) continue;
      const skin = artwork.get(id);
      assert.ok(skin);
      const observedRgb = pixel(image, (x + .075 * width) * image.width / viewport.width, (y + .27 * height) * image.height / viewport.height);
      const ink = pixel(skin, .075 * skin.width, .27 * skin.height);
      const expected = ink.map((value, index) => value * actual.pose.opacity + background[index] * (1 - actual.pose.opacity));
      observedRgb.forEach((value, index) => near(value, expected[index], `${name} ${id} pixel ${index}`, 19));
      if (name === 'fade') assert.ok(actual.pose.opacity > .2 && actual.pose.opacity < .85 && Math.max(...observedRgb.map((value, index) => Math.abs(value - ink[index]))) > 20);
      screenshots.push({ name, id, observed: observedRgb, expected });
    }
    comparisons.push(trace);
  }
  assert.ok(keyframe);
  return { comparisons, screenshots, keyframe };
}
