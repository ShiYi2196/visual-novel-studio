import assert from 'node:assert/strict';
import type { Project } from '../../src/core/model';
import { projectGraphs } from '../../src/core/project-resources';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { nativeHeader, nativeSuite, nativeWidget } from './ui-preset-native-cases';

export function stationFromProject(project: Project, pageId: string) {
  const page = project.ui.customPages.find(item => item.id === pageId);
  const graphs = projectGraphs(project).filter(graph => graph.uiPageId === pageId);
  const clips = (project.ui.animations ?? []).filter(clip => clip.pageId === pageId);
  assert.ok(page); assert.equal(graphs.length, 1); assert.equal(clips.length, 1);
  const graph = graphs[0], clip = clips[0], track = clip.tracks[0];
  const click = graph.nodes.find(item => item.type === 'eventClick'), play = graph.nodes.find(item => item.type === 'playUiAnimation'), write = graph.nodes.find(item => item.type === 'setUiProperty');
  assert.ok(click && play && write);
  assert.deepEqual(graph.links.map(edge => [edge.fromNodeId, edge.fromPinId, edge.toNodeId, edge.toPinId]), [[click.id, 'exec', play.id, 'exec_in'], [play.id, 'exec_out', write.id, 'exec_in']]);
  assert.equal(play.properties.animationId, clip.id); assert.equal(play.properties.wait, true);
  const root = page.components.find(item => item.id === track?.componentId && item.objectRoot);
  const button = page.components.find(item => item.kind === 'button' && item.id === click.properties.componentId);
  const caption = page.components.find(item => item.kind === 'text' && item.id === write.properties.componentId);
  const image = page.components.find(item => item.kind === 'image' && item.objectId === root?.id);
  assert.ok(root && button && caption && image);
  assert.equal(button.objectId, root.id); assert.equal(caption.objectId, root.id);
  assert.equal(write.properties.property, 'text'); assert.ok(typeof write.properties.value === 'string' && write.properties.value !== caption.text);
  assert.equal(clip.tracks.length, 1); assert.equal(track.property, 'x'); assert.equal(track.keys.length, 2);
  const [start, finish] = track.keys;
  assert.equal(start.time, 0); assert.equal(finish.time, clip.duration); assert.equal(start.value, root.x);
  assert.ok(finish.value > start.value + root.width && clip.duration >= .4);
  assert.ok(image.style?.background && page.background);
  return { pageId, rootId: root.id, buttonId: button.id, captionId: caption.id, graphId: graph.id, animationId: clip.id,
    initialText: caption.text, completedText: write.properties.value, startX: start.value, finalX: finish.value, duration: clip.duration,
    y: root.y, width: root.width, height: root.height, fill: image.style.background, background: page.background };
}
export type BlueprintStation = ReturnType<typeof stationFromProject>;

export function pageBlueprintNativeCases(output: string, storyText: string, source: BlueprintStation, copy: BlueprintStation, control: BlueprintStation) {
  const helpers = `    qa_stations = ${py([source, copy, control])}
    def qa_station_values(station):
        return (vn_ui_get(station["rootId"], "x"), vn_ui_get(station["captionId"], "text"))

    def qa_station_idle(station):
        horizontal, caption = qa_station_values(station)
        return abs(horizontal - station["startX"]) < 1e-7 and caption == station["initialText"] and (station["rootId"], "x") not in vn_ui_animations

    def qa_station_completed(station):
        horizontal, caption = qa_station_values(station)
        return abs(horizontal - station["finalX"]) < 1e-7 and caption == station["completedText"] and (station["rootId"], "x") not in vn_ui_animations

    def qa_station_painted(text):
        return any(text in label for label in vns_test_rendered_texts("vn_blueprint_pages"))

    def qa_station_ready(station):
        page = station["pageId"]
        return vn_ui_page_sessions.get(page, {}).get("didShow") and vn_ui_page_interactive(page) and qa_station_painted(station["initialText"])

    def qa_station_trace(name):
        pages = {}
        for station in qa_stations:
            identity = station["pageId"]
            horizontal, caption = qa_station_values(station)
            state = vn_ui_animations.get((station["rootId"], "x"), {})
            pages[identity] = dict(x=horizontal, text=caption, clip=state.get("clip"), token=vn_ui_page_token(identity))
        qa_trace(name, pages=pages, order=list(vn_ui_visible_page_order()))

    def qa_observe_moving(name, station, peer):
        state = vn_ui_animations.get((station["rootId"], "x"), {})
        horizontal, caption = qa_station_values(station)
        if not (station["startX"] < horizontal < station["finalX"] and state.get("clip") == station["animationId"] and caption == station["initialText"]):
            return False
        if not qa_station_idle(peer) or not qa_station_idle(qa_stations[2]):
            raise AssertionError(("peer changed during the clicked station animation", name))
        qa_station_trace(name)
        return True
`;
  const cases: [string, string[]][] = [];
  for (const [name, index] of [['source', 0], ['copy', 1]] as const) {
    const active = index ? copy : source, peer = index ? source : copy;
    cases.push([`click_${name}_without_touching_other_page`, [
      'pause until screen "main_menu"', 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)', 'click id "vn_main_start" pos (.5, .5)', `pause until ${py(storyText)}`,
      `$ qa_target, qa_peer = qa_stations[${index}], qa_stations[${1 - index}]`, `$ vn_ui_open_page(${py(peer.pageId)})`, 'pause until eval qa_station_ready(qa_peer)',
      `$ vn_ui_open_page(${py(active.pageId)})`, 'pause until eval qa_station_ready(qa_target)', 'assert eval qa_station_idle(qa_target) and qa_station_idle(qa_peer) and qa_station_idle(qa_stations[2])',
      `assert eval vn_ui_page_token(${py(active.pageId)}) != vn_ui_page_token(${py(peer.pageId)}) and not vn_ui_page_interactive(${py(peer.pageId)})`,
      `$ qa_station_trace(${py(name + '-before')})`, `screenshot ${py(name + '-before')}`, nativeWidget(active.buttonId),
      `pause until eval qa_observe_moving(${py(name + '-moving')}, qa_target, qa_peer)`, 'pause until eval qa_station_completed(qa_target) and qa_station_painted(qa_target["completedText"])',
      'assert eval qa_station_idle(qa_peer) and qa_station_idle(qa_stations[2])', `$ qa_station_trace(${py(name + '-after')})`, `screenshot ${py(name + '-after')}`,
      `$ vn_ui_close_page(${py(active.pageId)}, "", "navigated", force=True)`, 'pause until eval qa_station_ready(qa_peer) and not qa_station_painted(qa_target["completedText"])',
      'assert eval qa_station_idle(qa_peer) and qa_station_idle(qa_stations[2])', `$ qa_station_trace(${py(name + '-returned')})`, `screenshot ${py(name + '-returned')}`,
    ]]);
  }
  return nativeSuite(cases, nativeHeader(output, helpers));
}
