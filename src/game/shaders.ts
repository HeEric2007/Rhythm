/** One instance = one rounded rectangle, other shape, ring, glow or glyph. 20 floats. */
export const FLOATS = 20;

/** Where an instance lives. Without a camera (flat view) everything is Screen. */
export const Space = {
  Screen: 0,
  /** Lying on the highway: y is measured along it. */
  Plane: 1,
  /** Standing on the highway at the line given by its base. */
  Upright: 2,
} as const;

/** What is cut out of an instance. Everything but Box fills the width of its square. */
export const Kind = {
  Box: 0,
  Diamond: 1,
  /** Left; the next three are down, up and right. */
  Arrow: 2,
  Star: 6,
  Hex: 7,
  /** A circle of the player's own picture. */
  Picture: 8,
  /** Parts of the hit effects; turned by a_extra.w. */
  Petal: 9,
  Streak: 10,
  /** Arcs all around a note: a_extra = how many, where they start, how thick, seed. */
  Arcs: 11,
} as const;

/**
 * The highway is a plane seen in perspective. Its coordinates equal screen pixels at the receptor,
 * so drawing code is the same with and without a camera. The perspective divide is left to the GPU,
 * which also makes interpolation, and with it the edges, correct at any depth.
 */
export const VERTEX = `#version 300 es
layout(location = 0) in vec4 a_rect;   // x, y, width, height (device px, top left)
layout(location = 1) in vec4 a_shape;  // radius (-1 = glyph), stroke (0 = filled), blur, additive 0..1
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec4 a_extra;  // glyph: uv rect; shape: alpha at top, alpha at bottom, top light, shine
layout(location = 4) in vec4 a_space;  // space, base line (upright), lift above the plane, kind
uniform vec2 u_view;
uniform vec4 u_cam;                    // centre x, receptor y, horizon y, focal length (0 = flat)
out vec2 v_pos;
out float v_down;
flat out vec2 v_half;
flat out vec4 v_shape;
flat out vec4 v_color;
flat out vec4 v_extra;
flat out float v_kind;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  bool glyph = a_shape.x < 0.0;
  bool deep = u_cam.w > 0.0 && a_space.x > 0.5;
  bool upright = a_space.x > 1.5;
  float line = upright ? a_space.y : a_rect.y;
  float far = deep ? max(1.0, 1.0 + (u_cam.y - line) / u_cam.w) : 1.0;
  // Room for one pixel of antialiasing, which is many units wide in the distance.
  vec2 grow = glyph ? vec2(0.0) : a_shape.z + 1.25 * vec2(far, upright ? far : far * far);
  vec2 size = a_rect.zw + 2.0 * grow;
  vec2 local = corner * size - grow;
  v_half = a_rect.zw * 0.5;
  v_pos = glyph ? mix(a_extra.xy, a_extra.zw, corner) : local - v_half;
  v_down = local.y;
  v_shape = a_shape;
  v_color = a_color;
  v_extra = a_extra;
  v_kind = a_space.w;
  vec2 p = a_rect.xy + local;
  float w = 1.0;
  if (deep) {
    w = max(0.05, 1.0 + (u_cam.y - (upright ? a_space.y : p.y)) / u_cam.w);
    float lift = a_space.z + (upright ? a_space.y - p.y : 0.0);
    p = vec2(u_cam.x + (p.x - u_cam.x) / w, u_cam.z + (u_cam.y - u_cam.z - lift) / w);
  }
  vec2 ndc = p / u_view * 2.0 - 1.0;
  gl_Position = vec4(ndc.x * w, -ndc.y * w, 0.0, w);
}`;

