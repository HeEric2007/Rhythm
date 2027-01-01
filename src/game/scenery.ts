import type { StageLayout } from './layout.ts';
import { C } from './palette.ts';
import { buildProgram } from './shaders.ts';

/** Soft light needs few pixels: it is drawn small and stretched. */
const GLOW_HEIGHT = 360;
const PEOPLE = 420;
const EMBERS = 110;
export const CROWD_FLOATS = 8;

const SCREEN_VERTEX = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  v_uv = vec2(c.x, 1.0 - c.y);
  gl_Position = vec4(c * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Haze, spotlights, the glow of the video wall and its reflection on the floor. */
const GLOW = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_art;
uniform vec4 u_wall;      // x, y, width, height in 0..1 of the view
uniform float u_center;
uniform float u_aspect;
uniform float u_time;
uniform float u_beat;
uniform float u_energy;
uniform float u_light;
uniform float u_fever;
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

void main() {
  vec2 q = vec2((v_uv.x - u_center) * u_aspect, v_uv.y);
  float ground = u_wall.y + u_wall.w * 1.04;
  vec2 inWall = (v_uv - u_wall.xy) / u_wall.zw;
  vec3 left = vivid(textureLod(u_art, vec2(0.25, 0.5), 6.0).rgb);
  vec3 right = vivid(textureLod(u_art, vec2(0.75, 0.5), 6.0).rgb);

  vec3 c = mix(vec3(0.010, 0.014, 0.040), vec3(0.030, 0.042, 0.105), smoothstep(-0.2, ground, v_uv.y));

  // Light spilling from the wall.
  vec2 halfWall = 0.5 * vec2(u_wall.z * u_aspect, u_wall.w);
  vec2 away = abs(vec2(q.x, v_uv.y - u_wall.y - halfWall.y)) - halfWall;
  float spill = exp(-3.6 * length(max(away, 0.0)));
  c += vivid(textureLod(u_art, clamp(inWall, 0.05, 0.95), 5.0).rgb) * spill * 0.34 * u_light;

  // Polished floor: the wall upside down, fading towards the player.
  float down = v_uv.y - ground;
  if (down > 0.0) {
    vec2 r = vec2(0.5 + (inWall.x - 0.5) / (1.0 + down * 1.6), 1.0 - down / u_wall.w * 0.8);
    float inside = smoothstep(-0.25, 0.1, r.x) * smoothstep(1.25, 0.9, r.x) * smoothstep(-0.1, 0.4, r.y);
    c += vivid(textureLod(u_art, clamp(r, 0.02, 0.98), 4.0).rgb) * inside * exp(-down * 3.2) * 0.42 * u_light;
    // Footlights along the edge of the stage.
    float x = q.x * 7.0;
    float bulb = exp(-9.0 * (fract(x) - 0.5) * (fract(x) - 0.5)) * exp(-60.0 * down);
    c += mix(vec3(0.35, 0.6, 1.0), vec3(1.0, 0.68, 0.25), step(0.5, fract(floor(x) * 0.5))) * bulb * (0.55 + 0.9 * u_fever) * u_light;
  }

  // Spotlights from the rig. They swing over eight beats and breathe on each one.
  float breath = exp(-3.0 * fract(u_beat));
  float haze = 0.62 + 0.76 * noise(q * vec2(3.0, 5.0) + vec2(u_time * 0.05, -u_time * 0.03));
  for (int i = 0; i < 8; i++) {
    float f = float(i) - 3.5;
    vec2 from = vec2(f * 0.27 * min(1.0, u_aspect * 0.8), -0.08);
    float angle = -f * 0.05 + 0.42 * sin(u_beat * 0.7853982 + f * 1.9);
    vec2 dir = vec2(sin(angle), cos(angle));
    vec2 to = q - from;
    float along = dot(to, dir);
    float across = abs(to.x * dir.y - to.y * dir.x);
    float width = 0.012 + 0.075 * max(along, 0.0);
    float beam = exp(-(across * across) / (width * width)) * smoothstep(0.0, 0.08, along) * exp(-1.15 * along);
    vec3 tint = i % 3 == 0 ? vec3(1.0, 0.66, 0.22) : i % 3 == 1 ? vec3(0.32, 0.58, 1.0) : mix(left, right, float(i) / 7.0);
    float on = 0.72 + 0.28 * (i % 2 == int(floor(u_beat)) % 2 ? breath : 0.0);
    c += tint * beam * on * haze * (0.16 + 0.42 * u_energy) * (1.0 + 0.9 * u_fever) * u_light;
  }
  // A long combo: more light from the floor, fanning out on both sides of the highway.
  if (u_fever > 0.0) {
    for (int i = 0; i < 6; i++) {
      float side = i < 3 ? -1.0 : 1.0;
      float f = float(i % 3);
      vec2 from = vec2(side * (0.34 + 0.2 * f) * min(1.0, u_aspect * 0.75), ground + 0.06);
      float angle = side * (0.10 + 0.2 * f) + 0.16 * sin(u_beat * 1.5707963 + f * 2.1 + side);
      vec2 dir = vec2(sin(angle), -cos(angle));
      vec2 to = q - from;
      float along = dot(to, dir);
      float across = abs(to.x * dir.y - to.y * dir.x);
      float width = 0.005 + 0.022 * max(along, 0.0);
      float beam = exp(-(across * across) / (width * width)) * smoothstep(0.0, 0.05, along) * exp(-1.5 * along);
      vec3 tint = i % 3 == 0 ? vec3(1.0, 0.62, 0.2) : i % 3 == 1 ? vec3(0.35, 0.62, 1.0) : mix(left, right, 0.5 + 0.5 * side);
      c += tint * beam * haze * 0.75 * u_fever * u_light;
    }
  }
  o_color = vec4(sqrt(max(c, 0.0)), 1.0);
}`;

/** Puts the stretched glow and the sharp video wall together. */
const WALL = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_glow;
uniform sampler2D u_art;
uniform vec4 u_wall;
uniform vec2 u_view;
uniform float u_light;
uniform float u_beat;
uniform float u_scale;
out vec4 o_color;
void main() {
  vec3 c = texture(u_glow, vec2(v_uv.x, 1.0 - v_uv.y)).rgb;
  c *= c;
  vec2 p = (v_uv - u_wall.xy) * u_view;
  vec2 size = u_wall.zw * u_view;
  float d = min(min(p.x, p.y), min(size.x - p.x, size.y - p.y));
  if (d > -4.0 * u_scale) {
    vec2 uv = p / size;
    vec3 art = texture(u_art, clamp(uv, 0.0, 1.0)).rgb;
    art *= art;
    // Rows of LEDs, too fine to disturb the picture.
    vec2 cell = abs(fract(p / (3.0 * u_scale)) - 0.5);
    art *= 1.0 - 0.45 * smoothstep(0.28, 0.5, max(cell.x, cell.y));
    vec2 e = uv - 0.5;
    art *= 1.0 - 0.9 * dot(e, e);
    art *= u_light * (0.92 + 0.12 * exp(-3.0 * fract(u_beat)));
    c = mix(c, art + c * 0.25, clamp(d + 0.5, 0.0, 1.0));
    float frame = clamp(1.5 * u_scale - abs(d + 1.5 * u_scale), 0.0, 1.0);
    c = mix(c, vec3(0.55, 0.68, 1.0) * (0.25 + 0.3 * u_light), frame);
  }
  vec2 v = v_uv - 0.5;
  c *= 1.0 - 0.55 * dot(v, v);
  // Dither, or the dark gradients would show steps.
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o_color = vec4(sqrt(max(c, 0.0)) + grain / 255.0, 1.0);
}`;

/** People, their light sticks, and embers. All movement happens here, so a frame costs no script time. */
const CROWD_VERTEX = `#version 300 es
layout(location = 0) in vec4 a_place;  // x, depth, size, kind (0 person, 1 light stick, 2 ember)
layout(location = 1) in vec4 a_look;   // colour, phase
uniform vec2 u_view;
uniform float u_center;                // px
uniform float u_ground;                // px
uniform float u_time;
uniform float u_beat;
uniform float u_energy;
uniform float u_fever;
uniform float u_scale;
out vec2 v_at;
flat out vec4 v_look;
flat out float v_kind;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  v_kind = a_place.w;
  v_at = c;
  v_look = vec4(a_look.rgb, 1.0);
  vec2 p;
  if (v_kind > 1.5) {
    float life = fract(a_look.a + u_time * (0.025 + 0.05 * a_place.y));
    p = vec2(a_place.x + 0.02 * sin(u_time * 0.7 + a_look.a * 40.0), 1.05 - 1.1 * life) * u_view;
    p += c * a_place.z * 5.0 * u_scale;
    v_look.a = sin(life * 3.14159) * (0.25 + 0.75 * u_energy) * (1.0 + 0.8 * u_fever);
  } else {
    float k = 1.0 / (1.0 + a_place.y);
    float unit = u_view.y * k;
    float jump = abs(sin(3.14159 * (u_beat + a_look.a * 0.12)));
    vec2 foot = vec2(u_center + a_place.x * unit, u_ground + (u_view.y * 1.06 - u_ground) * k);
    foot.y -= (0.012 * jump * (0.4 + u_energy) * (1.0 + 1.4 * u_fever)) * unit;
    if (v_kind < 0.5) p = foot + (c * vec2(0.062, 0.17) + vec2(0.0, 0.08)) * a_place.z * unit;
    else {
      float a = (0.5 + 0.22 * u_fever) * sin(3.14159 * u_beat + a_look.a * 0.9) + 0.25 * (a_look.a - 0.5);
      vec2 q = c * vec2(0.022, 0.066) * a_place.z * unit + vec2(0.0, -0.07 * unit);
      p = foot + vec2(0.045 * (a_look.a > 0.5 ? 1.0 : -1.0), -0.055) * unit + mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
    }
    v_look.a = mix(1.0, 0.35, clamp(a_place.y / 5.0, 0.0, 1.0));
  }
  gl_Position = vec4(p.x / u_view.x * 2.0 - 1.0, 1.0 - p.y / u_view.y * 2.0, 0.0, 1.0);
}`;

const CROWD_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_at;
flat in vec4 v_look;
flat in float v_kind;
uniform float u_light;
uniform float u_fever;
out vec4 o_color;
void main() {
  if (v_kind < 0.5) {
    vec2 at = v_at * vec2(1.0, 2.74);
    float head = length(at - vec2(0.0, -1.94)) - 0.46;
    // Long enough to vanish behind the next row.
    vec2 q = abs(at - vec2(0.0, 1.4)) - vec2(0.55, 2.05);
    float body = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.36;
    float d = min(head, body);
    float a = clamp(0.5 - d / fwidth(d), 0.0, 1.0);
    float rim = smoothstep(-0.16, 0.0, d) * smoothstep(-0.8, -2.3, at.y);
    o_color = vec4((vec3(0.008, 0.011, 0.026) + v_look.rgb * rim * (0.12 + 0.2 * u_fever) * u_light) * a, a);
    return;
  }
  if (v_kind < 1.5) {
    vec2 q = v_at * vec2(1.0, 3.0);
    float d = length(vec2(q.x, max(abs(q.y) - 1.9, 0.0)));
    float core = smoothstep(0.34, 0.2, d);
    float glow = exp(-4.5 * d * d) * smoothstep(1.0, 0.7, max(abs(v_at.x), abs(v_at.y)));
    vec3 c = mix(v_look.rgb, vec3(1.0), 0.55 * core) * (core * 0.85 + glow * (0.5 + 0.55 * u_fever));
    o_color = vec4(c * v_look.a * (0.35 + 0.65 * u_light), core * 0.6 * v_look.a);
    return;
  }
  float d = dot(v_at, v_at);
  o_color = vec4(v_look.rgb * v_look.a * (exp(-22.0 * d) + 0.35 * exp(-5.0 * d) * (1.0 - smoothstep(0.6, 1.0, d))), 0.0);
}`;

const STICKS = [[0.35, 0.62, 1], [1, 0.68, 0.2], [0.3, 0.86, 0.75], [1, 0.42, 0.55], [0.8, 0.88, 1]] as const;

export type ArtSource = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

const uniforms = (gl: WebGL2RenderingContext, program: WebGLProgram | null): ((name: string) => WebGLUniformLocation | null) => {
  const found = new Map<string, WebGLUniformLocation | null>();
  return (name) => {
    let at = found.get(name);
    if (program === null) return null;
    if (at === undefined) found.set(name, (at = gl.getUniformLocation(program, name)));
    return at;
  };
};

/** Shaders of a place. Each may use any of the uniforms set below; what it does not have is skipped. */
export interface SceneDef {
  /** Soft light, drawn small into `u_glow`; null when it has none. */
  glow: string | null;
  /** The whole picture. */
  sharp: string;
  /** What moves in front of it, as instances of CROWD_FLOATS each. */
  vertex: string | null;
  fragment: string | null;
  actors: (() => Float32Array) | null;
}

export const CONCERT: SceneDef = { glow: GLOW, sharp: WALL, vertex: CROWD_VERTEX, fragment: CROWD_FRAGMENT, actors: crowdData };

/** The place behind the highway: at most two full-screen passes and one static instanced draw. */
export class Scenery {
  /** 0 = lights out, 1 = full. */
  light = 0.7;
  /** 0 to 1: a long combo makes everything brighter and the crowd livelier. */
  fever = 0;
  crowd = true;
  /** How much the player's own picture is darkened. */
  dim = 0.5;

  private readonly gl: WebGL2RenderingContext;
  private readonly glow: WebGLProgram | null;
  private readonly wall: WebGLProgram;
  private readonly people: WebGLProgram | null;
  private readonly glowAt;
  private readonly wallAt;
  private readonly peopleAt;
  private readonly art: WebGLTexture;
  private readonly target: WebGLTexture;
  private readonly frame: WebGLFramebuffer;
  private readonly none: WebGLVertexArrayObject;
  private readonly array: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly count: number;
  private glowW = 0;
  private glowH = 0;

  constructor(gl: WebGL2RenderingContext, scene: SceneDef = CONCERT) {
    this.gl = gl;
    this.glow = scene.glow ? buildProgram(gl, SCREEN_VERTEX, scene.glow) : null;
    this.wall = buildProgram(gl, SCREEN_VERTEX, scene.sharp);
    this.people = scene.vertex && scene.fragment ? buildProgram(gl, scene.vertex, scene.fragment) : null;
    this.glowAt = uniforms(gl, this.glow);
    this.wallAt = uniforms(gl, this.wall);
    this.peopleAt = uniforms(gl, this.people);
    gl.useProgram(this.wall);
    gl.uniform1i(this.wallAt('u_art'), 0);
    gl.uniform1i(this.wallAt('u_glow'), 1);

    this.art = this.texture(gl.LINEAR_MIPMAP_LINEAR);
    this.setArt(null);
    this.target = this.texture(gl.LINEAR);
    this.frame = gl.createFramebuffer();
    this.none = gl.createVertexArray();

    const data = scene.actors?.() ?? new Float32Array(CROWD_FLOATS);
    this.count = data.length / CROWD_FLOATS;
    this.array = gl.createVertexArray();
    this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (let a = 0; a < 2; a++) {
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 4, gl.FLOAT, false, CROWD_FLOATS * 4, a * 16);
      gl.vertexAttribDivisor(a, 1);
    }
  }

  setArt(source: ArtSource | null): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.art);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([38, 62, 122, 255]));
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** The player's colours, as a table in the order of C. */
  setColors(table: Float32Array): void {
    const { gl } = this;
    for (const [program, at] of [[this.glow, this.glowAt], [this.wall, this.wallAt], [this.people, this.peopleAt]] as const) {
      if (!program) continue;
      gl.useProgram(program);
      for (const [name, color] of [['u_outer', C.Lane], ['u_inner', C.Lane + 1], ['u_floor', C.Highway]] as const) gl.uniform3fv(at(name), table, color * 3, 3);
    }
  }

  resize(l: StageLayout): void {
    const { gl } = this;
    const h = Math.min(GLOW_HEIGHT, l.height);
    const w = Math.max(1, Math.round((h * l.width) / l.height));
    const [x, y, ww, wh] = l.wall;
    if (w !== this.glowW || h !== this.glowH) {
      this.glowW = w;
      this.glowH = h;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.target);
      // Ten bits per channel: eight would band in the dark.
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, w, h, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.target, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    const rect = [x / l.width, y / l.height, ww / l.width, wh / l.height] as const;
    if (this.glow) {
      gl.useProgram(this.glow);
      gl.uniform4f(this.glowAt('u_wall'), ...rect);
      gl.uniform1f(this.glowAt('u_center'), l.cx / l.width);
      gl.uniform1f(this.glowAt('u_aspect'), l.width / l.height);
    }
    gl.useProgram(this.wall);
    gl.uniform1f(this.wallAt('u_center'), l.cx / l.width);
    gl.uniform1f(this.wallAt('u_aspect'), l.width / l.height);
    gl.uniform4f(this.wallAt('u_wall'), ...rect);
    gl.uniform2f(this.wallAt('u_view'), l.width, l.height);
    gl.uniform1f(this.wallAt('u_scale'), l.scale);
    if (!this.people) return;
    gl.useProgram(this.people);
    gl.uniform2f(this.peopleAt('u_view'), l.width, l.height);
    gl.uniform1f(this.peopleAt('u_center'), l.cx);
    gl.uniform1f(this.peopleAt('u_ground'), y + wh * 1.06);
    gl.uniform1f(this.peopleAt('u_scale'), l.scale);
  }

  /** `beat` counts beats and never jumps; `energy` is the loudness of the song right now. */
  draw(seconds: number, beat: number, energy: number, width: number, height: number): void {
    const { gl, light } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.art);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.target);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.none);

    if (this.glow) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
      gl.viewport(0, 0, this.glowW, this.glowH);
      gl.useProgram(this.glow);
      gl.uniform1f(this.glowAt('u_time'), seconds);
      gl.uniform1f(this.glowAt('u_beat'), beat);
      gl.uniform1f(this.glowAt('u_energy'), energy);
      gl.uniform1f(this.glowAt('u_light'), light);
      gl.uniform1f(this.glowAt('u_fever'), this.fever);
      // Rendering into a texture that is bound for sampling elsewhere is fine, sampling it here is not.
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.bindTexture(gl.TEXTURE_2D, this.target);
    }
    gl.useProgram(this.wall);
    gl.uniform1f(this.wallAt('u_beat'), beat);
    gl.uniform1f(this.wallAt('u_light'), light);
    gl.uniform1f(this.wallAt('u_energy'), energy);
    gl.uniform1f(this.wallAt('u_fever'), this.fever);
    gl.uniform1f(this.wallAt('u_dim'), this.dim);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.enable(gl.BLEND);
    if (!this.crowd || !this.people) return;
    gl.useProgram(this.people);
    gl.uniform1f(this.peopleAt('u_time'), seconds);
    gl.uniform1f(this.peopleAt('u_beat'), beat);
    gl.uniform1f(this.peopleAt('u_energy'), energy);
    gl.uniform1f(this.peopleAt('u_light'), light);
    gl.uniform1f(this.peopleAt('u_fever'), this.fever);
    gl.bindVertexArray(this.array);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
  }

  destroy(): void {
    const { gl } = this;
    for (const p of [this.glow, this.wall, this.people]) gl.deleteProgram(p);
    gl.deleteTexture(this.art);
    gl.deleteTexture(this.target);
    gl.deleteFramebuffer(this.frame);
    gl.deleteVertexArray(this.none);
    gl.deleteVertexArray(this.array);
    gl.deleteBuffer(this.buffer);
  }

  private texture(min: number): WebGLTexture {
    const { gl } = this;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
}

/** What a scene has to compile. */
export const sceneSources = (scene: SceneDef): [vertex: string, fragment: string][] => [
  ...(scene.glow ? [[SCREEN_VERTEX, scene.glow] as [string, string]] : []),
  [SCREEN_VERTEX, scene.sharp],
  ...(scene.vertex && scene.fragment ? [[scene.vertex, scene.fragment] as [string, string]] : []),
];

/** Back row first, so that nearer people cover those behind them. */
function crowdData(): Float32Array {
  let seed = 7;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: number[] = [];
  const people = Array.from({ length: PEOPLE }, () => {
    const depth = 5 * rnd() ** 1.25;
    // Wider in the distance, where the picture shows more of the floor.
    return { x: (rnd() * 2 - 1) * (1 + depth) * 1.05, depth };
  }).sort((a, b) => b.depth - a.depth);
  for (const { x, depth } of people) {
    const [r, g, b] = STICKS[Math.floor(rnd() * STICKS.length)];
    const phase = rnd();
    out.push(x, depth, 0.85 + 0.3 * rnd(), 0, r, g, b, phase);
    if (rnd() < 0.72) out.push(x, depth, 0.85 + 0.3 * rnd(), 1, r, g, b, phase);
  }
  for (let i = 0; i < EMBERS; i++) {
    const [r, g, b] = STICKS[i % 3 === 0 ? 1 : i % 3 === 1 ? 0 : 4];
    out.push(rnd(), rnd(), 0.5 + rnd(), 2, r, g, b, rnd());
  }
  return new Float32Array(out);
}
