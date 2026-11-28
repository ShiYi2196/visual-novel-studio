import { emissionMeshPoints } from '../core/emission-mesh';
import { glyphParticleSeed } from '../core/glyph-particle-motion';
import { legacyGlyphParticleClock, legacyGlyphParticleCount, legacyGlyphParticleMotion, legacyGlyphParticleProfile } from '../core/legacy-glyph-particle-profile';
import type { Project } from '../core/model';
import { pythonLiteral } from './literals';

export function createGlyphParticlesRuntime(project: Project) {
  const profile = legacyGlyphParticleProfile, emissionStart = legacyGlyphParticleClock.preRoll[0] + legacyGlyphParticleClock.preRoll[1];
  return `init -1 python:
    import functools as vn_glyph_functools
    import math as vn_glyph_math
    vn_emission_mesh_points = ${pythonLiteral(Object.fromEntries(project.assets.filter(asset => asset.emissionMesh).map(asset => [asset.path.replaceAll('\\', '/'), emissionMeshPoints(asset.emissionMesh!)])))}
    vn_glyph_particle_seeds = ${pythonLiteral(Array.from({ length: legacyGlyphParticleCount }, (_, index) => glyphParticleSeed(profile, index, 0, emissionStart)))}
    vn_glyph_force_samples = ${pythonLiteral(legacyGlyphParticleMotion.forceSamples.map(row => row.map(value => Number(value.toFixed(8)))))}

    @vn_glyph_functools.lru_cache(maxsize=128)
    def vn_glyph_seeded_particles(user_seed, count=${legacyGlyphParticleCount}):
        result = list(vn_glyph_particle_seeds[:count]) if user_seed == 0 else []
        for index in range(len(result), count):
            seed = ((index + 1729) ^ ((int(user_seed) * 0x9e3779b9) & 0xffffffff)) & 0xffffffff
            seed = ((seed ^ (seed >> 16)) * 0x21f0aaad) & 0xffffffff
            seed = ((seed ^ (seed >> 15)) * 0x735a2d97) & 0xffffffff
            seed = (seed ^ (seed >> 15)) & 0xffffffff
            values = []
            for channel in range(5):
                seed = (seed * 1664525 + 1013904223) & 0xffffffff
                values.append(seed / 4294967296.0)
            result.append(dict(delay=${emissionStart} + index / ${profile.rate} / ${profile.simulationSpeed},
                life=${profile.lifetime}, size=${profile.size[0]} + ${profile.size[1] - profile.size[0]} * values[0],
                forceX=values[1], forceY=values[2], noiseX=values[3] * 10, noiseY=values[4] * 10))
        return tuple(result)

    @vn_glyph_functools.lru_cache(maxsize=4096)
    def vn_glyph_noise_direction(horizontal, vertical):
        value = ((34 * (horizontal % 289) + 1) * (horizontal % 289)) % 289 + vertical % 289
        value = (((34 * value + 1) * value) % 289 / 41.0) % 1 * 2 - 1
        direction_x, direction_y = value - vn_glyph_math.floor(value + .5), abs(value) - .5
        length = vn_glyph_math.hypot(direction_x, direction_y)
        return direction_x / length, direction_y / length

    def vn_glyph_gradient_noise(horizontal, vertical):
        floor = vn_glyph_math.floor
        cell_x, cell_y, fraction_x, fraction_y = floor(horizontal), floor(vertical), horizontal % 1, vertical % 1
        def dot(offset_x, offset_y):
            gradient_x, gradient_y = vn_glyph_noise_direction(cell_x + offset_x, cell_y + offset_y)
            return gradient_x * (fraction_x - offset_x) + gradient_y * (fraction_y - offset_y)
        weight_x, weight_y = fraction_x ** 3 * (fraction_x * (fraction_x * 6 - 15) + 10), fraction_y ** 3 * (fraction_y * (fraction_y * 6 - 15) + 10)
        lower_left, upper_left, lower_right, upper_right = dot(0, 0), dot(0, 1), dot(1, 0), dot(1, 1)
        return (lower_left + (upper_left - lower_left) * weight_y) * (1 - weight_x) + (lower_right + (upper_right - lower_right) * weight_y) * weight_x

    @vn_glyph_functools.lru_cache(maxsize=4096)
    def vn_glyph_noise_origin(horizontal, vertical):
        return vn_glyph_gradient_noise(horizontal, vertical)

    def vn_glyph_particle_frame(particle, seconds):
        age = (seconds - particle["delay"]) * ${profile.simulationSpeed}
        if age < 0 or age >= particle["life"]:
            return 0.0, 0.0, 0.0
        cursor = age * ${profile.forceSampleRate}
        index = min(len(vn_glyph_force_samples) - 2, int(cursor))
        start, end, fraction = vn_glyph_force_samples[index], vn_glyph_force_samples[index + 1], cursor - index
        row = [initial + (final - initial) * fraction for initial, final in zip(start, end)]
        displacement_x, displacement_y = row[0] + (row[1] - row[0]) * particle["forceX"], row[2] + (row[3] - row[2]) * particle["forceY"]
        def perturb(horizontal, vertical):
            return (vn_glyph_gradient_noise(horizontal + displacement_x * ${profile.noise.frequency}, vertical + displacement_y * ${profile.noise.frequency}) - vn_glyph_noise_origin(horizontal, vertical)) * ${profile.noise.strength / (profile.noise.damping ? profile.noise.frequency : 1)}
        return displacement_x + perturb(particle["noiseX"], particle["noiseY"]), -displacement_y - perturb(particle["noiseY"] + 19, particle["noiseX"] + 31), 1.0

    def vn_glyph_points(surface):
        width, height = surface.get_size()
        step = max(1, int(min(width, height) / 80))
        return [(float(horizontal + .5) / width, float(vertical + .5) / height) for vertical in range(0, height, step) for horizontal in range(0, width, step) if surface.get_at((horizontal, vertical))[3] > 80]

    renpy.register_shader("vn.glyph_particle", variables="""
        varying vec2 v_tex_coord;
    """, fragment_300="""
        gl_FragColor *= clamp(1.0 - 2.0 * length(v_tex_coord - vec2(0.5)), 0.0, 1.0);
    """)

`;
}