/** Distances to the shapes, exact on both sides of the edge, so that rims and glows are even all around. */
const SHAPES = `
// The outline of an arrow that points up, with room for its round corners.
const vec2 ARROW[7] = vec2[7](vec2(0, -0.9), vec2(0.88, 0.02), vec2(0.34, 0.02), vec2(0.34, 0.86), vec2(-0.34, 0.86), vec2(-0.34, 0.02), vec2(-0.88, 0.02));

float arrow(vec2 p) {
  float d = dot(p - ARROW[0], p - ARROW[0]);
  float side = 1.0;
  for (int i = 0, j = 6; i < 7; j = i, i++) {
    vec2 e = ARROW[j] - ARROW[i], w = p - ARROW[i];
    vec2 b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= ARROW[i].y, p.y < ARROW[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) side = -side;
  }
  return side * sqrt(d);
}

// Corners on a circle of radius r, the first one up. An m of 2 joins them with straight lines, a larger one digs in.
float corners(vec2 p, float r, float n, float m) {
  float an = 3.1415927 / n, en = 3.1415927 / m;
  vec2 acs = vec2(cos(an), sin(an)), ecs = vec2(cos(en), sin(en));
  float bn = mod(atan(p.x, -p.y), 2.0 * an) - an;
  p = length(p) * vec2(cos(bn), abs(sin(bn))) - r * acs;
  p += ecs * clamp(-dot(p, ecs), 0.0, r * acs.y / ecs.y);
  return length(p) * sign(p.x);
}

const float STAR = 1.0515, STAR_DROP = 0.1;

float shape(vec2 p, float size, float r) {
  if (v_kind < 1.5) return corners(p, size - r, 4.0, 2.0) - r;
  if (v_kind < 5.5) {
    vec2 q = v_kind < 2.5 ? vec2(-p.y, p.x) : v_kind < 3.5 ? -p : v_kind < 4.5 ? p : vec2(p.y, -p.x);
    return arrow(q / size) * size - 0.1 * size;
  }
  if (v_kind < 6.5) return corners(p - vec2(0.0, STAR_DROP * size), STAR * size - r, 5.0, 2.9) - r;
  return corners(p.yx, size - r, 6.0, 2.0) - r;
}

// Cut like a gem, lit from the top left. The middle stays plain.
float facet(float angle) {
  if (v_kind < 6.5) return fract(angle * 2.5 / 3.1415927) < 0.5 ? -1.0 : 1.0;
  return sin((floor(angle * 3.0 / 3.1415927) + 0.5) * 3.1415927 / 3.0 - 0.6);
}
vec3 facets(vec3 rgb, vec2 p, float d, float px) {
  if (v_kind < 6.5) p.y -= STAR_DROP * v_half.x;
  float angle = atan(p.x, -p.y), e = 0.5 * px / max(length(p), px);
  if (v_kind > 6.5) angle += 3.1415927 / 6.0;
  float light = 0.5 * (facet(angle - e) + facet(angle + e));
  float edge = v_kind < 6.5 ? 1.0 : clamp((d + 0.42) * v_half.x / px + 0.5, 0.0, 1.0);
  rgb = mix(rgb, light > 0.0 ? vec3(1.0) : rgb * 0.35, abs(light) * edge * v_extra.w);
  return rgb;
}

vec3 picture(vec3 lane, vec2 at, vec2 dx, vec2 dy) {
  vec4 c = textureGrad(u_picture, at, dx, dy);
  float light = dot(c.rgb, vec3(0.3, 0.59, 0.11)) / max(c.a, 1e-3);
  vec3 tinted = mix(lane * (0.4 + 0.8 * light), vec3(1.0), 0.45 * smoothstep(0.6, 1.0, light));
  return lane * (1.0 - c.a) + mix(c.rgb, tinted * c.a, v_extra.w);
}`;

