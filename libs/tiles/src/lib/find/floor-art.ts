import { HousePoint } from '@homey-dash/api-client';
import { Flooring } from './flooring';

// A whole floor of the house as one picture: every room's boards or tiles, and the shadows on them. The patterns are greys that
// a floor's colour tints, so one set does for light and dark. The shades only have to look random, and be the same every time.

type Draw = (context: CanvasRenderingContext2D, size: number) => void;

const grey = (shade: number) => `rgb(${shade}, ${shade}, ${shade})`;
const shadeOf = (a: number, b: number, range: number) => (a * 53 + b * 97 + a * b * 31) % range;
const SEAM = 'rgb(0 0 0 / .22)';

const boards =
  (rows: number, seams: boolean): Draw =>
  (context, size) => {
    const row = size / rows;
    for (let i = 0; i < rows; i++) {
      // Two boards to a row, each row's ends elsewhere.
      const end = seams ? ((i * 197) % 400) + 40 : size;
      for (const [part, left, width] of [[0, 0, end], [1, end, size - end]]) {
        context.fillStyle = grey(226 + shadeOf(i, part + 1, 29));
        context.fillRect(left, i * row, width, row);
      }
      context.fillStyle = SEAM;
      context.fillRect(0, i * row, size, seams ? 1.5 : 5);
      if (seams) context.fillRect(end, i * row, 1.5, row);
    }
  };

/** Boards of four by one, lying and standing in turn. */
const herringbone: Draw = (context, size) => {
  const [cells, long] = [16, 4];
  const cell = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const along = (x - y + cells) % (long * 2);
      const lying = along < long;
      // Every cell of one board finds the same first cell, and so the same shade.
      const [startX, startY] = lying ? [(x - along + cells) % cells, y] : [x, (y + along - long) % cells];
      context.fillStyle = grey((lying ? 236 : 220) + shadeOf(startX + 1, startY + 1, 19));
      context.fillRect(x * cell, y * cell, cell, cell);
      context.fillStyle = SEAM;
      if (lying || along === long * 2 - 1) context.fillRect(x * cell, y * cell, cell, 1.5);
      if (!lying || along === 0) context.fillRect(x * cell, y * cell, 1.5, cell);
    }
  }
};

const tiles =
  (count: number, joint: number, shade: (x: number, y: number) => number): Draw =>
  (context, size) => {
    const tile = size / count;
    context.fillStyle = grey(178);
    context.fillRect(0, 0, size, size);
    for (let y = 0; y < count; y++) {
      for (let x = 0; x < count; x++) {
        context.fillStyle = grey(shade(x, y));
        context.fillRect(x * tile + joint / 2, y * tile + joint / 2, tile - joint, tile - joint);
      }
    }
  };

/** Specks, as large as `grain` pixels, between two shades. */
const specks =
  (from: number, to: number, grain: number): Draw =>
  (context, size) => {
    let seed = 7;
    for (let y = 0; y < size; y += grain) {
      for (let x = 0; x < size; x += grain) {
        seed = (seed * 16807) % 2147483647;
        context.fillStyle = grey(from + (seed % (to - from)));
        context.fillRect(x, y, grain, grain);
      }
    }
  };

/** How each floor is drawn, and how many metres one drawing covers. */
const FLOORS: Record<Flooring, [Draw, number]> = {
  boards: [boards(10, true), 2],
  herringbone: [herringbone, 1.9],
  tiles: [tiles(8, 5, (x, y) => 244 + shadeOf(x + 1, y + 1, 11)), 1.6],
  stone: [tiles(4, 4, (x, y) => 228 + shadeOf(x + 1, y + 1, 25)), 2.4],
  checkered: [tiles(8, 2, (x, y) => ((x + y) % 2 ? 252 : 168)), 2],
  carpet: [specks(222, 255, 8), 1.2],
  concrete: [specks(238, 252, 32), 3],
  deck: [boards(14, false), 2],
  grass: [specks(175, 255, 8), 1.4],
  paving: [tiles(6, 6, (x, y) => 226 + shadeOf(x + 1, y + 1, 27)), 2.4],
};

/** A floor's picture, and which part of the plan it covers. Its sides are powers of two, which old graphics chips ask for. */
export interface FloorArt {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  /** Metres across the whole picture. */
  width: number;
  height: number;
}

