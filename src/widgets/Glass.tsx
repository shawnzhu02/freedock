import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { profile, shadeFor } from "../lib/contrast";
import { isDock } from "../lib/active";
import { onDprChange } from "../lib/dpr";
import { GLASS_STYLES, styleDef, tintOf, type GlassLook } from "../lib/styles";

export { GLASS_STYLES };

type Geometry = { mon_w: number; mon_h: number; left: number; top: number; width: number; height: number };
type Wallpaper = { data: string | null; fit: string };
/** A live grab of the screen around the dock (glass.rs): where it sits on the monitor, and its pixels. */
type Live = { x0: number; y0: number; coverW: number; coverH: number };

const FITS: Record<string, number> = { fill: 0, fit: 1, stretch: 2, center: 3, tile: 4, span: 0 };

const VERT = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

// How the glass is drawn, in four steps (the way a compositor does it, which is why it is smooth):
//   1. FETCH   what is behind the window (the live screen, the wallpaper, or a picture of the user's own), a little
//              past its edges, into a small off-screen picture. The stronger the blur, the smaller the picture.
//   2. BLUR    it across, then
//   3. BLUR    it down: a true Gaussian blur, with no ring of dots however strong it is.
//   4. LENS    bends that picture at the rounded edges like a thick slab (a convex rim, as on a real lens), splits the
//              colours a little where it bends most, tints it, and lights it: a thin bright rim that is strongest where it
//              faces the light (upper left) and again on the opposite corner, a soft sheen across the top and a shade
//              along the bottom. A last touch of noise hides the steps of 8-bit colour, so gradients never band.
// Every strength is a setting (Settings > Look > Glass). Drawn only when something changes.
const COMMON = `
precision highp float;
uniform sampler2D img;
uniform vec2 res, win0, winSize, mon, imgSize, cap0, capSize;
uniform int fit, src;
uniform float pad;
vec2 uvAt(vec2 s) {
  if (src == 1) return (s - cap0) / capSize;
  if (src == 2) {
    // The user's picture covers the window itself, cropped to fill it.
    float k = max(winSize.x / imgSize.x, winSize.y / imgSize.y);
    vec2 size = imgSize * k;
    return (s - win0 - (winSize - size) * 0.5) / size;
  }
  if (fit == 2) return s / mon;
  if (fit == 4) return fract(s / imgSize);
  float k = fit == 3 ? 1.0 : (fit == 1 ? min(mon.x / imgSize.x, mon.y / imgSize.y) : max(mon.x / imgSize.x, mon.y / imgSize.y));
  vec2 size = imgSize * k;
  return (s - (mon - size) * 0.5) / size;
}
vec3 tap(vec2 s) {
  vec2 uv = uvAt(s);
  if (src != 0) return texture2D(img, clamp(uv, 0.0, 1.0)).rgb;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  return texture2D(img, uv).rgb;
}`;

// Step 1. `out` is this picture's size; it covers the canvas plus `pad` on every side.
const FETCH = `${COMMON}
uniform vec2 outSize;
void main() {
  vec2 q = gl_FragCoord.xy / outSize;
  vec2 full = res + 2.0 * pad;
  vec2 frag = vec2(q.x, 1.0 - q.y) * full - pad;
  vec2 scale = winSize / res;
  // Four taps spread over the area this pixel stands for, so shrinking never skips pixels (no shimmer).
  vec2 o = 0.25 * full / outSize;
  vec3 c = tap(win0 + (frag + vec2(-o.x, -o.y)) * scale) + tap(win0 + (frag + vec2(o.x, -o.y)) * scale)
         + tap(win0 + (frag + vec2(-o.x, o.y)) * scale) + tap(win0 + (frag + vec2(o.x, o.y)) * scale);
  gl_FragColor = vec4(c * 0.25, 1.0);
}`;