/** Parts of the hit effects. `p` is -1 to 1 across the square, `px` the size of a pixel in it. */
const SPARKLES = `
float hash(float n) {
  n = fract(n * 0.1031);
  n *= n + 33.33;
  return fract(2.0 * n * n);
}
// Zigzag through random points, one per step of x.
float zigzag(float x, float seed) {
  float i = floor(x);
  return mix(hash(i + seed * 37.0), hash(i + 1.0 + seed * 37.0), x - i) - 0.5;
}

vec4 petal(vec2 p, float px, vec3 rgb) {
  float turned = v_extra.z;
  p.x /= abs(turned);
  float y = 0.5 + 0.5 * p.y;
  p.x *= mix(0.86, 1.5, y * y);
  float d = length(vec2(abs(p.x) + 0.4, p.y)) - 1.04;
  // The small notch at the tip that makes it a cherry blossom.
  d = max(d, 0.3 - length(vec2(p.x * 1.2, p.y + 1.12)));
  rgb = mix(rgb, vec3(1.0), 0.35 * (1.0 - y)) * (turned < 0.0 ? 0.78 : 1.0);
  rgb = mix(rgb, rgb * vec3(0.95, 0.62, 0.74), smoothstep(0.45, 1.0, y) * 0.8 + 0.25 * smoothstep(0.09, 0.0, abs(p.x)) * y);
  return vec4(rgb, clamp(0.5 - d * abs(turned) / px, 0.0, 1.0));
}

vec4 streak(vec2 p, float px, vec3 rgb) {
  // The head ends a little before the square does, so that it can be round.
  float t = clamp((1.0 - p.y) / 1.8, 0.0, 1.0);
  float wide = v_extra.z * (0.15 + 0.85 * t * t) * 2.0;
  float d = length(vec2(p.x, max(0.0, -p.y - 0.8 + wide))) - wide;
  float line = clamp(0.5 - d / px, 0.0, 1.0) * min(1.0, 2.0 * wide / px);
  float halo = exp(-abs(p.x) * 7.0) * 0.35;
  return vec4(mix(rgb, vec3(1.0), 0.75 * smoothstep(0.7, 1.0, t)), (line + halo * (1.0 - line)) * t * t * smoothstep(1.0, 0.82, -p.y));
}

vec4 arcs(vec2 p, float px, vec3 rgb) {
  float seed = v_extra.w, start = v_extra.y, n = v_extra.x;
  float r = length(p);
  // Most of the square is empty: inside the note and in the corners.
  if (r < start || r > 1.0) return vec4(0.0);
  float turn = (atan(p.x, -p.y) / 6.2831853 + 0.5) * n + hash(seed);
  float i = mod(floor(turn), n) + seed * 7.0;
  float reach = mix(0.72, 1.0, hash(i + 0.5));
  float along = (r - start) / (reach - start);
  if (along > 1.0) return vec4(0.0);
  float free = smoothstep(0.0, 0.25, along);
  float way = (zigzag(r * 8.0, i) * 0.34 + zigzag(r * 21.0, i + 5.0) * 0.12) * free;
  float off = (fract(turn) - 0.5 - 0.3 * (hash(i + 9.0) - 0.5)) * 6.2831853 / n * r;
  float d = abs(off - way * 0.8);
  // A branch that leaves halfway.
  float fork = along - 0.45;
  float branch = fork > 0.0 ? abs(off - way * 0.8 - fork * (hash(i + 3.0) > 0.5 ? 0.34 : -0.34) - zigzag(r * 17.0, i + 11.0) * 0.08) : 1.0;
  float wide = v_extra.z * (1.0 - 0.6 * along);
  // The distance is measured across; on the slopes of the zigzag the line is nearer than that.
  float core = clamp(0.5 - (d * 0.75 - wide) / px, 0.0, 1.0) * min(1.0, 2.0 * wide / px);
  float thin = clamp(0.5 - (branch * 0.75 - wide * 0.6) / px, 0.0, 1.0) * min(1.0, 1.2 * wide / px) * 0.8 * (1.0 - fork);
  core = max(core, thin);
  float halo = 0.42 * exp(-min(d, branch * 1.5) * 15.0);
  return vec4(mix(rgb, vec3(1.0), core * 0.85), (core + halo * (1.0 - core)) * (1.0 - along * along) * smoothstep(1.0, 0.85, r));
}

vec4 sparkle(vec2 p, float px, vec3 rgb) {
  if (v_kind > 10.5) return arcs(p, px, rgb);
  float c = cos(v_extra.w), s = sin(v_extra.w);
  p = vec2(c * p.x + s * p.y, c * p.y - s * p.x);
  return v_kind < 9.5 ? petal(p, px, rgb) : streak(p, px, rgb);
}`;

export const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_atlas;
uniform sampler2D u_picture;
uniform float u_fade;
in vec2 v_pos;
in float v_down;
flat in vec2 v_half;
flat in vec4 v_shape;
flat in vec4 v_color;
flat in vec4 v_extra;
flat in float v_kind;
out vec4 o_color;

