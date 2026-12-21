// Real-time WebGL2 Normal-Mapped Arena Lighting Layer for AETHER VANGUARD / STRATOS DUEL
// Implements Kevin Ngo's Chapter 8 ("Ask for a normal map"):
// Dynamic battle point lights (lasers, rail beams, EMPs, sonic waves, thrusters, explosions,
// charged pylons, storm strikes) illuminate the painted stratospheric sky-citadel surface
// using tangent-space normal mapping + Blinn-Phong specular highlights.
// Automatically falls back to null (triggering GameRenderer's procedural Canvas2D deck)
// if WebGL2 or textures are unavailable.

import { ARENA_W, ARENA_H } from '../shared/constants.js';

export const MAX_DYNAMIC_LIGHTS = 32;

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

const vec2 POSITIONS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);

const vec2 UVS[4] = vec2[4](
  vec2(0.0, 0.0),
  vec2(1.0, 0.0),
  vec2(0.0, 1.0),
  vec2(1.0, 1.0)
);

out vec2 vUv;

void main() {
  vUv = UVS[gl_VertexID];
  gl_Position = vec4(POSITIONS[gl_VertexID], 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

#define MAX_LIGHTS 32

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uDiffuse;
uniform sampler2D uNormal;
uniform vec2 uResolution;
uniform float uStormIntensity;
uniform float uTime;
uniform int uLightCount;
uniform vec4 uLightPosRad[MAX_LIGHTS];   // xy = arena px, z = height px, w = radius px
uniform vec4 uLightColorInt[MAX_LIGHTS]; // rgb = 0..1 color, w = intensity

// Soft cinematic highlight compression so overlapping rail-beams & explosions stay vivid
vec3 softToneMap(vec3 col) {
  return col / (vec3(1.0) + col * 0.24);
}

void main() {
  vec4 diffSample = texture(uDiffuse, vUv);
  vec3 albedo = diffSample.rgb;

  // Tangent-space normal map unpacked to [-1, 1]
  vec3 rawN = texture(uNormal, vUv).xyz * 2.0 - 1.0;
  // Boost subtle relief slightly while keeping unit length
  vec3 N = normalize(vec3(rawN.xy * 1.15, max(rawN.z, 0.15)));

  // Convert UV to arena pixel space (0,0 top-left -> 1600,1000 bottom-right)
  vec2 fragPos = vec2(vUv.x * uResolution.x, (1.0 - vUv.y) * uResolution.y);
  vec2 center = uResolution * 0.5;
  vec2 toCenter = fragPos - center;
  float distFromCenter = length(toCenter);

  // Subtle perspective view direction from high orbital camera
  vec3 V = normalize(vec3(-toCenter.x * 0.18, toCenter.y * 0.18, 720.0));

  // Estimate surface gloss/metallicity from luminance, saturation & normal relief
  float luma = dot(albedo, vec3(0.299, 0.587, 0.114));
  float maxC = max(albedo.r, max(albedo.g, albedo.b));
  float minC = min(albedo.r, min(albedo.g, albedo.b));
  float sat = maxC - minC;
  float relief = length(N.xy);
  float metallicMask = clamp(0.28 + luma * 0.65 + relief * 0.55, 0.2, 1.0);
  float shininess = mix(20.0, 58.0, metallicMask);

  // Preserve self-illuminated painted cyan/amber/violet energy conduits on the diffuse map
  float emissiveMask = smoothstep(0.55, 0.92, maxC) * smoothstep(0.18, 0.55, sat);

  // Dynamic twilight -> charged tempest ambient lighting
  vec3 twilightAmbient = vec3(0.36, 0.42, 0.60);
  vec3 tempestAmbient = vec3(0.46, 0.31, 0.62);
  vec3 ambientTint = mix(twilightAmbient, tempestAmbient, clamp(uStormIntensity, 0.0, 1.0));

  // Stratospheric moonlight / aurora directional key so normal-map bevels pop even at rest
  vec3 keyDir = normalize(vec3(-0.34, 0.44, 0.83));
  float keyDiff = max(dot(N, keyDir), 0.0);
  vec3 keyHalf = normalize(keyDir + V);
  float keySpec = pow(max(dot(N, keyHalf), 0.0), 36.0) * metallicMask;
  vec3 keyColor = mix(vec3(0.42, 0.58, 0.85), vec3(0.68, 0.42, 0.92), uStormIntensity);

  // Secondary rim aurora fill from opposite horizon
  vec3 rimDir = normalize(vec3(0.48, -0.36, 0.80));
  float rimDiff = max(dot(N, rimDir), 0.0);
  vec3 rimColor = mix(vec3(0.18, 0.42, 0.55), vec3(0.52, 0.22, 0.48), uStormIntensity);

  vec3 totalDiffuse = ambientTint + keyColor * (keyDiff * 0.52) + rimColor * (rimDiff * 0.28);
  vec3 totalSpecular = keyColor * (keySpec * 0.30);

  // Subtle pulsing specular sheen along the orbital citadel's concentric metallic rings
  // Matches DECK_RINGS in arenaPlan.js (radii 420, 230, 88)
  float ring420 = exp(-pow((distFromCenter - 420.0) / 14.0, 2.0));
  float ring230 = exp(-pow((distFromCenter - 230.0) / 12.0, 2.0));
  float ring88  = exp(-pow((distFromCenter - 88.0) / 10.0, 2.0));
  float ringBand = max(ring420, max(ring230, ring88));
  float angle = atan(toCenter.y, toCenter.x);
  float sweep = 0.5 + 0.5 * sin(angle * 3.0 - uTime * 2.1 + distFromCenter * 0.015);
  float pulse = 0.5 + 0.5 * sin(uTime * 2.8 - distFromCenter * 0.012);
  vec3 ringTint = mix(vec3(0.0, 0.90, 1.0), vec3(0.75, 0.42, 1.0), uStormIntensity * 0.7 + 0.3 * pulse);
  totalSpecular += ringTint * ringBand * (0.14 + 0.26 * sweep * pulse) * (0.55 + 0.45 * metallicMask);

  // Accumulate up to 32 real-time dynamic battle point lights
  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (i >= uLightCount) break;

    vec4 pr = uLightPosRad[i];
    vec4 ci = uLightColorInt[i];
    float radius = max(pr.w, 1.0);

    // Arena Y increases downward while OpenGL normal map +Y points upward
    vec2 delta2D = vec2(pr.x - fragPos.x, -(pr.y - fragPos.y));
    float dist2D = length(delta2D);
    if (dist2D >= radius) continue;

    float zHeight = max(pr.z, 18.0);
    vec3 Lvec = vec3(delta2D, zHeight);
    float dist3D = length(Lvec);
    vec3 L = Lvec / max(dist3D, 0.001);

    // Smooth radial attenuation with crisp near-core punch
    float normD = clamp(1.0 - dist2D / radius, 0.0, 1.0);
    float att = normD * normD * (1.35 / (1.0 + 0.000014 * dist2D * dist2D));
    float strength = ci.w * att;

    // Tangent-space normal diffuse with subtle metallic wrap
    float rawNdotL = dot(N, L);
    float diff = max(rawNdotL, 0.0) + max(rawNdotL * 0.5 + 0.5, 0.0) * 0.14;

    // Blinn-Phong specular highlight
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), shininess) * metallicMask;

    totalDiffuse += ci.rgb * (diff * strength * 1.18);
    totalSpecular += ci.rgb * (spec * strength * 1.05);
  }

  // Combine lit albedo, specular glints, and self-emissive painted conduits
  vec3 lit = albedo * totalDiffuse + totalSpecular + albedo * emissiveMask * (0.58 + 0.18 * pulse);
  lit = softToneMap(lit);

  // Subtle atmospheric depth tint near outer arena edges
  float edgeVig = smoothstep(0.45, 1.05, length((vUv - 0.5) * vec2(1.15, 1.0)));
  vec3 stormFog = mix(vec3(0.05, 0.08, 0.19), vec3(0.16, 0.06, 0.25), uStormIntensity);
  lit = mix(lit, lit * 0.88 + stormFog * 0.16, edgeVig * 0.42);

  fragColor = vec4(lit, diffSample.a);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[WebGLLightingLayer] Shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) return null;

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn('[WebGLLightingLayer] Program link error:', gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

// Parse hex string (#RRGGBB or #RGB) into normalized [r, g, b]
function hexToRgb01(hex) {
  if (typeof hex !== 'string') return [1, 1, 1];
  let clean = hex.trim();
  if (clean.startsWith('#')) clean = clean.slice(1);
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return [r, g, b];
  }
  return [1, 1, 1];
}

