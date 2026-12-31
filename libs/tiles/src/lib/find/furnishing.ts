import { HousePoint } from '@homey-dash/api-client';
import { RoomKind } from './flooring';
import { inside, roomNameSpot } from './map-layout';

// Which furniture a room gets, and where it fits, when the household's house file doesn't say what is in it: this only makes a
// bathroom look like one.

export type Piece =
  | 'sofa' | 'tv' | 'coffee' | 'dining' | 'bookcase' | 'plant' | 'counter' | 'fridge' | 'bed' | 'nightstand' | 'wardrobe' | 'desk' | 'bath' | 'sink'
  | 'toilet' | 'bench' | 'shelves' | 'boxes' | 'lounger' | 'bush' | 'cabinet' | 'shower' | 'washer' | 'tree' | 'car';

/** A piece in a room: its middle, and how far it is turned; its back is to the wall. */
export interface Placed {
  piece: Piece;
  x: number;
  y: number;
  turn: number;
  /** Its width and depth, when they are not the usual ones. */
  size?: [number, number];
}

/** Width along the wall and depth, in metres, with the room its chairs take. */
export const SIZES: Record<Piece, [number, number]> = {
  sofa: [2, 0.9], tv: [1.5, 0.4], coffee: [1.9, 1.3], dining: [1.5, 1.7], bookcase: [1, 0.32], plant: [0.42, 0.42], counter: [2.2, 0.6], fridge: [0.65, 0.62],
  bed: [1.6, 2.05], nightstand: [0.42, 0.4], wardrobe: [1.3, 0.55], desk: [1.3, 1.2], bath: [1.6, 0.72], sink: [0.65, 0.42], toilet: [0.4, 0.62],
  bench: [0.9, 0.34], shelves: [1, 0.4], boxes: [0.8, 0.5], lounger: [0.7, 1.7], bush: [0.7, 0.7],
  cabinet: [1, 0.6], shower: [0.9, 0.9], washer: [0.6, 0.6], tree: [1.2, 1.2], car: [1.8, 4.1],
};

/** The largest first, as those are the hardest to place; what doesn't fit is left out. `middle` is away from the walls. */
const FURNITURE: Record<RoomKind, { piece: Piece; at: 'middle' | 'wall' | 'corner' }[]> = {
  living: [
    { piece: 'sofa', at: 'wall' }, { piece: 'coffee', at: 'middle' }, { piece: 'tv', at: 'wall' }, { piece: 'dining', at: 'middle' },
    { piece: 'bookcase', at: 'wall' }, { piece: 'plant', at: 'corner' }, { piece: 'plant', at: 'corner' },
  ],
  kitchen: [{ piece: 'counter', at: 'wall' }, { piece: 'fridge', at: 'corner' }, { piece: 'dining', at: 'middle' }, { piece: 'plant', at: 'corner' }],
  bedroom: [{ piece: 'bed', at: 'wall' }, { piece: 'wardrobe', at: 'corner' }, { piece: 'nightstand', at: 'wall' }, { piece: 'plant', at: 'corner' }],
  office: [{ piece: 'desk', at: 'wall' }, { piece: 'bookcase', at: 'wall' }, { piece: 'plant', at: 'corner' }],
  bathroom: [{ piece: 'bath', at: 'corner' }, { piece: 'sink', at: 'wall' }, { piece: 'toilet', at: 'wall' }],
  toilet: [{ piece: 'toilet', at: 'wall' }],
  hall: [{ piece: 'bench', at: 'wall' }, { piece: 'plant', at: 'corner' }],
  landing: [{ piece: 'plant', at: 'corner' }],
  storage: [{ piece: 'shelves', at: 'wall' }, { piece: 'boxes', at: 'corner' }],
  terrace: [{ piece: 'lounger', at: 'wall' }, { piece: 'plant', at: 'corner' }],
  garden: [{ piece: 'bush', at: 'corner' }, { piece: 'bush', at: 'corner' }, { piece: 'lounger', at: 'middle' }],
  stairs: [],
  other: [{ piece: 'plant', at: 'corner' }],
};

/** Between pieces, and from a wall. */
const GAP = 0.06;

interface Rect extends Placed {
  corners: HousePoint[];
}