// Coverage lost by something thinner than a pixel.
float thin(float halfWidth, float px) { return min(1.0, 2.0 * halfWidth / (0.5 * px + halfWidth)); }

${SHAPES}
${SPARKLES}
void main() {
  vec3 rgb = v_color.rgb;
  float a = v_color.a * u_fade;
  if (v_shape.x < 0.0) {
    a *= texture(u_atlas, v_pos).a;
  } else {
    // Size of a pixel in the units of this shape, per axis.
    vec2 dx = dFdx(v_pos), dy = dFdy(v_pos);
    vec2 px = vec2(length(vec2(dx.x, dy.x)), length(vec2(dx.y, dy.y)));
    float r = min(v_shape.x, min(v_half.x, v_half.y));
    vec2 q = abs(v_pos) - v_half + r;
    vec2 m = max(q, 0.0);
    float d = min(max(q.x, q.y), 0.0) + length(m) - r;
    vec2 n = m.x > 0.0 && m.y > 0.0 ? normalize(m) : q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    float unit = max(length(n * px), 1e-4);
    if (v_kind > 0.5 && v_kind < 7.5) {
      d = shape(v_pos, v_half.x, r);
      unit = max(px.x, 1e-4);
      if (v_extra.w > 0.0) rgb = facets(rgb, v_pos, d / v_half.x, unit);
    } else if (v_kind > 8.5) {
      vec4 lit = sparkle(v_pos / v_half.x, max(px.x / v_half.x, 1e-4), rgb);
      a *= lit.a;
      o_color = vec4(lit.rgb * a, a * (1.0 - v_shape.w));
      return;
    } else if (v_kind > 7.5) {
      rgb = picture(rgb, v_pos / (2.0 * v_half) + 0.5, dx / (2.0 * v_half), dy / (2.0 * v_half));
    }
    float stroke = v_shape.y;
    if (stroke > 0.0) {
      d = abs(d + stroke * 0.5) - stroke * 0.5;
      a *= thin(stroke * 0.5, unit);
    }
    if (v_shape.z > 0.0) {
      float k = clamp(0.5 - d / (2.0 * v_shape.z), 0.0, 1.0);
      a *= k * k * (3.0 - 2.0 * k);
    } else {
      // Exact box coverage for straight edges: sub-pixel movement changes it linearly.
      a *= clamp(0.5 - d / unit, 0.0, 1.0) * thin(v_half.x, px.x) * thin(v_half.y, px.y);
    }
    a *= mix(v_extra.x, v_extra.y, clamp(v_down / (2.0 * v_half.y), 0.0, 1.0));
    float edge = v_extra.z;
    if (edge > 0.0) rgb = mix(rgb, vec3(1.0), 0.75 * clamp((edge - v_down) / px.y + 0.5, 0.0, 1.0));
  }
  o_color = vec4(rgb * a, a * (1.0 - v_shape.w));
}`;

/** Programs that were compiled ahead, until a renderer asks for them. */
const ahead = new WeakMap<WebGL2RenderingContext, Map<string, WebGLProgram>>();

/** Compiles beside the page instead of holding it up. `buildProgram` with the same sources is then done at once. */
export async function compileAhead(gl: WebGL2RenderingContext, sources: readonly (readonly [vertex: string, fragment: string])[]): Promise<void> {
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  if (!parallel) return;
  const programs = new Map(sources.map(([vertex, fragment]) => [vertex + fragment, startProgram(gl, vertex, fragment)]));
  ahead.set(gl, programs);
  for (const program of programs.values()) {
    while (!gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) await new Promise((done) => setTimeout(done, 4));
  }
}

function startProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return program;
}

export function buildProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const early = ahead.get(gl)?.get(vertex + fragment);
  ahead.get(gl)?.delete(vertex + fragment);
  const program = early ?? startProgram(gl, vertex, fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = [gl.getProgramInfoLog(program)];
    for (const shader of gl.getAttachedShaders(program) ?? []) log.push(gl.getShaderInfoLog(shader));
    throw new Error(`Stage shader failed: ${log.join('\n')}`);
  }
  return program;
}
