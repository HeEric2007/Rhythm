/** One instance = one rounded rectangle, ring, glow or glyph. 20 floats. */
export const FLOATS = 20;

/** Where an instance lives. Without a camera (flat view) everything is Screen. */
export const Space = {
  Screen: 0,
  /** Lying on the highway: y is measured along it. */
  Plane: 1,
  /** Standing on the highway at the line given by its base. */
  Upright: 2,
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
layout(location = 3) in vec4 a_extra;  // glyph: uv rect; shape: alpha at top, alpha at bottom, top light
layout(location = 4) in vec4 a_space;  // space, base line (upright), lift above the plane
uniform vec2 u_view;
uniform vec4 u_cam;                    // centre x, receptor y, horizon y, focal length (0 = flat)
out vec2 v_pos;
out float v_down;
flat out vec2 v_half;
flat out vec4 v_shape;
flat out vec4 v_color;
flat out vec4 v_extra;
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

export const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_atlas;
uniform float u_fade;
in vec2 v_pos;
in float v_down;
flat in vec2 v_half;
flat in vec4 v_shape;
flat in vec4 v_color;
flat in vec4 v_extra;
out vec4 o_color;

// Coverage lost by something thinner than a pixel.
float thin(float halfWidth, float px) { return min(1.0, 2.0 * halfWidth / (0.5 * px + halfWidth)); }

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

export function buildProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = [gl.getProgramInfoLog(program)];
    for (const shader of gl.getAttachedShaders(program) ?? []) log.push(gl.getShaderInfoLog(shader));
    throw new Error(`Stage shader failed: ${log.join('\n')}`);
  }
  return program;
}
