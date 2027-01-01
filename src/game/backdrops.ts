import type { BackgroundId } from '../types.ts';
import { CONCERT, CROWD_FLOATS, type SceneDef } from './scenery.ts';

/**
 * The other places to play in. Each is built like the concert: soft light drawn small and stretched,
 * one sharp pass over the whole picture, and one static instanced draw that moves in the vertex shader.
 * The song gives them its beat, its loudness and the colors of its artwork, the player theirs.
 * A long combo lights each of them up in its own way; on the player's picture only the highway glows.
 */

const HEAD = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec4 u_wall;      // x, y, width, height in 0..1 of the view
uniform float u_center;
uniform float u_aspect;
uniform float u_time;
uniform float u_beat;
uniform float u_energy;
uniform float u_light;
uniform float u_fever;    // 0 to 1, rises slowly with a long combo
uniform vec3 u_outer;     // colors of the outer and the inner lanes, and of the floor
uniform vec3 u_inner;
uniform vec3 u_floor;
out vec4 o_color;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
vec3 vivid(vec3 c) {
  float g = dot(c, vec3(0.3, 0.59, 0.11));
  return clamp(mix(vec3(g), c, 1.7), 0.0, 1.0);
}
vec3 finish(vec3 c) {
  vec2 v = v_uv - 0.5;
  c *= 1.0 - 0.55 * dot(v, v);
  // Dither, or the dark gradients would show steps.
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  return sqrt(max(c, 0.0)) + grain / 255.0;
}
`;

const ACTOR_HEAD = `#version 300 es
layout(location = 0) in vec4 a_place;
layout(location = 1) in vec4 a_look;   // color, phase
uniform vec2 u_view;
uniform float u_center;                // px
uniform float u_ground;                // px
uniform float u_time;
uniform float u_beat;
uniform float u_energy;
uniform float u_fever;
uniform float u_scale;
uniform vec3 u_outer;
uniform vec3 u_inner;
out vec2 v_at;
flat out vec4 v_look;
`;

/** A soft dot with a bright middle. Everything that moves in space and the city is made of light. */
const LIGHTS = `#version 300 es
precision highp float;
in vec2 v_at;
flat in vec4 v_look;
uniform float u_light;
out vec4 o_color;
void main() {
  float d = dot(v_at, v_at);
  float glow = exp(-26.0 * d) + 0.3 * exp(-5.0 * d) * (1.0 - smoothstep(0.55, 1.0, d));
  o_color = vec4(mix(v_look.rgb, vec3(1.0), 0.6 * exp(-40.0 * d)) * v_look.a * glow * (0.25 + 1.05 * u_light), 0.0);
}`;

// ---------------------------------------------------------------- space

/** Dawn seen from orbit. Lengths are shares of the height of the picture, `q.x` is 0 in the middle of the highway. */
const ORBIT = `
const float EARTH = 2.3;
/** Height above the edge of the planet below. */
float altitude(vec2 q, float ground) { return length(q - vec2(0.0, ground + 0.05 + EARTH)) - EARTH; }
/** A far planet with a ring: its middle and radius. */
vec3 giant(float aspect, float ground) { return vec3(-min(0.56, aspect * 0.36), ground * 0.6, 0.095 * min(1.0, 0.35 + aspect * 0.5)); }
`;

const SPACE_GLOW = `${HEAD}${ORBIT}
uniform sampler2D u_art;
float fbm(vec2 p) {
  float sum = 0.5 * noise(p);
  p = mat2(1.6, 1.2, -1.2, 1.6) * p;
  sum += 0.25 * noise(p);
  p = mat2(1.6, 1.2, -1.2, 1.6) * p;
  return sum + 0.125 * noise(p);
}
void main() {
  vec2 q = vec2((v_uv.x - u_center) * u_aspect, v_uv.y);
  float ground = u_wall.y + u_wall.w * 1.04;
  float high = altitude(q, ground);
  vec3 left = vivid(vivid(textureLod(u_art, vec2(0.25, 0.3), 6.0).rgb));
  vec3 right = vivid(vivid(textureLod(u_art, vec2(0.75, 0.7), 6.0).rgb));
  float breath = exp(-3.0 * fract(u_beat));

  vec3 c = mix(vec3(0.004, 0.006, 0.020), vec3(0.012, 0.020, 0.058), smoothstep(0.5, 0.0, high));

  float sky = smoothstep(-0.05, 0.0, high);
  if (sky > 0.0) {
    // Clouds of the nebula, in the colors of the song and the notes, along a band that crosses the sky.
    // Turned, or the noise would show its square grid.
    vec2 n = mat2(0.83, 0.56, -0.56, 0.83) * q * 2.6 + vec2(u_time * 0.006, 3.0);
    float warp = fbm(n);
    float cloud = fbm(n * 1.3 + vec2(warp, fbm(n + 9.0)) * 3.4 + 5.0);
    float across = dot(q - vec2(0.0, ground * 0.42), vec2(0.38, 0.925));
    float band = exp(-9.0 * across * across);
    vec3 cold = mix(u_outer, left, 0.45), hot = mix(mix(u_inner, right, 0.5), vec3(0.95, 0.16, 0.50), 0.42);
    vec3 hue = mix(cold, hot, smoothstep(0.34, 0.58, warp + 0.10 * q.x));
    hue *= hue * 1.25;
    float thick = smoothstep(0.28, 0.74, cloud);
    vec3 gas = hue * thick * thick * (0.06 + 0.95 * band);
    gas += mix(hue, vec3(1.0, 0.95, 1.0), 0.35) * pow(cloud * 1.2, 7.0) * band * 0.9;
    // Dark lanes of dust in front.
    gas *= 1.0 - 0.8 * smoothstep(0.44, 0.64, fbm(n * 2.1 + warp * 2.0 + 11.0));
    // Quiet where title and score are.
    c += gas * (0.55 + 0.75 * u_energy) * (1.0 + 0.5 * u_fever) * sky * (0.35 + 0.65 * smoothstep(0.0, 0.30, v_uv.y)) * u_light;
    if (u_fever > 0.0) {
      // Northern lights stand up along the edge of the planet.
      float side = q.x / min(1.0, 0.3 + 0.7 * u_aspect);
      float sway = side * 5.0 + 1.6 * noise(vec2(side * 2.2, u_beat * 0.10)) + 0.05 * u_beat;
      float rays = noise(vec2(sway * 7.0, u_beat * 0.25)) * 0.6 + noise(vec2(sway * 19.0, 4.0)) * 0.4;
      float curtain = smoothstep(0.15, 0.7, noise(vec2(sway * 0.9, 7.0 + u_beat * 0.06))) * (0.35 + 0.9 * rays);
      float tall = high / (0.10 + 0.16 * curtain);
      float shine = curtain * smoothstep(0.0, 0.18, tall) * exp(-1.7 * tall);
      c += mix(mix(vec3(0.08, 1.0, 0.50), u_inner, 0.15), mix(u_outer, vec3(0.55, 0.20, 1.0), 0.5), smoothstep(0.25, 1.7, tall)) * shine * (0.95 + 0.25 * breath) * u_fever * u_light;
    }
  }

  // The sun is about to rise behind the highway: its light bends through the air.
  float sun = exp(-1.5 * abs(q.x) / min(1.0, u_aspect));
  vec3 air = mix(vec3(0.07, 0.30, 1.0), vec3(1.0, 0.50, 0.20), smoothstep(0.35, 0.95, sun));
  float up = max(high, 0.0), down = max(-high, 0.0);
  float thin = high > 0.0 ? 0.85 * exp(-30.0 * up) + 0.30 * exp(-8.0 * up) : 0.80 * exp(-24.0 * down) + 0.35 * exp(-7.0 * down);
  c += air * thin * (0.16 + 1.05 * sun) * (0.62 + 0.3 * u_energy + 0.28 * breath) * u_light;
  vec2 s = (q - vec2(0.0, ground + 0.05)) * vec2(0.8, 1.0);
  c += vec3(1.0, 0.56, 0.26) * exp(-7.0 * length(s) / min(1.0, 0.3 + 0.7 * u_aspect)) * (0.55 + 0.4 * breath) * exp(-14.0 * down) * u_light;

  if (high < 0.01) {
    // Weather on the night side, drifting below.
    float depth = 1.0 / (down + 0.12);
    vec2 w = vec2(q.x * depth * 0.5, depth * 0.8 + u_time * 0.02);
    float weather = smoothstep(0.40, 0.80, fbm(w) + 0.1) * smoothstep(0.0, 0.10, down);
    c += mix(vec3(0.06, 0.13, 0.34), u_outer * u_outer * 0.4, 0.4) * weather * exp(-1.6 * down) * (0.3 + 1.1 * sun) * (0.35 + 0.85 * u_light);
  }
  o_color = vec4(sqrt(max(c, 0.0)), 1.0);
}`;

const SPACE_SHARP = `${HEAD}${ORBIT}
uniform sampler2D u_glow;
uniform vec2 u_view;
uniform float u_scale;
void main() {
  vec2 q = vec2((v_uv.x - u_center) * u_aspect, v_uv.y);
  float ground = u_wall.y + u_wall.w * 1.04, px = 1.0 / u_view.y;
  vec3 c = texture(u_glow, vec2(v_uv.x, 1.0 - v_uv.y)).rgb;
  c *= c;
  float high = altitude(q, ground);
  // Night below the edge, which is the brightest line of all.
  float sun = exp(-1.5 * abs(q.x) / min(1.0, u_aspect));
  c *= mix(1.0, 0.42, clamp(0.5 - high / px, 0.0, 1.0));
  float line = 1.4 * u_scale * px;
  c += mix(vec3(0.45, 0.72, 1.0), vec3(1.0, 0.90, 0.74), sun) * exp(-high * high / (line * line)) * (0.10 + 1.25 * sun * sun) * u_light;

  vec3 g = giant(u_aspect, ground);
  vec2 p = (q - g.xy) / g.z;
  if (dot(p, p) < 6.6) {
    float soft = px / g.z;
    vec2 t = mat2(0.906, 0.423, -0.423, 0.906) * p;  // tilted by 25 degrees
    vec3 to = normalize(vec3(-g.x, ground + 0.05 - g.y, 0.12));
    float r = length(p);
    float ring = length(vec2(t.x, t.y * 3.9));
    float bands = 0.72 + 0.28 * sin(ring * 34.0) * sin(ring * 11.0 + 1.0);
    float plate = smoothstep(1.34, 1.34 + 3.0 * soft, ring) * smoothstep(2.3, 2.3 - 4.0 * soft, ring) * (1.0 - 0.75 * smoothstep(0.03, 0.0, abs(ring - 1.86)));
    vec3 dust = mix(u_inner, vec3(1.0), 0.45) * bands * 0.30;
    // The planet throws its shadow on the ring.
    vec2 away = vec2(dot(p, normalize(to.xy)), dot(p, vec2(-to.y, to.x) / length(to.xy)));
    dust *= away.x < 0.0 ? mix(0.12, 1.0, smoothstep(0.85, 1.05, abs(away.y))) : 1.0;
    float disc = clamp((1.0 - r) / soft + 0.5, 0.0, 1.0);
    vec3 normal = vec3(p, sqrt(max(0.0, 1.0 - r * r)));
    float day = max(0.0, dot(normal, to));
    float stripe = 0.5 + 0.5 * sin(t.y * 15.0 + 1.6 * sin(t.y * 5.0) + 0.5 * sin(t.x * 3.0 + t.y * 9.0));
    vec3 body = mix(u_outer * u_outer, mix(u_inner, vec3(1.0), 0.25), 0.25 + 0.5 * stripe) * (day * 0.95 + 0.015) + vec3(0.25, 0.45, 1.0) * pow(1.0 - normal.z, 3.0) * (0.06 + day * 0.7);
    float lamp = 0.08 + u_light;
    bool front = t.y > 0.0;
    if (!front) c = mix(c, dust * lamp * 1.2, plate * 0.85);
    c = mix(c, body * lamp * 1.15, disc);
    if (front) c = mix(c, dust * lamp * 1.2, plate * 0.85);
  }
  o_color = vec4(finish(c), 1.0);
}`;

const SPACE_ACTORS = `${ACTOR_HEAD}${ORBIT}
// a_place: x, y, size, kind (0 star, 1 light on the ground, 2 shooting star)
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  v_at = c;
  v_look = vec4(a_look.rgb, 1.0);
  float aspect = u_view.x / u_view.y, ground = u_ground / u_view.y;
  float breath = exp(-3.0 * fract(u_beat));
  vec2 q;
  float size = a_place.z;
  if (a_place.w < 0.5) {
    // Flying on slowly: stars spread from where the highway comes from.
    float near = fract(a_look.a + u_time * 0.006);
    q = vec2(a_place.x * max(1.0, aspect), a_place.y) * mix(0.18, 1.25, near) + vec2(0.0, ground * 0.35);
    size *= 0.7 + 0.6 * near;
    float beat = fract(a_look.a * 7.0) < 0.3 ? 0.9 * breath : 0.0;
    v_look.a = smoothstep(0.0, 0.25, near) * smoothstep(1.0, 0.8, near) * (0.62 + 0.25 * sin(u_time * 1.7 + a_look.a * 90.0) + beat);
    v_look.a *= smoothstep(0.0, 0.05, altitude(q, ground));
    vec3 g = giant(aspect, ground);
    v_look.a *= smoothstep(1.0, 1.1, length(q - g.xy) / g.z) * (1.0 + 0.7 * u_fever);
  } else if (a_place.w < 1.5) {
    // Cities in the night. Every beat a wave of light runs from the edge towards the player.
    float depth = a_place.y;
    float x = a_place.x * max(1.0, aspect) * (0.75 + 0.5 * depth);
    float edge = ground + 0.05 + EARTH - sqrt(EARTH * EARTH - x * x);
    q = vec2(x, edge + 0.012 + 0.62 * depth * depth);
    size *= 0.8 + 1.7 * depth;
    float wave = exp(-5.0 * fract(u_beat - depth * 0.85));
    v_look.a = (0.55 + 0.35 * u_fever + 1.6 * wave * (0.35 + 0.65 * u_energy)) * smoothstep(0.0, 0.1, depth);
    v_look.rgb = mix(v_look.rgb, mix(u_outer, u_inner, a_look.a), 0.4);
  } else {
    // One falls every eight beats, somewhere else each time.
    float turn = u_beat / 8.0 + a_look.a, life = fract(turn) * 7.0, side = fract(floor(turn) * 0.618 + a_look.a);
    vec2 way = normalize(vec2(side < 0.5 ? -1.0 : 1.0, 0.45));
    vec2 from = vec2((side < 0.5 ? -0.25 : 0.25) * max(1.0, aspect) * (0.7 + side), 0.04 + 0.18 * fract(side * 7.0));
    q = from + way * (life * 0.42 + c.x * 0.055 * min(1.0, life * 5.0));
    vec2 wide = vec2(-way.y, way.x) * c.y * 0.007;
    vec2 p = vec2(u_center, 0.0) + (q + wide) * u_view.y;
    v_look.a = u_time > 0.0 && life < 1.0 ? 1.5 * sin(life * 3.14159) : 0.0;
    v_at = vec2(c.x > 0.0 ? 0.25 : -0.95, c.y);
    gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, 0.0, 1.0);
    return;
  }
  vec2 p = vec2(u_center, 0.0) + q * u_view.y + c * size * 5.0 * u_scale;
  gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, 0.0, 1.0);
}`;

function random(): () => number {
  let seed = 11;
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

const STAR_COLORS = [[0.75, 0.86, 1], [1, 1, 1], [1, 0.86, 0.7], [0.6, 0.76, 1]] as const;

function stars(): Float32Array {
  const rnd = random();
  const out: number[] = [];
  for (let i = 0; i < 420; i++) {
    const [r, g, b] = STAR_COLORS[i % 4];
    // Few are bright.
    out.push(rnd() * 2 - 1, rnd() * 1.5 - 0.75, 0.32 + 1.15 * rnd() ** 7, 0, r, g, b, rnd());
  }
  for (let town = 0; town < 34; town++) {
    const x = rnd() * 2 - 1;
    const depth = rnd() ** 0.7;
    for (let i = 0; i < 9; i++) {
      const far = rnd() ** 2 * 0.09 * (i % 2 ? 1 : -1);
      out.push(x + far * (0.6 + rnd()), Math.min(1, Math.max(0, depth + (rnd() - 0.5) * 0.05)), 0.3 + 0.5 * rnd() ** 3, 1, 1, 0.78, 0.42, rnd());
    }
  }
  for (let i = 0; i < 2; i++) out.push(0, 0, 1, 2, 0.9, 0.95, 1, i * 0.37 + 0.2);
  return new Float32Array(out);
}

// ---------------------------------------------------------------- city

const CITY = `
/** Middle height and radius of the sun behind the skyline. */
vec2 sunAt(float aspect, float ground) {
  float r = 0.30 * min(1.0, 0.06 + aspect);
  return vec2(ground - 0.47 * r, r);
}
`;

const CITY_GLOW = `${HEAD}${CITY}
void main() {
  vec2 q = vec2((v_uv.x - u_center) * u_aspect, v_uv.y);
  float ground = u_wall.y + u_wall.w * 1.04;
  float breath = exp(-3.0 * fract(u_beat));
  vec2 sun = sunAt(u_aspect, ground);
  bool wet = q.y > ground;
  // The street is a mirror.
  if (wet) q.y = ground - (q.y - ground) * 0.9;
  float up = max(0.0, (ground - q.y) / ground);

  vec3 warm = mix(u_outer, u_inner, 0.5);
  vec3 dusk = mix(vec3(0.34, 0.04, 0.30), u_outer * u_outer, 0.45);
  vec3 c = mix(dusk * 0.55, vec3(0.010, 0.010, 0.042), smoothstep(0.0, 0.85, up));
  c += dusk * exp(-5.5 * up) * (0.7 + 0.6 * u_fever);
  float haze = noise(q * vec2(2.4, 7.0) + vec2(u_time * 0.03, 0.0));
  haze = haze * 0.65 + 0.35 * noise(q * vec2(6.0, 15.0) - vec2(u_time * 0.02, 1.0));
  c += mix(u_outer, dusk, 0.4) * smoothstep(0.45, 0.9, haze) * 0.16 * smoothstep(0.1, 0.6, up);

  float far = length(q - vec2(0.0, sun.x)) / sun.y;
  c += mix(u_inner, vec3(1.0, 0.10, 0.42), 0.6) * exp(-2.6 * max(0.0, far - 0.9)) * (0.34 + 0.16 * u_energy + 0.14 * breath + 0.25 * u_fever);

  // Two searchlights over the roofs.
  for (int i = 0; i < 2; i++) {
    float s = float(i) * 2.0 - 1.0;
    vec2 to = q - vec2(s * min(0.62, u_aspect * 0.4), ground - 0.04);
    float angle = s * (0.24 + 0.30 * sin(u_beat * 0.3926991 + float(i) * 1.7));
    vec2 dir = vec2(sin(angle), -cos(angle));
    float along = dot(to, dir), across = to.x * dir.y - to.y * dir.x, wide = 0.008 + 0.055 * max(along, 0.0);
    c += mix(i == 0 ? u_outer : u_inner, vec3(1.0), 0.35) * exp(-across * across / (wide * wide)) * smoothstep(0.0, 0.1, along) * exp(-2.0 * along) * (0.14 + 0.26 * u_energy);
  }
  // A long combo: the town joins in, with a fan of light from behind the roofs on both sides.
  if (u_fever > 0.0) {
    for (int i = 0; i < 6; i++) {
      float s = i < 3 ? -1.0 : 1.0, f = float(i % 3);
      vec2 to = q - vec2(s * (0.30 + 0.24 * f) * min(1.0, u_aspect * 0.8), ground - 0.02);
      float angle = s * (0.06 + 0.17 * f) + 0.12 * sin(u_beat * 0.7853982 + f * 2.1 + s);
      vec2 dir = vec2(sin(angle), -cos(angle));
      float along = dot(to, dir), across = to.x * dir.y - to.y * dir.x, wide = 0.005 + 0.030 * max(along, 0.0);
      c += mix(i % 2 == 0 ? u_outer : u_inner, vec3(1.0), 0.15) * exp(-across * across / (wide * wide)) * smoothstep(0.0, 0.1, along) * exp(-1.6 * along) * 0.55 * u_fever;
    }
  }
  if (wet) {
    float down = v_uv.y - ground;
    c *= 0.62 * exp(-2.6 * down);
    c += warm * 0.012;
  }
  o_color = vec4(sqrt(max(c * (0.18 + 1.15 * u_light), 0.0)), 1.0);
}`;

const CITY_SHARP = `${HEAD}${CITY}
uniform sampler2D u_glow;
uniform vec2 u_view;
uniform float u_scale;

