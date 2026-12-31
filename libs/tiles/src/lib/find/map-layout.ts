import { HouseFloor, HousePoint } from '@homey-dash/api-client';

// Where things go on the house map, in pixels. Apart from the component, so it can be tested without a browser.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Room for a floor's name above it, and between floors. */
export const FLOOR_NAME = 30;
export const FLOOR_GAP = 28;
export const LABEL_HEIGHT = 36;

/** Pixels per metre at which all floors fit, side by side or one above the other, whichever draws them larger. */
export function fitFloors(floors: HouseFloor[], width: number, height: number): { scale: number; stacked: boolean } {
  if (!floors.length || width <= 0 || height <= 0) return { scale: 0, stacked: false };
  const gaps = FLOOR_GAP * (floors.length - 1);
  const top = Math.min(...floors.map((f) => f.y));
  const beside = Math.min(
    (width - gaps) / floors.reduce((sum, f) => sum + f.width, 0),
    (height - FLOOR_NAME) / Math.max(...floors.map((f) => f.y - top + f.height)),
  );
  const above = Math.min(
    width / Math.max(...floors.map((f) => f.width)),
    (height - gaps - FLOOR_NAME * floors.length) / floors.reduce((sum, f) => sum + f.height, 0),
  );
  return { scale: Math.max(0, beside, above), stacked: above > beside };
}

export function inside(points: HousePoint[], x: number, y: number): boolean {
  let within = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = [points[i], points[j]];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) within = !within;
  }
  return within;
}

/**
 * Where a room's name goes, and how wide it may be: the middle of the room's roomiest stretch, near its centre when there is a
 * choice, so a name stays inside an L-shaped room too.
 */
export function roomNameSpot(points: HousePoint[]): { x: number; y: number; width: number } {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [dx, dy] = [(right - left) / 40, (bottom - top) / 40];
  let best = { x: (left + right) / 2, y: (top + bottom) / 2, width: 0 };
  let bestScore = -Infinity;
  /** How far the room goes on from a point one way, in steps. */
  const reach = (x: number, y: number, stepX: number, stepY: number) => {
    let steps = 0;
    while (steps < 40 && inside(points, x + stepX * (steps + 1), y + stepY * (steps + 1))) steps++;
    return steps;
  };
  for (let row = 0; row < 20; row++) {
    const y = top + dy * (2 * row + 1.02);
    for (let column = 0; column < 20; column++) {
      const x = left + dx * (2 * column + 1.02);
      if (!inside(points, x, y)) continue;
      const [west, east] = [reach(x, y, -dx, 0), reach(x, y, dx, 0)];
      const [north, south] = [reach(x, y, 0, -dy), reach(x, y, 0, dy)];
      // A name is wide and low, so height counts for less once there is some; and it sits in the middle of its stretch.
      const width = (west + east + 1) * dx;
      const height = (north + south + 1) * dy;
      const score = Math.min(width, height * 3) - (Math.abs(west - east) * dx + Math.abs(north - south) * dy) / 2;
      if (score > bestScore + 1e-6) {
        bestScore = score;
        best = { x, y, width };
      }
    }
  }
  return best;
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * Places a name beside each device's dot, in order: as near as it can without covering another name, and rather not over a
 * dot, or a room's name when there is room beside it. A dot on a stick has its `foot` below it, which counts as part of it. Devices in one spot, such as those only one receiver hears, get their names in a column.
 */
export function placeLabels(dots: { x: number; y: number; width: number; foot?: number }[], floor: { width: number; height: number }, roomNames: Box[]): Box[] {
  const placed: Box[] = [];
  const marks: Box[] = dots.map((d) => ({ x: d.x - 10, y: d.y - 10, width: 20, height: 20 + (d.foot ?? d.y) - d.y }));
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), Math.max(max, 0));
  for (const dot of dots) {
    const { width } = dot;
    const candidates: [number, number][] = [
      [dot.x + 16, dot.y - LABEL_HEIGHT / 2],
      [dot.x - 16 - width, dot.y - LABEL_HEIGHT / 2],
    ];
    for (let row = 0; row < 8; row++) {
      const away = 14 + row * (LABEL_HEIGHT + 4);
      for (const x of [dot.x - width / 2, dot.x, dot.x - width]) candidates.push([x, dot.y + away], [x, dot.y - away - LABEL_HEIGHT]);
    }
    let best: Box | null = null;
    let bestCost = Infinity;
    for (const [x, y] of candidates) {
      const box = { x: clamp(x, floor.width - width), y: clamp(y, floor.height - LABEL_HEIGHT), width, height: LABEL_HEIGHT };
      const sum = (boxes: Box[]) => boxes.reduce((total, b) => total + overlap(box, b), 0);
      const cost =
        sum(placed) * 10 + sum(marks) * 3 + sum(roomNames) * 0.06 + Math.hypot(box.x + width / 2 - dot.x, box.y + LABEL_HEIGHT / 2 - dot.y);
      if (cost < bestCost) [best, bestCost] = [box, cost];
    }
    if (best) placed.push(best);
  }
  return placed;
}