// Generate a fallback tangent-space normal map via Sobel gradients if arena-normal.png is missing
function synthesizeNormalCanvasFromDiffuse(img) {
  const w = Math.min(img.naturalWidth || ARENA_W, 800);
  const h = Math.min(img.naturalHeight || ARENA_H, 500);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, w, h);
  let src;
  try {
    src = ctx.getImageData(0, 0, w, h);
  } catch {
    return null;
  }

  const data = src.data;
  const luma = new Float32Array(w * h);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) / 255;
  }

  const out = ctx.createImageData(w, h);
  const od = out.data;
  const strength = 2.2;

  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;

      const tl = luma[ym * w + xm];
      const t = luma[ym * w + x];
      const tr = luma[ym * w + xp];
      const l = luma[y * w + xm];
      const r = luma[y * w + xp];
      const bl = luma[yp * w + xm];
      const b = luma[yp * w + x];
      const br = luma[yp * w + xp];

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      od[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      od[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      od[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      od[idx + 3] = 255;
    }
  }

  ctx.putImageData(out, 0, 0);
  return c;
}

export class WebGLLightingLayer {
  constructor(options = {}) {
    const {
      width = ARENA_W,
      height = ARENA_H,
      diffuseUrl = 'assets/arena-diffuse.png',
      normalUrl = 'assets/arena-normal.png',
    } = options;

    this.width = width;
    this.height = height;
    this.diffuseUrl = diffuseUrl;
    this.normalUrl = normalUrl;

    this.canvas = null;
    this.gl = null;
    this.program = null;
    this.vao = null;
    this.diffuseTex = null;
    this.normalTex = null;
    this.uniforms = null;

    this.diffuseLoaded = false;
    this.normalLoaded = false;
    this.normalFailed = false;
    this.fallbackMode = false;
    this.contextLost = false;

    // Pre-allocated uniform arrays to avoid per-frame allocations
    this._posRadBuf = new Float32Array(MAX_DYNAMIC_LIGHTS * 4);
    this._colorIntBuf = new Float32Array(MAX_DYNAMIC_LIGHTS * 4);

    this._initWebGL();
    if (!this.fallbackMode) {
      this._loadTextures();
    }
  }