function rect(piece: Piece, x: number, y: number, turn: number): Rect {
  const [w, d] = SIZES[piece];
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const corners = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => ({ x: x + (a * cos - b * sin) / 2, y: y + (a * sin + b * cos) / 2 }));
  return { piece, x, y, turn, corners };
}

/** Whether two rectangles are clear of each other: there is a side of one with the other wholly beyond it. */
export function apart(a: HousePoint[], b: HousePoint[]): boolean {
  return [a, b].some((shape) =>
    shape.some((p, i) => {
      const q = shape[(i + 1) % shape.length];
      const axis = { x: q.y - p.y, y: p.x - q.x };
      const along = (points: HousePoint[]) => points.map((c) => c.x * axis.x + c.y * axis.y);
      const [one, other] = [along(a), along(b)];
      return Math.max(...one) <= Math.min(...other) || Math.max(...other) <= Math.min(...one);
    }),
  );
}

/** Whether a rectangle is wholly in a room, checked along its sides, as a corner of the room may stick into one. */
function fits(corners: HousePoint[], room: HousePoint[]): boolean {
  return corners.every((p, i) => {
    const q = corners[(i + 1) % corners.length];
    return [0, 0.25, 0.5, 0.75].every((t) => inside(room, p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t));
  });
}

/** Furnishes a room for what it is, the same way every time. */
export function furnish(kind: RoomKind, room: HousePoint[]): Placed[] {
  if (room.length < 3) return [];
  const area = room.reduce((sum, p, i) => sum + p.x * room[(i + 1) % room.length].y - room[(i + 1) % room.length].x * p.y, 0);
  const walls = room
    .map((p, i) => {
      const q = room[(i + 1) % room.length];
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      const [dx, dy] = [(q.x - p.x) / length, (q.y - p.y) / length];
      const into = Math.sign(area);
      return { p, length, dx, dy, nx: -dy * into, ny: dx * into, used: 0 };
    })
    .filter((w) => w.length > 0.3);
  const longest = walls.reduce((a, b) => (b.length > a.length ? b : a), walls[0]);
  const middle = roomNameSpot(room);
  const placed: Rect[] = [];

  for (const { piece, at } of FURNITURE[kind]) {
    const [width, depth] = SIZES[piece];
    let best: { rect: Rect; wall?: (typeof walls)[number] } | null = null;
    let bestScore = -Infinity;
    const consider = (candidate: Rect, score: number, wall?: (typeof walls)[number]) => {
      if (score <= bestScore || !fits(candidate.corners, room) || !placed.every((other) => apart(candidate.corners, other.corners))) return;
      [best, bestScore] = [{ rect: candidate, wall }, score];
    };
    if (at === 'middle') {
      const [xs, ys] = [room.map((p) => p.x), room.map((p) => p.y)];
      const along = Math.atan2(longest.dy, longest.dx);
      for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.2) {
        for (let y = Math.min(...ys); y <= Math.max(...ys); y += 0.2) {
          for (const turn of [along, along + Math.PI / 2]) consider(rect(piece, x, y, turn), -Math.hypot(x - middle.x, y - middle.y) - (turn === along ? 0 : 0.1));
        }
      }
    } else {
      for (const wall of walls) {
        const [from, to] = [width / 2 + GAP, wall.length - width / 2 - GAP];
        const steps = Math.max(0, Math.floor((to - from) / 0.15));
        for (let i = 0; to >= from && i <= steps; i++) {
          const t = steps ? from + ((to - from) * i) / steps : (from + to) / 2;
          const x = wall.p.x + wall.dx * t + wall.nx * (depth / 2 + GAP);
          const y = wall.p.y + wall.dy * t + wall.ny * (depth / 2 + GAP);
          // A piece's back is at its negative depth, so that way is turned to the wall.
          const turn = Math.atan2(-wall.nx, wall.ny);
          const off = Math.abs(t - wall.length / 2) / wall.length;
          // Along a wall of its own; the middle of it, or a corner.
          consider(rect(piece, x, y, turn), (at === 'corner' ? off : -off) * 2 - wall.used * 3 + Math.min(wall.length, 4) * 0.2, wall);
        }
      }
    }
    const found = best as { rect: Rect; wall?: (typeof walls)[number] } | null;
    if (!found) continue;
    placed.push(found.rect);
    if (found.wall) found.wall.used++;
  }
  return placed.map(({ piece, x, y, turn }) => ({ piece, x, y, turn }));
}
