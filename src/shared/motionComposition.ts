/**
 * Clipki Automatic Motion Text Engine — Composition Data Model (G1-A)
 *
 * Serializable, versioned schema representing multi-element motion typography
 * compositions. Designed to power:
 * - Future G1-B Composition Planner & Multi-Element Canvas Renderer
 * - Future Gen 2 Subject-Aware / Text-Behind-Person Layering
 * - Future Gen 3 Motion Action Engine (camera actions)
 * - Future Clipki Studio manual timeline/element editing
 */

export type MotionCompositionStyleId = 'editorial' | 'kinetic';

export type MotionElementRole = 'hero' | 'support' | 'accent_pill' | 'word';

export type MotionFontRole = 'sans' | 'serif_italic' | 'display';

export type MotionTextTransform = 'none' | 'lowercase' | 'uppercase';

export type MotionEnterType = 'fade_drift' | 'spring_pop' | 'slide_up' | 'word_reveal';

export type MotionExitType = 'fade' | 'cut' | 'slide_down';

export type MotionLayer = 'front' | 'behind_subject';

export interface MotionAnchor {
  x: number; // Normalized 0.0 to 1.0
  y: number; // Normalized 0.0 to 1.0
  align: 'left' | 'center' | 'right';
}

export interface MotionTypography {
  fontRole: MotionFontRole;
  weight: number;
  scaleMultiplier: number; // Relative to base aspect-ratio font size
  transform: MotionTextTransform;
  color: string;
  pillColor?: string;
  strokeColor?: string;
  letterSpacingRatio?: number;
}

export interface MotionAnimationSpec {
  enterType: MotionEnterType;
  enterDurationMs: number;
  exitType: MotionExitType;
  exitDurationMs: number;
  scaleFrom: number;
  scalePeak: number;
  scaleTo: number;
  translateXRatio: number;
  translateYRatio: number;
  rotationDeg: number;
  opacityFrom: number;
  opacityTo: number;
}

export interface MotionTextElement {
  id: string;
  text: string;
  role: MotionElementRole;
  start: number; // Seconds relative to raw media start
  end: number;   // Seconds relative to raw media start
  anchor: MotionAnchor;
  typography: MotionTypography;
  motion: MotionAnimationSpec;
  layer: MotionLayer;
  sourceWordIndices?: number[];
}

export interface MotionCameraAction {
  type: 'none' | 'punch_in' | 'subtle_zoom';
  scaleTo: number;
  triggerTime: number;
  durationMs: number;
}

export interface MotionScene {
  id: string;
  templateId: string;
  start: number;
  end: number;
  elements: MotionTextElement[];
  cameraAction?: MotionCameraAction;
}

export interface MotionCompositionData {
  schemaVersion: 1;
  styleId: MotionCompositionStyleId;
  generatedAt: number;
  sourceLanguage?: string;
  scenes: MotionScene[];
}

export interface MotionCompositionValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_ELEMENT_ROLES: readonly MotionElementRole[] = ['hero', 'support', 'accent_pill', 'word'];
const VALID_ALIGNS: readonly MotionAnchor['align'][] = ['left', 'center', 'right'];
const VALID_FONT_ROLES: readonly MotionFontRole[] = ['sans', 'serif_italic', 'display'];
const VALID_TRANSFORMS: readonly MotionTextTransform[] = ['none', 'lowercase', 'uppercase'];
const VALID_ENTER_TYPES: readonly MotionEnterType[] = ['fade_drift', 'spring_pop', 'slide_up', 'word_reveal'];
const VALID_EXIT_TYPES: readonly MotionExitType[] = ['fade', 'cut', 'slide_down'];
const VALID_LAYERS: readonly MotionLayer[] = ['front', 'behind_subject'];

/**
 * Validates structural and timestamp invariants of a MotionCompositionData payload.
 */