// Steps 2 and 3: one direction of a Gaussian blur, `sigma` in this picture's pixels.
const BLUR = `
precision highp float;
uniform sampler2D img;
uniform vec2 outSize, dir;
uniform float sigma;
void main() {
  vec2 uv = gl_FragCoord.xy / outSize;
  if (sigma < 0.05) { gl_FragColor = texture2D(img, uv); return; }
  vec3 c = vec3(0.0);
  float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float f = float(i);
    float w = exp(-f * f / (2.0 * sigma * sigma));
    c += texture2D(img, uv + dir * f / outSize).rgb * w;
    total += w;
  }
  gl_FragColor = vec4(c / total, 1.0);
}`;

// Step 4.
const LENS = `
precision highp float;
uniform sampler2D img;
uniform vec2 res;
uniform float radius, band, px, pad, refraction, dispersion, saturation, shine, frost, scatter;
uniform vec4 tint;

// The same grain at a pixel every time it is drawn, so it never shimmers.
float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float sdRound(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
// The blurred backdrop at a place on the canvas (it reaches 'pad' past the edges).
vec3 behind(vec2 at) {
  vec2 uv = (at + pad) / (res + 2.0 * pad);
  return texture2D(img, vec2(uv.x, 1.0 - uv.y)).rgb;
}
void main() {
  vec2 frag = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  vec2 c = res * 0.5, p = frag - c;
  float d = sdRound(p, c, radius);
  vec2 e = vec2(1.0, 0.0);
  vec2 n = normalize(vec2(sdRound(p + e.xy, c, radius) - sdRound(p - e.xy, c, radius),
                          sdRound(p + e.yx, c, radius) - sdRound(p - e.yx, c, radius)) + 1e-5);
  // t: 0 in the flat middle, 1 at the rim. The rim is a quarter circle in section, like the edge of a lens: flat where
  // it meets the middle (no crease there) and steep at the very edge, where it pulls in what is outside the window.
  float t = clamp(1.0 + d / band, 0.0, 1.0);
  float curve = 1.0 - sqrt(max(1.0 - t * t, 0.0));
  float bend = curve * band * 1.25 * refraction;
  // Frost scatters: each pixel looks a little to one side of its own, the fine sparkle of sandblasted glass.
  float g = grain(gl_FragCoord.xy);
  float a = g * 6.2832;
  vec2 off = vec2(cos(a), sin(a)) * scatter * (0.4 + 0.6 * grain(gl_FragCoord.yx + 3.0));
  vec2 at = frag - n * bend + off;
  vec3 col = behind(at);
  // Chromatic split near the rim: red bends a little less, blue a little more.
  float split = min(pow(t, 3.0) * dispersion, 1.0);
  float wide = 0.16 * min(dispersion / 0.55, 2.0);
  col.r = mix(col.r, behind(frag - n * bend * (1.0 - wide) + off).r, split);
  col.b = mix(col.b, behind(frag - n * bend * (1.0 + wide) + off).b, split);
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(l), col, saturation);
  col = mix(col, tint.rgb, tint.a);
  col += (grain(gl_FragCoord.xy + 17.0) - 0.5) * frost * 0.07;
  // Light from the upper left. The rim is a thin bright line: strongest where it faces the light, strong again on the
  // opposite corner (light that crossed the slab and comes back out), faint in between.
  vec2 sun = normalize(vec2(-0.55, -0.83));
  float facing = clamp(dot(n, sun), 0.0, 1.0), away = clamp(dot(n, -sun), 0.0, 1.0);
  float up = clamp(-n.y, 0.0, 1.0), down = clamp(n.y, 0.0, 1.0);
  float line = smoothstep(1.4 * px, 0.0, abs(d + 0.9 * px));
  col += line * (0.07 + 0.16 * up + 0.5 * pow(facing, 2.5) + 0.3 * pow(away, 3.5)) * shine;
  // Inside the rim the light spreads: a glow under the lit edge, and a little of it on the far side.
  col += pow(t, 3.0) * (0.13 * pow(facing, 1.5) + 0.05 * up + 0.07 * pow(away, 3.0)) * shine;
  // A soft sheen across the top of the flat part, and a shade where the slab turns away along the bottom.
  col += pow(clamp(1.0 - frag.y / res.y, 0.0, 1.0), 5.0) * 0.045 * shine;
  col *= 1.0 - pow(t, 2.5) * down * 0.15 * min(shine, 1.5);
  // Half a step of noise: 8-bit colour can't show a smooth dark gradient without bands otherwise.
  col += (grain(gl_FragCoord.xy + 71.0) - 0.5) / 255.0;
  float alpha = smoothstep(0.8, -0.8, d);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}`;