  _initWebGL() {
    if (typeof document === 'undefined') {
      this.fallbackMode = true;
      return;
    }

    try {
      this.canvas = document.createElement('canvas');
      this.canvas.width = this.width;
      this.canvas.height = this.height;

      const gl = this.canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        powerPreference: 'high-performance',
      });

      if (!gl) {
        this.fallbackMode = true;
        return;
      }

      this.gl = gl;
      this.canvas.addEventListener(
        'webglcontextlost',
        (e) => {
          e.preventDefault();
          this.contextLost = true;
          this.fallbackMode = true;
        },
        false
      );

      this.program = createProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
      if (!this.program) {
        this.fallbackMode = true;
        return;
      }

      this.vao = gl.createVertexArray();
      this.diffuseTex = this._createDefaultTexture(gl, [16, 20, 44, 255]);
      this.normalTex = this._createDefaultTexture(gl, [128, 128, 255, 255]);

      this.uniforms = {
        uDiffuse: gl.getUniformLocation(this.program, 'uDiffuse'),
        uNormal: gl.getUniformLocation(this.program, 'uNormal'),
        uResolution: gl.getUniformLocation(this.program, 'uResolution'),
        uStormIntensity: gl.getUniformLocation(this.program, 'uStormIntensity'),
        uTime: gl.getUniformLocation(this.program, 'uTime'),
        uLightCount: gl.getUniformLocation(this.program, 'uLightCount'),
        uLightPosRad: gl.getUniformLocation(this.program, 'uLightPosRad[0]'),
        uLightColorInt: gl.getUniformLocation(this.program, 'uLightColorInt[0]'),
      };