/** A row of towers: rgb and how much of what is behind they cover. */
vec4 towers(vec2 q, float ground, float density, float tall, float seed, float px) {
  density /= min(1.0, 0.45 + 0.5 * u_aspect);
  float x = q.x * density + seed * 7.7, id = floor(x), at = fract(x);
  float size = hash(vec2(id, seed));
  // Lower towards the middle, so that the sun stays free.
  float height = tall * (0.35 + 0.65 * size) * (0.45 + 0.75 * smoothstep(0.05, 0.75, abs((id + 0.5 - seed * 7.7) / density)));
  float roof = ground - height;
  float gap = 0.06 + 0.10 * hash(vec2(id, seed + 3.0));
  // A mast or a second, narrower part on some.
  if (size > 0.55) {
    bool mast = hash(vec2(id, seed + 5.0)) > 0.5;
    float half_ = mast ? 0.012 * density * 0.16 : 0.22;
    if (abs(at - 0.5) < half_) roof -= height * (mast ? 0.30 : 0.16);
  }
  if (q.y < roof || at < gap || at > 1.0 - gap) return vec4(0.0);
  vec3 wall = mix(vec3(0.012, 0.012, 0.035), u_outer * u_outer * 0.05, 0.5);
  vec2 w = vec2((at - gap) / (1.0 - 2.0 * gap) * floor(5.0 + 4.0 * size), (q.y - roof) * density * 11.0);
  vec2 cell = floor(w), in_ = abs(fract(w) - 0.5);
  float pick = hash(cell + id * 13.7 + seed);
  if (pick < 0.66) pick = 0.0;
  float lit = step(0.66, pick) * step(in_.x, 0.27) * step(in_.y, 0.30);
  // A few windows change with the bar.
  lit *= pick > 0.9 ? step(0.45, hash(cell + floor(u_beat * 0.25 + pick * 9.0))) : 1.0;
  vec3 lamp = mix(mix(vec3(1.0, 0.74, 0.42), u_inner, 0.3), mix(u_outer, vec3(1.0), 0.2), step(0.87, pick));
  wall += lamp * lit * (0.20 + 0.45 * fract(pick * 31.0));
  // Neon along the roof or down a corner.
  float kind = hash(vec2(id, seed + 9.0));
  vec3 neon = mix(kind < 0.5 ? u_outer : u_inner, vec3(1.0), 0.2);
  float edge = kind < 0.28 ? q.y - roof : kind > 0.74 ? (at - gap) / density : 1.0;
  wall += neon * (step(edge, 1.6 * u_scale * px) + 0.35 * exp(-edge * 130.0)) * (0.55 + 0.55 * exp(-3.0 * fract(u_beat + kind * 2.0)) * step(0.6, fract(kind * 17.0)));
  return vec4(wall, 1.0);
}