function program(gl: WebGLRenderingContext, frag: string) {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
    return s;
  };
  const pr = gl.createProgram()!;
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, frag));
  // The one quad every step draws: the same attribute slot in each program.
  gl.bindAttribLocation(pr, 0, "p");
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || "link");
  // Looked up once: asking the driver for each name on every draw showed up while a slider moved.
  const at: Record<string, WebGLUniformLocation | null> = {};
  return { pr, u: (n: string) => (n in at ? at[n] : (at[n] = gl.getUniformLocation(pr, n))) };
}

/** An off-screen picture a step draws into and the next one reads. */
function target(gl: WebGLRenderingContext) {
  const tex = gl.createTexture();
  const fb = gl.createFramebuffer();
  let w = 0, h = 0;
  return {
    tex,
    fb,
    size(nw: number, nh: number) {
      if (nw === w && nh === h) return;
      w = nw;
      h = nh;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      texParams(gl);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    free() {
      gl.deleteTexture(tex);
      gl.deleteFramebuffer(fb);
    },
  };
}

function texParams(gl: WebGLRenderingContext) {
  // Any size of image: clamp and linear filtering only (no mipmaps).
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
}

/** The liquid glass behind the dock's tiles (or behind the settings panel or the agents' popup, by
 *  `window` label). Calls `onReady(false)` if WebGL is missing, or there is neither a live picture nor
 *  a wallpaper to show. */
export default function Glass({ style, radius, tint, blur, glass, live, onReady, onLuma, autoShade = false, window: label = "dock" }: {
  style: string;
  radius: number;
  /** The Glass settings (`glassLook(settings)`). */
  glass: GlassLook;
  /** 0 to 1; 0.5 is the style's own tint. */
  tint: number;
  blur: number;
  /** Show the live screen behind the dock (falls back to the wallpaper until a frame arrives). */
  live: boolean;
  onReady: (ok: boolean) => void;
  /** Gets how bright the drawn glass is, in buckets along its long side (left to right, or top to
   *  bottom), so text over light glass can switch to dark ink. Sent at most 4 times a second. */
  onLuma?: (buckets: number[]) => void;
  /** Darken the glass by itself over a bright backdrop, for cards whose text is always white. */
  autoShade?: boolean;
  /** Which window this glass sits in: a dock ("dock", or "dock-DISPLAY2" on another monitor), "settings" or "ask". */
  window?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  // The look is read at draw time, so dragging a Tint or Blur slider only redraws; rebuilding the GL
  // program and textures (and re-reading the wallpaper) on every step piled up GPU memory.
  const look = useRef({ style, radius, tint, blur, glass });
  look.current = { style, radius, tint, blur, glass };
  const redraw = useRef<() => void>(() => {});
  const lumaTo = useRef(onLuma);
  lumaTo.current = onLuma;
  const shading = useRef(autoShade);
  shading.current = autoShade;
  const glassKey = JSON.stringify(glass);
  useEffect(() => redraw.current(), [style, radius, tint, blur, glassKey]);
  const reloadPic = useRef<(name: string) => void>(() => {});
  useEffect(() => reloadPic.current(glass.image), [glass.image]);
  useEffect(() => {
    const canvas = ref.current!;
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) return onReady(false);
    let fetch: ReturnType<typeof program>, blurP: ReturnType<typeof program>, lens: ReturnType<typeof program>;
    try {
      fetch = program(gl, FETCH);
      blurP = program(gl, BLUR);
      lens = program(gl, LENS);
    } catch (e) {
      console.error(e);
      return onReady(false);
    }
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const wallTex = gl.createTexture();
    const liveTex = gl.createTexture();
    const picTex = gl.createTexture();
    const stepA = target(gl), stepB = target(gl);
    let img: HTMLImageElement | null = null;
    /** The user's own picture (Settings > Look > Background picture), when one is set and loaded. */
    let pic: HTMLImageElement | null = null;
    let fit = 0;
    let geo: Geometry | null = null;
    let frame: Live | null = null;
    let disposed = false;

    const draw = () => {
      if (disposed || !geo || (!img && !frame && !pic)) return;
      const { style, radius, tint, blur, glass } = look.current;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const def = styleDef(style);
      // Blur is in CSS px; the canvas is in physical px, so the same setting looks the same on a
      // monitor at 100% and one at 150%. As a Gaussian, half the old disc's radius looks as soft.
      const frost = Math.min(1, glass.frost + (def.frost ?? 0));
      const sigma = blur * (def.blur ?? 1) * dpr * 0.5 * (1 + frost * 0.4);
      const band = Math.min(Math.min(w, h) * 0.45, glass.depth * dpr);
      // How far past the canvas the backdrop is fetched: as far as the rim can reach, plus room for the blur.
      const pad = Math.ceil(band * 1.25 * Math.max(glass.refraction, 0) * 1.35 + Math.min(2 * sigma, 48 * dpr) + 4);
      // The stronger the blur, the smaller the off-screen picture: the blur is as wide for a fraction of the work.
      const k = Math.max(1 / 12, Math.min(1, 3 / Math.max(sigma, 0.001)));
      const ow = Math.max(2, Math.ceil((w + 2 * pad) * k)), oh = Math.max(2, Math.ceil((h + 2 * pad) * k));
      stepA.size(ow, oh);
      stepB.size(ow, oh);
      const src = pic ? 2 : frame ? 1 : 0;
      const from = pic ?? img;

      // 1. Fetch.
      gl.useProgram(fetch.pr);
      gl.bindFramebuffer(gl.FRAMEBUFFER, stepA.fb);
      gl.viewport(0, 0, ow, oh);
      gl.bindTexture(gl.TEXTURE_2D, src === 2 ? picTex : src === 1 ? liveTex : wallTex);
      gl.uniform1i(fetch.u("src"), src);
      if (frame) {
        gl.uniform2f(fetch.u("cap0"), frame.x0, frame.y0);
        gl.uniform2f(fetch.u("capSize"), frame.coverW, frame.coverH);
      }
      gl.uniform2f(fetch.u("res"), w, h);
      gl.uniform2f(fetch.u("outSize"), ow, oh);
      gl.uniform1f(fetch.u("pad"), pad);
      gl.uniform2f(fetch.u("win0"), geo.left, geo.top);
      gl.uniform2f(fetch.u("winSize"), geo.width, geo.height);
      gl.uniform2f(fetch.u("mon"), geo.mon_w, geo.mon_h);
      gl.uniform2f(fetch.u("imgSize"), from?.naturalWidth ?? 1, from?.naturalHeight ?? 1);
      gl.uniform1i(fetch.u("fit"), fit);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 2 and 3. Blur across into B, then down back into A.
      gl.useProgram(blurP.pr);
      gl.uniform2f(blurP.u("outSize"), ow, oh);
      // Past 3 px of blur per tap the taps spread out instead (the picture is already as small as it gets).
      const reach = Math.max(1, (sigma * k) / 3);
      gl.uniform1f(blurP.u("sigma"), (sigma * k) / reach);
      gl.bindFramebuffer(gl.FRAMEBUFFER, stepB.fb);
      gl.bindTexture(gl.TEXTURE_2D, stepA.tex);
      gl.uniform2f(blurP.u("dir"), reach, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, stepA.fb);
      gl.bindTexture(gl.TEXTURE_2D, stepB.tex);
      gl.uniform2f(blurP.u("dir"), 0, reach);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 4. Lens, onto the canvas.
      gl.useProgram(lens.pr);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.bindTexture(gl.TEXTURE_2D, stepA.tex);
      const u = lens.u;
      gl.uniform2f(u("res"), w, h);
      gl.uniform1f(u("pad"), pad);
      gl.uniform1f(u("radius"), Math.min(radius * dpr, Math.min(w, h) / 2));
      gl.uniform1f(u("band"), band);
      // One CSS px in canvas px: the rim light is as thick on a 150% monitor as on a 100% one.
      gl.uniform1f(u("px"), dpr);
      gl.uniform1f(u("refraction"), glass.refraction);
      gl.uniform1f(u("dispersion"), glass.dispersion);
      gl.uniform1f(u("saturation"), glass.saturation);
      gl.uniform1f(u("shine"), glass.shine);
      gl.uniform1f(u("frost"), frost);
      gl.uniform1f(u("scatter"), frost * (1.5 * dpr + sigma * 0.12));
      const [r, g, b, a] = tintOf(style, glass);
      const paint = (shade: number) => {
        // Shade: darken the glass over a bright backdrop (cards with autoShade), so white text stays
        // readable. It blends the tint toward near-black and raises its strength to at least `shade`.
        const k = shade > 0 ? Math.min(1, shade / Math.max(shade, a * tint * 2)) : 0;
        gl.uniform4f(u("tint"), r * (1 - k) + 0.05 * k, g * (1 - k) + 0.055 * k, b * (1 - k) + 0.07 * k, Math.min(1, Math.max(a * tint * 2, shade)));
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      const due = (lumaTo.current || shading.current) && dueToMeasure();
      if (!due) return paint(shade);
      // Measure the unshaded glass (the backdrop as the style shows it), then shade on top if needed.
      // Both happen before the frame is shown, so the unshaded one is never seen.
      paint(0);
      const buckets = measure(w, h);
      lumaTo.current?.(buckets);
      if (shading.current) {
        shade = shadeFor(buckets);
        if (shade > 0) paint(shade);
      }
    };
    // Measures at most 4 times a second; a change in between is measured once the wait is over.
    let lastMeasure = 0;
    let measureLater = 0;
    let shade = 0;
    const dueToMeasure = () => {
      const now = performance.now();
      if (now - lastMeasure < 250) {
        clearTimeout(measureLater);
        measureLater = window.setTimeout(() => redraw.current(), 260 - (now - lastMeasure));
        return false;
      }
      lastMeasure = now;
      return true;
    };
    // Reads three lines through the middle of what was just drawn (along the long side) and returns
    // their brightness. Must run right after drawing: the buffer is cleared once it is shown.
    const measure = (w: number, h: number) => {
      // A bar is read along its length; a card (autoShade) across its full width, wherever it's tall.
      const wide = w >= h || shading.current;
      const len = wide ? w : h;
      const px = new Uint8Array(len * 4 * 3);
      [0.3, 0.5, 0.7].forEach((f, i) => {
        const at = Math.min((wide ? h : w) - 1, Math.floor((wide ? h : w) * f));
        const part = new Uint8Array(px.buffer, len * 4 * i, len * 4);
        if (wide) gl.readPixels(0, at, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, part);
        // A column comes back bottom-up; flip it so bucket 0 is the top of the bar.
        else {
          gl.readPixels(at, 0, 1, h, gl.RGBA, gl.UNSIGNED_BYTE, part);
          new Uint32Array(px.buffer, len * 4 * i, len).reverse();
        }
      });
      return profile(px, 3, 48);
    };
    const loadGeometry = () =>
      invoke<Geometry | null>("geometry", { window: label }).then((g) => {
        if (disposed) return;
        geo = g;
        draw();
      });
    const loadWallpaper = () =>
      invoke<Wallpaper>("wallpaper").then((w) => {
        if (disposed) return;
        if (!w.data) {
          if (!live && !look.current.glass.image) onReady(false);
          return;
        }
        fit = FITS[w.fit] ?? 0;
        const im = new Image();
        im.onload = () => {
          if (disposed) return;
          gl.bindTexture(gl.TEXTURE_2D, wallTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
          texParams(gl);
          img = im;
          onReady(true);
          draw();
        };
        im.onerror = () => !pic && onReady(false);
        im.src = w.data;
      });
    // The user's own picture, by its file name in the settings folder ("" = none).
    const loadPic = (name: string) => {
      if (!name) {
        pic = null;
        return draw();
      }
      invoke<string | null>("backdrop", { name }).then((data) => {
        if (disposed || look.current.glass.image !== name) return;
        if (!data) {
          pic = null;
          return draw();
        }
        const im = new Image();
        im.onload = () => {
          if (disposed || look.current.glass.image !== name) return;
          gl.bindTexture(gl.TEXTURE_2D, picTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
          texParams(gl);
          pic = im;
          onReady(true);
          draw();
        };
        im.src = data;
      }).catch(() => {});
    };
    // One request in flight at a time; a frame that lands meanwhile is picked up by the next event.
    let fetching = false, again = false;
    const loadFrame = async () => {
      if (!live) return;
      if (fetching) {
        again = true;
        return;
      }
      fetching = true;
      try {
        do {
          again = false;
          const buf = await invoke<ArrayBuffer>("glass_frame", { window: label });
          // The panel and popup move without a geometry event; their place is re-read with each frame.
          if (!isDock(label)) geo = await invoke<Geometry | null>("geometry", { window: label });
          if (disposed) return;
          if (!buf || buf.byteLength < 24) {
            frame = null;
          } else {
            const hd = new Int32Array(buf, 0, 6);
            const [x0, y0, coverW, coverH, fw, fh] = Array.from(hd);
            gl.bindTexture(gl.TEXTURE_2D, liveTex);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(buf, 24, fw * fh * 4));
            texParams(gl);
            frame = { x0, y0, coverW, coverH };
            onReady(true);
          }
          draw();
        } while (again);
      } catch {
        // No frame yet: the wallpaper stands in.
      } finally {
        fetching = false;
      }
    };
    // Debug aid for `freedock --snap`: save what the glass layer draws.
    const snap = () => {
      draw();
      invoke<string>("glass_snap_save", { data: canvas.toDataURL("image/png"), window: label }).then(console.log).catch(console.error);
    };

    loadGeometry();
    loadWallpaper();
    loadFrame();
    if (look.current.glass.image) loadPic(look.current.glass.image);
    reloadPic.current = loadPic;
    const offs = [
      listen("wallpaper-changed", loadWallpaper),
      listen("geometry-changed", loadGeometry),
      listen<string | null>("glass-frame", (e) => (e.payload == null || e.payload === label) && loadFrame()),
      listen("glass-snap", snap),
    ];
    // Repaint at the new size in the same frame (until then the old bitmap is stretched, which
    // distorts the corners for a moment), then fetch the window's new place.
    const ro = new ResizeObserver(() => {
      draw();
      loadGeometry();
    });
    ro.observe(canvas);
    // Moved to a monitor with another scale: the canvas keeps its CSS size, so nothing above fires,
    // and it would stay at the old monitor's pixel size (soft or cramped corners).
    const offDpr = onDprChange(() => {
      draw();
      loadGeometry();
    });
    // Shown again somewhere else (the panel and popup open next to the dock wherever it is).
    const shown = () => document.visibilityState === "visible" && loadGeometry();
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("focus", shown);
    redraw.current = draw;
    return () => {
      disposed = true;
      clearTimeout(measureLater);
      redraw.current = () => {};
      reloadPic.current = () => {};
      gl.deleteTexture(wallTex);
      gl.deleteTexture(liveTex);
      gl.deleteTexture(picTex);
      gl.deleteBuffer(quad);
      stepA.free();
      stepB.free();
      [fetch, blurP, lens].forEach((p) => gl.deleteProgram(p.pr));
      ro.disconnect();
      offDpr();
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("focus", shown);
      offs.forEach((o) => o.then((f) => f()));
    };
  }, [live, onReady, label]);
  return <canvas ref={ref} className="glass" aria-hidden="true" />;
}