      gl.viewport(0, 0, this.width, this.height);
    } catch (err) {
      console.warn('[WebGLLightingLayer] Init failed, falling back to Canvas2D:', err);
      this.fallbackMode = true;
    }
  }

  _createDefaultTexture(gl, rgbaBytes) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(rgbaBytes)
    );
    return tex;
  }

  _uploadImageTexture(tex, imageSource) {
    const gl = this.gl;
    if (!gl || this.contextLost) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imageSource);
  }

  _loadTextures() {
    let diffuseImage = null;

    const diffImg = new Image();
    diffImg.crossOrigin = 'anonymous';
    diffImg.onload = () => {
      if (this.fallbackMode || this.contextLost) return;
      if (diffImg.naturalWidth > 0 && diffImg.naturalHeight > 0) {
        diffuseImage = diffImg;
        this._uploadImageTexture(this.diffuseTex, diffImg);
        this.diffuseLoaded = true;

        // If normal map already failed, synthesize a Sobel normal map from diffuse!
        if (this.normalFailed && !this.normalLoaded) {
          const synth = synthesizeNormalCanvasFromDiffuse(diffImg);
          if (synth) {
            this._uploadImageTexture(this.normalTex, synth);
            this.normalLoaded = true;
          }
        }
      }
    };
    diffImg.onerror = () => {
      // Missing diffuse map -> stay cleanly in Canvas2D fallback mode
      this.diffuseLoaded = false;
      this.fallbackMode = true;
    };
    diffImg.src = this.diffuseUrl;

    const normImg = new Image();
    normImg.crossOrigin = 'anonymous';
    normImg.onload = () => {
      if (this.fallbackMode || this.contextLost) return;
      if (normImg.naturalWidth > 0 && normImg.naturalHeight > 0) {
        this._uploadImageTexture(this.normalTex, normImg);
        this.normalLoaded = true;
      }
    };
    normImg.onerror = () => {
      this.normalFailed = true;
      if (diffuseImage && !this.fallbackMode && !this.contextLost) {
        const synth = synthesizeNormalCanvasFromDiffuse(diffuseImage);
        if (synth) {
          this._uploadImageTexture(this.normalTex, synth);
          this.normalLoaded = true;
        }
      }
    };
    normImg.src = this.normalUrl;
  }

  isReady() {
    return !this.fallbackMode && !this.contextLost && this.diffuseLoaded && this.gl !== null;
  }

  /**
   * Render the normal-mapped lit arena into the internal WebGL2 canvas.
   * @param {Array<{x:number,y:number,z?:number,r?:number,g?:number,b?:number,color?:string,intensity?:number,radius?:number}>} lights
   * @param {number} stormIntensity - 0..1 storm escalation factor
   * @param {number} time - elapsed time in seconds
   * @returns {HTMLCanvasElement|null} WebGL canvas when ready, or null for Canvas2D fallback
   */
  render(lights = [], stormIntensity = 0, time = 0) {
    if (!this.isReady()) return null;

    const gl = this.gl;
    const count = Math.min(lights ? lights.length : 0, MAX_DYNAMIC_LIGHTS);

    for (let i = 0; i < count; i++) {
      const l = lights[i];
      const base = i * 4;
      this._posRadBuf[base] = l.x ?? ARENA_W * 0.5;
      this._posRadBuf[base + 1] = l.y ?? ARENA_H * 0.5;
      this._posRadBuf[base + 2] = l.z ?? 75;
      this._posRadBuf[base + 3] = l.radius ?? 220;

      let r = l.r;
      let g = l.g;
      let b = l.b;
      if (r === undefined || g === undefined || b === undefined) {
        const parsed = hexToRgb01(l.color || '#00F0FF');
        r = parsed[0];
        g = parsed[1];
        b = parsed[2];
      }
      this._colorIntBuf[base] = r;
      this._colorIntBuf[base + 1] = g;
      this._colorIntBuf[base + 2] = b;
      this._colorIntBuf[base + 3] = l.intensity ?? 1.0;
    }

    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.diffuseTex);
    gl.uniform1i(this.uniforms.uDiffuse, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.normalTex);
    gl.uniform1i(this.uniforms.uNormal, 1);

    gl.uniform2f(this.uniforms.uResolution, ARENA_W, ARENA_H);
    gl.uniform1f(this.uniforms.uStormIntensity, Math.max(0, Math.min(1, stormIntensity || 0)));
    gl.uniform1f(this.uniforms.uTime, time || 0);
    gl.uniform1i(this.uniforms.uLightCount, count);

    if (count > 0) {
      gl.uniform4fv(this.uniforms.uLightPosRad, this._posRadBuf);
      gl.uniform4fv(this.uniforms.uLightColorInt, this._colorIntBuf);
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);

    return this.canvas;
  }

  destroy() {
    const gl = this.gl;
    if (!gl) return;
    if (this.diffuseTex) gl.deleteTexture(this.diffuseTex);
    if (this.normalTex) gl.deleteTexture(this.normalTex);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.program) gl.deleteProgram(this.program);
    this.gl = null;
    this.fallbackMode = true;
  }
}