void main() {
  vec2 q = vec2((v_uv.x - u_center) * u_aspect, v_uv.y);
  float ground = u_wall.y + u_wall.w * 1.04, px = 1.0 / u_view.y;
  vec3 c = texture(u_glow, vec2(v_uv.x, 1.0 - v_uv.y)).rgb;
  c *= c;
  float power = 0.18 + 1.15 * u_light;
  float breath = exp(-3.0 * fract(u_beat));
  if (q.y < ground) {
    float tall = min(1.0, 0.55 + 0.45 * u_aspect);
    // Front to back, so that nothing is worked out that a tower hides.
    vec4 front = q.y > ground - 0.32 * tall ? towers(q, ground, 8.0, 0.20 * tall, 2.0, px) : vec4(0.0);
    if (front.a > 0.5) c = front.rgb * power;
    else {
      vec2 sun = sunAt(u_aspect, ground);
      vec2 s = (q - vec2(0.0, sun.x)) / sun.y;
      float r2 = dot(s, s);
      if (r2 < 1.1) {
        // Cut into stripes that sink slowly.
        float stripe = fract(s.y * 6.0 - u_beat * 0.125);
        float bar = smoothstep(0.0, 6.0 * px / sun.y, stripe - 0.55 * smoothstep(-0.75, 0.75, s.y));
        vec3 hot = mix(mix(u_inner, vec3(1.0, 0.86, 0.45), 0.4), mix(u_outer, vec3(1.0, 0.06, 0.42), 0.72), smoothstep(-0.95, 0.35, s.y));
        c = mix(c, hot * hot * (0.85 + 0.15 * breath) * power, clamp((1.0 - sqrt(r2)) * sun.y / px + 0.5, 0.0, 1.0) * bar);
      }
      if (q.y > ground - 0.40 * tall) {
        vec4 back = towers(q, ground, 15.0, 0.25 * tall, 1.0, px);
        if (back.a > 0.5) c = back.rgb * power * 0.6 + c * 0.22;
      }
    }
  } else {
    // Lines on the street. One more arrives with every beat.
    float down = q.y - ground, z = 0.16 / (down + 0.004);
    vec2 grid = vec2(q.x * z * 3.2, z * 1.6 + u_beat);
    vec2 wide = vec2(3.2 * z * px, 1.6 * z / (down + 0.004) * px) * u_scale;
    vec2 off = abs(fract(grid + 0.5) - 0.5);
    vec2 line = clamp(1.5 - off / wide, 0.0, 1.0) * min(vec2(1.0), 0.35 / wide);
    vec2 glow = exp(-off * off * 90.0) * 0.16;
    float shown = smoothstep(0.0, 0.10, down) * (0.30 + 0.25 * u_energy + 0.30 * breath + 0.35 * u_fever);
    c += u_outer * (max(line.x, line.y) + glow.x + glow.y) * shown * 0.8 * power;
    // Where the city meets the street.
    c += mix(u_outer, vec3(1.0), 0.3) * exp(-down * 90.0) * 0.5 * power;
    // Lit windows smear on the wet ground.
    float col = floor(q.x * 46.0);
    c += mix(u_inner, u_outer, hash(vec2(col, 4.0))) * step(0.72, hash(vec2(col, 2.0))) * exp(-down * (9.0 + 14.0 * hash(vec2(col, 3.0)))) * 0.13 * power;
  }
  o_color = vec4(finish(c), 1.0);
}`;

const CITY_ACTORS = `${ACTOR_HEAD}
// a_place: x, lane speed, size, kind (0 comes, 1 goes, 2 flies)
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  v_at = c;
  vec2 p;
  if (a_place.w < 1.5) {
    bool comes = a_place.w < 0.5;
    // Distance in steps of one beat, so that the traffic has the pulse of the song.
    float way = fract(a_look.a + (comes ? -1.0 : 1.0) * u_beat * a_place.y);
    float depth = 9.0 * way * way + 0.02;
    float k = 1.0 / (1.0 + depth), k2 = 1.0 / (1.0 + depth + (0.10 + 0.30 * way) * (0.6 + c.x * 0.6));
    vec2 ground = vec2(u_center, u_ground), ahead = vec2(a_place.x * u_view.y, u_view.y * 1.05 - u_ground);
    p = ground + ahead * (c.x > 0.0 ? k2 : k);
    p.y -= 0.018 * u_view.y * k;
    p.x += c.y * a_place.z * 0.011 * u_view.y * k;
    p.y += c.y * a_place.z * 0.004 * u_view.y * k;
    v_look = vec4(comes ? mix(vec3(1.0), u_outer, 0.25) : mix(vec3(1.0, 0.1, 0.16), u_inner, 0.35), (1.35 + 0.8 * u_fever) * smoothstep(1.0, 0.75, way) * smoothstep(0.0, 0.06, way));
  } else {
    // Crossing above the roofs, blinking.
    float way = fract(a_look.a + u_time * 0.008 * a_place.y);
    p = vec2((a_place.y > 0.0 ? way : 1.0 - way) * u_view.x, u_ground * (0.12 + 0.55 * a_place.x) + 3.0 * u_scale * sin(u_time + a_look.a * 20.0));
    p += c * a_place.z * 6.0 * u_scale;
    v_look = vec4(mix(u_inner, vec3(1.0), 0.4), (0.35 + 0.65 * step(0.6, fract(u_beat * 0.5 + a_look.a * 5.0))) * smoothstep(0.0, 0.05, way) * smoothstep(1.0, 0.95, way));
  }
  gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, 0.0, 1.0);
}`;

function traffic(): Float32Array {
  const rnd = random();
  const out: number[] = [];
  const lanes = [0.72, 0.9, 1.35, 1.53, 2.0, 2.18];
  for (let i = 0; i < 84; i++) {
    const lane = lanes[i % lanes.length];
    const right = i % 2 === 0;
    const comes = right === lane % 1 > 0.6;
    // A pair of lamps.
    const phase = rnd();
    const speed = 0.018 + 0.008 * rnd();
    for (const lamp of [-0.035, 0.035]) out.push((right ? 1 : -1) * lane + lamp, speed, 0.8 + 0.4 * rnd(), comes ? 0 : 1, 1, 1, 1, phase);
  }
  for (let i = 0; i < 10; i++) out.push(rnd(), (i % 2 ? 1 : -1) * (0.6 + rnd()), 0.35 + 0.25 * rnd(), 2, 1, 1, 1, rnd());
  return new Float32Array(out);
}

// ---------------------------------------------------------------- plain and the player's own picture

/** Nothing to look at but the notes: the color of the floor, and a little light in the colors of the lanes. */
const PLAIN = `${HEAD}
void main() {
  vec2 q = vec2((v_uv.x - u_center) * u_aspect, v_uv.y);
  vec3 floor_ = u_floor * u_floor;
  vec3 c = floor_ * mix(0.9, 0.30, v_uv.y);
  float breath = 0.85 + 0.15 * exp(-3.0 * fract(u_beat));
  c += u_outer * u_outer * exp(-2.6 * length((q - vec2(-0.25 * u_aspect, -0.15)) * vec2(0.8, 1.0))) * 0.20 * u_light * breath;
  c += u_inner * u_inner * exp(-2.6 * length((q - vec2(0.25 * u_aspect, -0.15)) * vec2(0.8, 1.0))) * 0.12 * u_light * breath;
  // A long combo: both sides of the highway take on the colors of the notes.
  float side = abs(q.x) / max(0.45, 0.5 * u_aspect);
  c += mix(u_outer * u_outer, u_inner * u_inner, smoothstep(0.3, 1.1, v_uv.y + 0.25 * sin(side * 3.0 + u_beat * 0.3926991))) * smoothstep(0.1, 1.15, side) * (0.35 + 0.65 * v_uv.y) * 0.34 * u_fever * u_light * breath;
  o_color = vec4(finish(c), 1.0);
}`;

const PICTURE = `${HEAD}
uniform sampler2D u_art;
uniform vec2 u_view;
uniform float u_dim;
void main() {
  // Fills the screen, and leans in a little on the beat.
  vec2 size = vec2(textureSize(u_art, 0));
  float shape = u_aspect * size.y / size.x;
  float near = 0.985 - 0.006 * exp(-3.0 * fract(u_beat));
  vec2 uv = (v_uv - 0.5) * vec2(min(1.0, shape), min(1.0, 1.0 / shape)) * near + 0.5;
  vec3 c = texture(u_art, uv).rgb;
  c *= c;
  c *= mix(0.62, 0.02, sqrt(u_dim)) * (0.30 + 1.0 * u_light);
  // Darker at the top, where score and title are.
  c *= 1.0 - 0.45 * smoothstep(0.22, 0.0, v_uv.y);
  o_color = vec4(finish(c), 1.0);
}`;

export const SCENES: Readonly<Record<BackgroundId, SceneDef>> = {
  concert: CONCERT,
  space: { glow: SPACE_GLOW, sharp: SPACE_SHARP, vertex: SPACE_ACTORS, fragment: LIGHTS, actors: stars },
  city: { glow: CITY_GLOW, sharp: CITY_SHARP, vertex: CITY_ACTORS, fragment: LIGHTS, actors: traffic },
  plain: { glow: null, sharp: PLAIN, vertex: null, fragment: null, actors: null },
  image: { glow: null, sharp: PICTURE, vertex: null, fragment: null, actors: null },
};

/** Each scene's actors must fill whole instances. */
export const actorsOf = (id: BackgroundId): number => (SCENES[id].actors?.().length ?? 0) / CROWD_FLOATS;