export function validateMotionComposition(
  data: MotionCompositionData | null | undefined
): MotionCompositionValidationResult {
  const errors: string[] = [];

  if (!data || typeof data !== 'object') {
    return { valid: false, errors: ['Composition payload is missing or not an object.'] };
  }
  if (data.schemaVersion !== 1) {
    errors.push(`Unsupported schemaVersion: ${String((data as any).schemaVersion)}`);
  }
  if (data.styleId !== 'editorial' && data.styleId !== 'kinetic') {
    errors.push(`Invalid styleId: ${String((data as any).styleId)}`);
  }
  if (!Number.isFinite(data.generatedAt) || data.generatedAt < 0) {
    errors.push(`Invalid generatedAt timestamp: ${String((data as any).generatedAt)}`);
  }
  if (!Array.isArray(data.scenes)) {
    errors.push('scenes must be an array.');
    return { valid: false, errors };
  }

  const seenSceneIds = new Set<string>();
  const seenElementIds = new Set<string>();
  let prevSceneStart = -Infinity;

  for (let sIdx = 0; sIdx < data.scenes.length; sIdx++) {
    const scene = data.scenes[sIdx];
    if (!scene || typeof scene.id !== 'string' || scene.id.trim().length === 0) {
      errors.push(`Scene[${sIdx}] missing valid non-empty id.`);
      continue;
    }
    if (seenSceneIds.has(scene.id)) {
      errors.push(`Duplicate scene id: ${scene.id}.`);
    }
    seenSceneIds.add(scene.id);

    if (typeof scene.templateId !== 'string' || scene.templateId.trim().length === 0) {
      errors.push(`Scene[${sIdx}] (${scene.id}) missing valid templateId.`);
    }
    if (!Number.isFinite(scene.start) || !Number.isFinite(scene.end) || scene.start < 0 || scene.end < scene.start) {
      errors.push(`Scene[${sIdx}] (${scene.id}) has invalid timestamps: [${scene.start}, ${scene.end}].`);
    } else {
      if (scene.start < prevSceneStart - 1e-6) {
        errors.push(`Scene[${sIdx}] (${scene.id}) start (${scene.start}) precedes previous scene start (${prevSceneStart}).`);
      }
      prevSceneStart = scene.start;
    }

    if (!Array.isArray(scene.elements)) {
      errors.push(`Scene[${sIdx}] (${scene.id}) elements must be an array.`);
      continue;
    }

    for (let eIdx = 0; eIdx < scene.elements.length; eIdx++) {
      const el = scene.elements[eIdx];
      if (!el || typeof el.id !== 'string' || el.id.trim().length === 0) {
        errors.push(`Scene[${sIdx}].elements[${eIdx}] missing valid non-empty id.`);
        continue;
      }
      if (seenElementIds.has(el.id)) {
        errors.push(`Duplicate element id: ${el.id}.`);
      }
      seenElementIds.add(el.id);

      if (!VALID_ELEMENT_ROLES.includes(el.role)) {
        errors.push(`Element ${el.id} has unsupported role: ${String(el.role)}.`);
      }
      if (!Number.isFinite(el.start) || !Number.isFinite(el.end) || el.start < 0 || el.end < el.start) {
        errors.push(`Element ${el.id} has invalid timestamps: [${el.start}, ${el.end}].`);
      }
      if (
        Number.isFinite(scene.start) &&
        Number.isFinite(scene.end) &&
        (el.start < scene.start - 1e-6 || el.end > scene.end + 1e-6)
      ) {
        errors.push(`Element ${el.id} timestamps [${el.start}, ${el.end}] exceed scene bounds [${scene.start}, ${scene.end}].`);
      }
      if (
        !el.anchor ||
        !Number.isFinite(el.anchor.x) ||
        !Number.isFinite(el.anchor.y) ||
        el.anchor.x < 0 ||
        el.anchor.x > 1 ||
        el.anchor.y < 0 ||
        el.anchor.y > 1 ||
        !VALID_ALIGNS.includes(el.anchor.align)
      ) {
        errors.push(`Element ${el.id} has invalid anchor.`);
      }

      // Typography validation
      const typo = el.typography;
      if (
        !typo ||
        !VALID_FONT_ROLES.includes(typo.fontRole) ||
        !VALID_TRANSFORMS.includes(typo.transform) ||
        !Number.isFinite(typo.weight) ||
        typo.weight < 100 ||
        typo.weight > 1000 ||
        !Number.isFinite(typo.scaleMultiplier) ||
        typo.scaleMultiplier <= 0 ||
        typo.scaleMultiplier > 10 ||
        typeof typo.color !== 'string' ||
        typo.color.trim().length === 0
      ) {
        errors.push(`Element ${el.id} has invalid typography specification.`);
      }

      // Motion animation validation
      const mot = el.motion;
      if (
        !mot ||
        !VALID_ENTER_TYPES.includes(mot.enterType) ||
        !VALID_EXIT_TYPES.includes(mot.exitType) ||
        !Number.isFinite(mot.enterDurationMs) ||
        mot.enterDurationMs < 0 ||
        !Number.isFinite(mot.exitDurationMs) ||
        mot.exitDurationMs < 0 ||
        !Number.isFinite(mot.scaleFrom) ||
        mot.scaleFrom < 0 ||
        !Number.isFinite(mot.scalePeak) ||
        mot.scalePeak < 0 ||
        !Number.isFinite(mot.scaleTo) ||
        mot.scaleTo < 0 ||
        !Number.isFinite(mot.translateXRatio) ||
        !Number.isFinite(mot.translateYRatio) ||
        !Number.isFinite(mot.rotationDeg) ||
        mot.rotationDeg < -180 ||
        mot.rotationDeg > 180 ||
        !Number.isFinite(mot.opacityFrom) ||
        mot.opacityFrom < 0 ||
        mot.opacityFrom > 1 ||
        !Number.isFinite(mot.opacityTo) ||
        mot.opacityTo < 0 ||
        mot.opacityTo > 1
      ) {
        errors.push(`Element ${el.id} has invalid motion specification.`);
      }

      if (!VALID_LAYERS.includes(el.layer)) {
        errors.push(`Element ${el.id} has invalid layer: ${String(el.layer)}`);
      }

      if (el.sourceWordIndices !== undefined) {
        if (
          !Array.isArray(el.sourceWordIndices) ||
          el.sourceWordIndices.some((idx) => !Number.isInteger(idx) || idx < 0)
        ) {
          errors.push(`Element ${el.id} has invalid sourceWordIndices.`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
