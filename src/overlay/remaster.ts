/**
 * GPU-Accelerated Video Remastering Engine
 * Applies:
 * 1. 9-Tap Contrast Adaptive Sharpening (CAS) & De-blurring WebGL shader with anti-ringing bounds
 * 2. Super-Resolution Upscaling to 2K Quad-HD or 1080p Full HD across 9:16, 1:1, 4:5, 16:9
 * 3. Studio Dynamic Range & Vibrance Grading (eliminates compression haze)
 * 4. Unified WebCodecs H.264/AAC MP4 encoding via composerV2.ts (zero duplicated encoding pipeline)
 */

import { AspectRatioOption, ExportFps, ExportQualityPreset, ExportResolution } from '../shared/types';
import { encodeCanvasStreamToMp4 } from './composerV2';
import { computeTargetBitrate, getExportDimensions } from './renderMath';

export interface RemasterConfig {
  resolution?: ExportResolution;
  aspectRatio?: AspectRatioOption;
  fps?: ExportFps;
  quality?: ExportQualityPreset;
  sharpness?: number; // 0.85 (balanced) to 1.5 (maximum de-blur)
}

const VS_SOURCE = `
attribute vec2 a_position;
attribute vec2 a_texCoord;
varying vec2 v_texCoord;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_texCoord = a_texCoord;
}
`;

// 9-Tap Contrast-Adaptive De-blurring & Super-Resolution Reconstruction Fragment Shader
const FS_SOURCE = `
precision highp float;
uniform sampler2D u_image;
uniform vec2 u_textureSize;
uniform float u_sharpness;
varying vec2 v_texCoord;

float getLuma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 step = 1.0 / u_textureSize;

  vec4 c  = texture2D(u_image, v_texCoord);
  vec4 tc = texture2D(u_image, v_texCoord + vec2(0.0, -step.y));
  vec4 bc = texture2D(u_image, v_texCoord + vec2(0.0,  step.y));
  vec4 ml = texture2D(u_image, v_texCoord + vec2(-step.x, 0.0));
  vec4 mr = texture2D(u_image, v_texCoord + vec2( step.x, 0.0));

  vec4 tl = texture2D(u_image, v_texCoord + vec2(-step.x, -step.y));
  vec4 tr = texture2D(u_image, v_texCoord + vec2( step.x, -step.y));
  vec4 bl = texture2D(u_image, v_texCoord + vec2(-step.x,  step.y));
  vec4 br = texture2D(u_image, v_texCoord + vec2( step.x,  step.y));

  vec4 minCol = min(c, min(min(tc, bc), min(min(ml, mr), min(min(tl, tr), min(bl, br)))));
  vec4 maxCol = max(c, max(max(tc, bc), max(max(ml, mr), max(max(tl, tr), max(bl, br)))));

  vec4 crossSum = (tc + bc + ml + mr) * 2.0;
  vec4 diagSum  = (tl + tr + bl + br) * 1.0;
  vec4 blurVal = (crossSum + diagSum) / 12.0;

  vec4 highPass = c - blurVal;

  float minL = getLuma(minCol.rgb);
  float maxL = getLuma(maxCol.rgb);
  float contrast = clamp(maxL - minL, 0.0, 1.0);

  float textMask = 1.0 - smoothstep(0.40, 0.65, contrast);
  float adaptiveStrength = u_sharpness * mix(1.75, 0.50, smoothstep(0.05, 0.35, contrast)) * textMask;

  vec4 sharpened = c + highPass * adaptiveStrength;
  vec4 clamped = clamp(sharpened, minCol - 0.015, maxCol + 0.015);

  vec3 outRgb = clamped.rgb;
  float lumaVal = getLuma(outRgb);
  float midtoneMask = smoothstep(0.02, 0.15, lumaVal) * (1.0 - smoothstep(0.85, 0.98, lumaVal));
  outRgb = mix(outRgb, (outRgb - 0.5) * 1.06 + 0.504, midtoneMask);

  float lumaFinal = getLuma(outRgb);
  outRgb = mix(vec3(lumaFinal), outRgb, mix(1.0, 1.12, midtoneMask));

  gl_FragColor = vec4(clamp(outRgb, 0.0, 1.0), 1.0);
}
`;

function createShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('Clipnu Remaster: Shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export async function remasterVideo(
  sourceBlob: Blob,
  onProgress?: (progress: number) => void,
  config?: RemasterConfig
): Promise<Blob> {
  const targetRes: ExportResolution = config?.resolution === '2k' ? '2k' : '1080p';
  const aspectRatio: AspectRatioOption = config?.aspectRatio || '9:16';
  const fps: ExportFps = config?.fps === 60 ? 60 : 30;
  const quality: ExportQualityPreset = config?.quality || 'studio';
  const sharpnessVal = typeof config?.sharpness === 'number' ? config.sharpness : 1.05;

  const { width: canvasWidth, height: canvasHeight } = getExportDimensions(aspectRatio, targetRes);
  const targetBitrate = computeTargetBitrate(quality, targetRes, fps);

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;

  let useWebGL = false;
  let gl: WebGLRenderingContext | null = null;
  let program: WebGLProgram | null = null;
  let texture: WebGLTexture | null = null;
  let posBuffer: WebGLBuffer | null = null;

  try {
    gl = canvas.getContext('webgl', {
      alpha: false,
      preserveDrawingBuffer: true,
      antialias: false,
    });

    if (gl) {
      const vs = createShader(gl, gl.VERTEX_SHADER, VS_SOURCE);
      const fs = createShader(gl, gl.FRAGMENT_SHADER, FS_SOURCE);

      if (vs && fs) {
        program = gl.createProgram();
        if (program) {
          gl.attachShader(program, vs);
          gl.attachShader(program, fs);
          gl.linkProgram(program);

          if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
            useWebGL = true;
            gl.useProgram(program);

            posBuffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
            gl.bufferData(
              gl.ARRAY_BUFFER,
              new Float32Array([
                -1, -1, 0, 1,
                 1, -1, 1, 1,
                -1,  1, 0, 0,
                 1,  1, 1, 0,
              ]),
              gl.STATIC_DRAW
            );

            const aPos = gl.getAttribLocation(program, 'a_position');
            const aTex = gl.getAttribLocation(program, 'a_texCoord');
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
            gl.enableVertexAttribArray(aTex);
            gl.vertexAttribPointer(aTex, 2, gl.FLOAT, false, 16, 8);

            texture = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

            const uTexSize = gl.getUniformLocation(program, 'u_textureSize');
            gl.uniform2f(uTexSize, canvasWidth, canvasHeight);

            const uSharpness = gl.getUniformLocation(program, 'u_sharpness');
            gl.uniform1f(uSharpness, sharpnessVal);
          }
        }
      }
    }
  } catch (glErr) {
    console.warn('Clipnu Remaster: WebGL setup fallback to 2D:', glErr);
    useWebGL = false;
  }

  let ctx2d: CanvasRenderingContext2D | null = null;
  if (!useWebGL) {
    ctx2d = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (ctx2d) {
      ctx2d.imageSmoothingEnabled = true;
      ctx2d.imageSmoothingQuality = 'high';
      ctx2d.filter = 'contrast(1.10) saturate(1.16) brightness(1.02)';
    }
  }

  const drawFrame = (sourceVideo: HTMLVideoElement) => {
    if (useWebGL && gl && texture) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceVideo);
      gl.viewport(0, 0, canvasWidth, canvasHeight);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else if (ctx2d) {
      ctx2d.drawImage(sourceVideo, 0, 0, canvasWidth, canvasHeight);
    }
  };

  try {
    const result = await encodeCanvasStreamToMp4({
      sourceBlob,
      canvas,
      drawFrame,
      width: canvasWidth,
      height: canvasHeight,
      fps,
      bitrate: targetBitrate,
      resolution: targetRes,
      isDirectElement: true,
      onProgress,
      captureThumbnail: false,
    });
    return result.highResBlob;
  } finally {
    if (gl) {
      try {
        if (texture) gl.deleteTexture(texture);
        if (posBuffer) gl.deleteBuffer(posBuffer);
        if (program) gl.deleteProgram(program);
      } catch {}
    }
  }
}
