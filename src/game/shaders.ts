/** One instance = one rounded rectangle, ring, glow or glyph. 16 floats. */
export const FLOATS = 16;

export const VERTEX = `#version 300 es
layout(location = 0) in vec4 a_rect;   // x, y, width, height (device px, top left)
layout(location = 1) in vec4 a_shape;  // radius (-1 = glyph), stroke (0 = filled), blur, additive 0..1
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec4 a_extra;  // glyph: uv rect; shape: alpha at top, alpha at bottom, top light
uniform vec2 u_view;
out vec2 v_pos;
out float v_down;
flat out vec2 v_half;
flat out vec4 v_shape;
flat out vec4 v_color;
flat out vec4 v_extra;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  bool glyph = a_shape.x < 0.0;
  float grow = glyph ? 0.0 : 1.0 + a_shape.z;
  vec2 size = a_rect.zw + 2.0 * grow;
  vec2 local = corner * size - grow;
  v_half = a_rect.zw * 0.5;
  v_pos = glyph ? mix(a_extra.xy, a_extra.zw, corner) : local - v_half;
  v_down = local.y;
  v_shape = a_shape;
  v_color = a_color;
  v_extra = a_extra;
  vec2 p = (a_rect.xy + local) / u_view * 2.0 - 1.0;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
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
void main() {
  vec3 rgb = v_color.rgb;
  float a = v_color.a * u_fade;
  if (v_shape.x < 0.0) {
    a *= texture(u_atlas, v_pos).a;
  } else {
    float r = min(v_shape.x, min(v_half.x, v_half.y));
    vec2 q = abs(v_pos) - v_half + r;
    float d = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
    float stroke = v_shape.y;
    if (stroke > 0.0) d = abs(d + stroke * 0.5) - stroke * 0.5;
    if (v_shape.z > 0.0) {
      float k = clamp(0.5 - d / (2.0 * v_shape.z), 0.0, 1.0);
      a *= k * k * (3.0 - 2.0 * k);
    } else {
      // Exact box coverage for straight edges: sub-pixel movement changes it linearly.
      a *= clamp(0.5 - d, 0.0, 1.0);
    }
    a *= mix(v_extra.x, v_extra.y, clamp(v_down / (2.0 * v_half.y), 0.0, 1.0));
    float edge = v_extra.z;
    if (edge > 0.0) rgb = mix(rgb, vec3(1.0), 0.75 * clamp(edge + 0.5 - v_down, 0.0, 1.0));
  }
  o_color = vec4(rgb * a, a * (1.0 - v_shape.w));
}`;
