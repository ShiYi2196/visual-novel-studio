import { effectiveUiComponents, type Project } from '../core/model';
import { uiPageTheme } from '../core/ui-page-settings';
import { chapterParticle, chapterParticleCount, chapterSource, chapterTitleRect } from '../core/chapter';
import { pythonLiteral } from './literals';
import { chapterRippleShader } from '../core/chapter-ripple';

export function createChapterRuntime(project: Project) {
  const theme = uiPageTheme(project, 'ui:chapterTitle'), rect = chapterTitleRect(project);
  const component = !theme.disabledPages?.includes('chapterTitle') ? effectiveUiComponents(theme).find(c => c.page === 'chapterTitle' && c.kind === 'chapterTitle') : undefined;
  const font = project.assets.find(a => a.id === (component?.style?.fontAssetId ?? theme.fontAssetId))?.path.replaceAll('\\', '/') ?? 'fonts/SourceHanSansLite.ttf';
  return `init python:
    import functools as vn_chapter_functools
    vn_chapter_timing = ${pythonLiteral(chapterSource.timing)}
    vn_chapter_particle_seeds = ${pythonLiteral(Array.from({ length: chapterParticleCount }, (_, index) => chapterParticle(index)))}
    vn_chapter_force_samples = vn_glyph_force_samples
    vn_chapter_noise_direction = vn_glyph_noise_direction
    vn_chapter_gradient_noise = vn_glyph_gradient_noise
    vn_chapter_noise_origin = vn_glyph_noise_origin
    vn_chapter_particle_cache = {}

    @vn_chapter_functools.lru_cache(maxsize=128)
    def vn_chapter_seeded_particles(user_seed):
        if user_seed == 0:
            return vn_chapter_particle_seeds
        return [dict(particle) for particle in vn_glyph_seeded_particles(user_seed, ${chapterParticleCount})]

    def vn_chapter_clamp(value):
        return min(1.0, max(0.0, value))

    def vn_chapter_out_quad(value):
        return 1.0 - (1.0 - vn_chapter_clamp(value)) ** 2

    def vn_chapter_frame(time, effect):
        if effect == "none":
            return dict(surface=1.0, alpha=1.0, shift=0.0, strength=1.0)
        if effect != "ink":
            ramp = lambda a, b: vn_chapter_clamp((time - a) / (b - a))
            return dict(surface=ramp(0.0, .22) * (1.0 - ramp(.83, 1.0)), alpha=ramp(.12, .2) * (1.0 - ramp(.73, .95)), shift=0.0, strength=1.0)
        t, seconds = vn_chapter_timing, time * vn_chapter_timing["duration"]
        surface = vn_chapter_out_quad(seconds / t["fadeIn"]) * vn_chapter_clamp(1.0 - t["fadeTarget"] * vn_chapter_out_quad((seconds - t["fadeIn"] - t["holdBackground"]) / t["fadeOut"]))
        erase = vn_chapter_out_quad((seconds - t["move"] - t["holdTitle"]) / t["disappear"])
        return dict(surface=surface, alpha=1.0, shift=vn_chapter_out_quad(seconds / t["move"]) - 1.0, strength=1.0 - 2.0 * erase)

    def vn_chapter_particle_frame(p, time):
        return vn_glyph_particle_frame(p, time * vn_chapter_timing["duration"])

    def vn_chapter_particles_for(title_image, title):
        key = (title_image, title)
        if key in vn_chapter_particle_cache:
            return vn_chapter_particle_cache[key]
        source = renpy.load_surface(title_image) if title_image else renpy.render_to_surface(Text(title, font=${pythonLiteral(font)}, size=${component?.style?.fontSize ?? 54}))
        sw, sh = source.get_size()
        points = vn_glyph_points(source)
        points = vn_emission_mesh_points.get(title_image, points)
        factor = min(${rect.width * project.width} / sw, ${rect.height * project.height} / sh)
        iw, ih = sw * factor / ${project.width}, sh * factor / ${project.height}
        ox, oy = ${rect.x} + (${rect.width} - iw) / 2, ${rect.y} + (${rect.height} - ih) / 2
        particles = []
        for index, seed in enumerate(vn_chapter_particle_seeds):
            if not points:
                break
            u, v = points[(index * 7919) % len(points)]
            particle = dict(seed)
            particle.update(x=ox + u * iw, y=oy + v * ih, pixels=seed["size"] * factor * ${chapterSource.projection.spritePixelsPerUnit})
            particles.append(particle)
        vn_chapter_particle_cache[key] = particles
        return particles

    def vn_chapter_elapsed(duration, at):
        # ATL's local st can restart when a screen rebuilds. Animation time
        # belongs to the displayed screen and keeps all its effects in sync.
        screen = renpy.get_screen("vn_chapter_title", layer="master")
        clock = screen.scope.get("_vn_clock") if screen else None
        if clock and clock.get("held"):
            if clock.get("started") is None and vn_flow_transition_render_holding():
                return 0.0
            if clock.get("started") is None:
                clock["started"] = vn_stage_clock()
            at = vn_stage_clock() - clock["started"] + vn_stage_render_delta()
        return min(duration, max(0.0, at))

    def vn_chapter_clock():
        return dict(held=vn_flow_transition_holding(), started=None)

    def vn_chapter_tick(clock, duration, waiting, layer):
        if clock.get("started") is None and vn_flow_transition_render_holding():
            return
        if clock.get("started") is None:
            clock["started"] = vn_stage_clock()
        elapsed = vn_stage_clock() - clock["started"] + vn_stage_render_delta()
        if elapsed >= min(0.3, duration * 0.1):
            renpy.set_screen_variable("can_dismiss", True, screen="vn_chapter_title", layer=layer)
        if renpy.is_skipping() or elapsed >= duration:
            if waiting:
                renpy.end_interaction(True)
            else:
                renpy.hide_screen("vn_chapter_title", layer=layer)
                renpy.restart_interaction()

    def vn_chapter_presence_update(duration, effect, trans, st, at):
        elapsed = vn_chapter_elapsed(duration, at)
        trans.alpha = vn_chapter_frame(elapsed / duration, effect)["surface"]
        return 0 if elapsed < duration else None

    def vn_chapter_ripple_update(duration, trans, st, at):
        elapsed = vn_chapter_elapsed(duration, at)
        trans.u_vn_ripple_time = elapsed / duration * ${chapterSource.timing.duration}
        return 0 if elapsed < duration else None

    def vn_chapter_letters_update(effect, duration, trans, st, at):
        elapsed = vn_chapter_elapsed(duration, at)
        frame = vn_chapter_frame(elapsed / duration, effect)
        trans.alpha = frame["alpha"]
        trans.xoffset = frame["shift"] * ${project.width * .5}
        trans.u_vn_chapter_strength = frame["strength"]
        return 0 if elapsed < duration else None

    def vn_chapter_particle_update(p, duration, trans, st, at):
        elapsed = vn_chapter_elapsed(duration, at)
        dx, dy, alpha = vn_chapter_particle_frame(p, elapsed / duration)
        trans.xpos = p["x"] + dx * ${project.height / (chapterSource.projection.cameraOrthographicSize * 2) / project.width}
        trans.ypos = p["y"] + dy / ${chapterSource.projection.cameraOrthographicSize * 2}
        trans.alpha = alpha
        return 0 if elapsed < duration else None

    renpy.register_shader("vn.chapter_noise", variables="""
        uniform float u_vn_chapter_strength;
        varying vec2 v_tex_coord;
    """, fragment_functions="""
        vec2 vn_chapter_direction(vec2 p) {
            p = mod(p, 289.0);
            float x = mod((34.0 * p.x + 1.0) * p.x, 289.0) + p.y;
            x = fract(mod((34.0 * x + 1.0) * x, 289.0) / 41.0) * 2.0 - 1.0;
            return normalize(vec2(x - floor(x + 0.5), abs(x) - 0.5));
        }
        float vn_chapter_gradient(vec2 uv) {
            vec2 p = floor(uv), f = fract(uv), u = f*f*f*(f*(f*6.0-15.0)+10.0);
            float a = dot(vn_chapter_direction(p), f);
            float b = dot(vn_chapter_direction(p + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
            float c = dot(vn_chapter_direction(p + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
            float d = dot(vn_chapter_direction(p + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
            return mix(mix(a, b, u.y), mix(c, d, u.y), u.x);
        }
    """, fragment_300="""
        float noise = clamp(vn_chapter_gradient(vec2(v_tex_coord.x, 1.0 - v_tex_coord.y) * ${chapterSource.shaders.title.scale}) + 0.5, 0.0, 1.0);
        gl_FragColor *= clamp(noise + u_vn_chapter_strength, 0.0, 1.0);
    """)
    renpy.register_shader("vn.chapter_particle", variables="""
        varying vec2 v_tex_coord;
    """, fragment_300="""
        gl_FragColor *= clamp(1.0 - 2.0 * length(v_tex_coord - vec2(0.5)), 0.0, 1.0);
    """)
    renpy.register_shader("vn.chapter_ripple", variables="""
        uniform sampler2D tex0;
        varying vec2 v_tex_coord;
        uniform float u_vn_ripple_time;
        uniform float u_vn_ripple_strength;
        uniform float u_vn_ripple_speed;
    """, fragment_functions="""${chapterRippleShader}
    """, fragment_300="""
        gl_FragColor = texture2D(tex0, vn_ripple_uv(v_tex_coord, u_vn_ripple_time, u_vn_ripple_strength, u_vn_ripple_speed));
    """)

transform vn_chapter_presence(duration, effect):
    mesh True
    function vn_chapter_functools.partial(vn_chapter_presence_update, duration, effect)

transform vn_chapter_background(duration, effect):
    xalign 0.5
    yalign 0.5
    xoffset ${Math.round((theme.chapterTransition?.backgroundOffsetX ?? 0) * project.width)}
    yoffset ${Math.round((theme.chapterTransition?.backgroundOffsetY ?? 0) * project.height)}
${theme.chapterTransition?.ripple === false ? '' : `    mesh (effect == "ink")
    shader ("vn.chapter_ripple" if effect == "ink" else None)
    u_vn_ripple_time 0.0
    u_vn_ripple_strength ${theme.chapterTransition?.rippleStrength ?? chapterSource.shaders.ripple.strength}
    u_vn_ripple_speed ${theme.chapterTransition?.rippleSpeed ?? chapterSource.shaders.ripple.speed}
    function vn_chapter_functools.partial(vn_chapter_ripple_update, duration)`}

transform vn_chapter_letters(effect, duration):
    subpixel True
    mesh True
    shader "vn.chapter_noise"
    u_vn_chapter_strength 1.0
    function vn_chapter_functools.partial(vn_chapter_letters_update, effect, duration)

transform vn_chapter_particle_motion(p, duration):
    subpixel True
    mesh True
    shader "vn.chapter_particle"
    xanchor 0.5
    yanchor 0.5
    function vn_chapter_functools.partial(vn_chapter_particle_update, p, duration)

`;
}