export interface Laid {
  points: HousePoint[];
  flooring: Flooring;
  /** A CSS colour. */
  color: string;
  /** Under a roof, where it is darker. */
  covered?: boolean;
  /** Lines of parking places. */
  bays?: boolean;
}

/** Something that stands on a floor and keeps the light off it. */
export interface Caster {
  points: HousePoint[];
  height: number;
}

/** Where the shadow of something a metre high ends, on the plan. */
const CAST = { x: 0.37, y: -0.23 };
const LARGEST = 1024;
const SHARPEST = 72;

const canvasOf = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height });

export function floorArt(laid: Laid[], casters: Caster[]): FloorArt | null {
  const [xs, ys] = [laid.flatMap((l) => l.points.map((p) => p.x)), laid.flatMap((l) => l.points.map((p) => p.y))];
  if (!xs.length) return null;
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [across, deep] = [Math.max(...xs) - x, Math.max(...ys) - y];
  const scale = Math.min(SHARPEST, LARGEST / Math.max(across, deep));
  const power = (pixels: number) => 2 ** Math.ceil(Math.log2(Math.max(1, Math.floor(pixels))));
  const canvas = canvasOf(power(across * scale), power(deep * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;

  const trace = (to: CanvasRenderingContext2D, points: HousePoint[], by: number) => {
    to.beginPath();
    points.forEach((p, i) => (i ? to.lineTo((p.x - x) * by, (p.y - y) * by) : to.moveTo((p.x - x) * by, (p.y - y) * by)));
    to.closePath();
  };

  // Shadows are drawn small and enlarged, which blurs them for nothing.
  const small = scale / 6;
  const shade = canvasOf(Math.ceil(canvas.width / 6), Math.ceil(canvas.height / 6));
  const dark = shade.getContext('2d');
  for (const { points, height } of casters) {
    if (!dark) break;
    const moved = points.map((p) => ({ x: p.x + CAST.x * height, y: p.y + CAST.y * height }));
    trace(dark, points, small);
    dark.fill();
    trace(dark, moved, small);
    dark.fill();
    points.forEach((p, i) => {
      const next = (i + 1) % points.length;
      trace(dark, [p, points[next], moved[next], moved[i]], small);
      dark.fill();
    });
  }

  const patterns = new Map<Flooring, HTMLCanvasElement>();
  for (const { points, flooring, color, covered, bays } of laid) {
    const [draw, metres] = FLOORS[flooring];
    let pattern = patterns.get(flooring);
    if (!pattern) {
      const drawn = canvasOf(512, 512);
      const drawnOn = drawn.getContext('2d');
      if (drawnOn) draw(drawnOn, 512);
      pattern = canvasOf(Math.round(metres * scale), Math.round(metres * scale));
      pattern.getContext('2d')?.drawImage(drawn, 0, 0, pattern.width, pattern.height);
      patterns.set(flooring, pattern);
    }
    context.save();
    trace(context, points, scale);
    // Just over its edge, or the picture's own background shines through along the walls.
    context.lineWidth = 3;
    context.strokeStyle = color;
    context.stroke();
    context.fillStyle = context.createPattern(pattern, 'repeat') ?? color;
    context.fill();
    context.globalCompositeOperation = 'multiply';
    context.fillStyle = color;
    context.fill();
    context.globalCompositeOperation = 'source-over';
    context.clip();
    if (bays) {
      const [left, top] = [Math.min(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y))];
      const [right, bottom] = [Math.max(...points.map((p) => p.x)), Math.max(...points.map((p) => p.y))];
      const count = Math.max(1, Math.round((right - left) / 2.6));
      context.fillStyle = 'rgb(255 255 255 / .75)';
      for (let i = 0; i <= count; i++) context.fillRect((left + ((right - left) * i) / count - x - 0.05) * scale, (bottom - Math.min(5, bottom - top) - y) * scale, 0.1 * scale, 5 * scale);
    }
    context.globalAlpha = 0.24;
    context.drawImage(shade, 0, 0, shade.width * 6, shade.height * 6);
    context.globalAlpha = 1;
    if (covered) {
      context.fillStyle = 'rgb(20 24 40 / .28)';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.restore();
  }
  return { canvas, x, y, width: canvas.width / scale, height: canvas.height / scale };
}
