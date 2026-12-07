import type { LineStoryCue } from '../core/line-story-cue';
import { pythonLiteral } from './literals';

export function compileLineStoryCue(action: LineStoryCue, nodeLabel: (id: string) => string): string[] {
  const { command } = action;
  if (command.operation === 'route') return ['$ vn_line_story_leave()', `jump ${nodeLabel(command.targetId)}`];
  const variableId = pythonLiteral(command.variableId), value = pythonLiteral(command.value);
  const result = command.mode === 'set' ? value : `vn_parameter_get(${variableId}) ${command.mode === 'add' ? '+' : '-'} ${value}`;
  return [`$ vn_parameter_set(${variableId}, ${result}, False)`];
}

export const lineStoryCueRuntime = `
init python:
    def vn_line_story_leave():
        vn_line_cue_leave()
        store.vn_line_performance_stack = []
        vn_line_performance_end()
        store.vn_line_dialogue = None
        store.vn_retained_dialogue = None
        store.vn_retained_look = None
        store.vn_showing_retained = False
        store.vn_current_voice_log = None
        store.vn_line_voice_started = False
        if hasattr(store, "vn_game_line"):
            store.vn_game_line = None
        renpy.hide_screen("say")
        renpy.music.stop(channel="voice")
        vn_stop_type_sound()
        if vn_performance_active:
            vn_performance_finish({})
        vn_finish_line_actors()
        vn_finish_line_visuals()
`;
