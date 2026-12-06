// Dynamic Fitted Notched Caption Bubble Path Generator (TikTok / Reels Style)

export interface BubbleLine {
  text: string;
  width: number;
  boxLeft: number;
  boxRight: number;
  boxWidth: number;
}

export interface BubbleLayout {
  lines: BubbleLine[];
  maxBoxWidth: number;
  totalHeight: number;
  fontSize: number;
  lineHeight: number;
  padX: number;
  padY: number;
  svgPath: string;
}

/**
 * Splits text into lines respecting explicit newlines and max allowed width.
 */
export function breakCaptionLines(
  text: string,
  measureWidth: (str: string) => number,
  maxAllowedTextWidth: number
): string[] {
  if (!text || !text.trim()) return [];

  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      if (measureWidth(testLine) > maxAllowedTextWidth && currentLine) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines;
}

/**
 * Computes exact notched bubble layout and SVG path for arbitrary line count.
 */
export function computeBubbleLayout(
  rawLines: string[],
  measureWidth: (str: string) => number,
  fontSize: number,
  scale: number = 1.0
): BubbleLayout | null {
  if (!rawLines || rawLines.length === 0) return null;

  // Authentic Instagram Reels caption proportions: substantial height, clean vertical centering
  const lineHeight = Math.round(fontSize * 1.64);
  const padY = Math.round((lineHeight - fontSize) / 2);
  const padX = Math.max(8, Math.round(32 * scale));
  const r = Math.min(Math.max(5, Math.round(22 * scale)), Math.round(lineHeight * 0.35));
  const ir = Math.min(Math.max(4, Math.round(16 * scale)), Math.round(lineHeight * 0.25));

  let maxBoxWidth = 0;
  const lineDetails = rawLines.map((text) => {
    const textWidth = measureWidth(text);
    const boxWidth = textWidth + padX * 2;
    if (boxWidth > maxBoxWidth) maxBoxWidth = boxWidth;
    return { text, textWidth, boxWidth };
  });

  const totalHeight = lineDetails.length * lineHeight;
  const centerX = maxBoxWidth / 2;

  const lines: BubbleLine[] = lineDetails.map((item) => {
    const half = item.boxWidth / 2;
    return {
      text: item.text,
      width: item.textWidth,
      boxLeft: Math.round(centerX - half),
      boxRight: Math.round(centerX + half),
      boxWidth: item.boxWidth,
    };
  });

  const n = lines.length;

  // Single line: standard capsule / rounded rectangle
  if (n === 1) {
    const L = lines[0].boxLeft;
    const R = lines[0].boxRight;
    const H = lineHeight;
    const path = `M ${L + r} 0 H ${R - r} Q ${R} 0 ${R} ${r} V ${H - r} Q ${R} ${H} ${R - r} ${H} H ${L + r} Q ${L} ${H} ${L} ${H - r} V ${r} Q ${L} 0 ${L + r} 0 Z`;
    return {
      lines,
      maxBoxWidth,
      totalHeight,
      fontSize,
      lineHeight,
      padX,
      padY,
      svgPath: path,
    };
  }

  // Multi-line: Dynamic Notched Bubble with outer convex curves & inner concave fillets
  const commands: string[] = [];
  const minJunctionStep = Math.max(5, Math.round(12 * scale));

  // 1. Top edge of line 0
  const L0 = lines[0].boxLeft;
  const R0 = lines[0].boxRight;
  commands.push(`M ${L0 + r} 0`);
  commands.push(`H ${R0 - r}`);
  commands.push(`Q ${R0} 0 ${R0} ${r}`);

  // 2. Right side junctions going downward
  for (let i = 0; i < n - 1; i++) {
    const currR = lines[i].boxRight;
    const nextR = lines[i + 1].boxRight;
    const Y = (i + 1) * lineHeight;
    const diff = currR - nextR;

    if (Math.abs(diff) < minJunctionStep) {
      commands.push(`V ${Y}`);
    } else if (diff > 0) {
      // Step inward: current line is wider
      const stepR = Math.min(ir, Math.floor(Math.abs(diff) / 2));
      commands.push(`V ${Y - stepR}`);
      commands.push(`Q ${currR} ${Y} ${currR - stepR} ${Y}`);
      commands.push(`H ${nextR + stepR}`);
      commands.push(`Q ${nextR} ${Y} ${nextR} ${Y + stepR}`);
    } else {
      // Step outward: current line is narrower
      const stepR = Math.min(ir, Math.floor(Math.abs(diff) / 2));
      commands.push(`V ${Y - stepR}`);
      commands.push(`Q ${currR} ${Y} ${currR + stepR} ${Y}`);
      commands.push(`H ${nextR - stepR}`);
      commands.push(`Q ${nextR} ${Y} ${nextR} ${Y + stepR}`);
    }
  }

  // 3. Bottom-right corner of bottom line
  const Rn = lines[n - 1].boxRight;
  const Yn = n * lineHeight;
  commands.push(`V ${Yn - r}`);
  commands.push(`Q ${Rn} ${Yn} ${Rn - r} ${Yn}`);

  // 4. Bottom edge of bottom line
  const Ln = lines[n - 1].boxLeft;
  commands.push(`H ${Ln + r}`);
  commands.push(`Q ${Ln} ${Yn} ${Ln} ${Yn - r}`);

  // 5. Left side junctions going upward
  for (let i = n - 2; i >= 0; i--) {
    const belowL = lines[i + 1].boxLeft;
    const aboveL = lines[i].boxLeft;
    const Y = (i + 1) * lineHeight;
    const diff = belowL - aboveL;

    if (Math.abs(diff) < minJunctionStep) {
      commands.push(`V ${Y}`);
    } else if (diff > 0) {
      // Step outward to the left (above line is wider)
      const stepR = Math.min(ir, Math.floor(Math.abs(diff) / 2));
      commands.push(`V ${Y + stepR}`);
      commands.push(`Q ${belowL} ${Y} ${belowL - stepR} ${Y}`);
      commands.push(`H ${aboveL + stepR}`);
      commands.push(`Q ${aboveL} ${Y} ${aboveL} ${Y - stepR}`);
    } else {
      // Step inward to the right (above line is narrower)
      const stepR = Math.min(ir, Math.floor(Math.abs(diff) / 2));
      commands.push(`V ${Y + stepR}`);
      commands.push(`Q ${belowL} ${Y} ${belowL + stepR} ${Y}`);
      commands.push(`H ${aboveL - stepR}`);
      commands.push(`Q ${aboveL} ${Y} ${aboveL} ${Y - stepR}`);
    }
  }

  // 6. Up to top-left corner of line 0
  commands.push(`V ${r}`);
  commands.push(`Q ${L0} 0 ${L0 + r} 0`);
  commands.push('Z');

  return {
    lines,
    maxBoxWidth,
    totalHeight,
    fontSize,
    lineHeight,
    padX,
    padY,
    svgPath: commands.join(' '),
  };
}
