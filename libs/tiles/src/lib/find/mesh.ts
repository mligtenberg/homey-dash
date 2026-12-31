import { HousePoint } from '@homey-dash/api-client';

// Triangles for the model of the house, with their light worked out once, here, instead of for every pixel of every frame:
// that is what lets a slow tablet draw it. The sun stands still, so a colour stays right from every side.

export type Rgb = readonly [number, number, number];

/** A shape of one colour around its own middle: x, y (up) and z of each corner, three corners to a triangle, seen from outside. */
export interface Part {
  corners: number[];
  color: Rgb;
}

/** Where the light comes from: x and z as on the plan, y up. */
export const SUN = normal([-0.55, 1.5, 0.35]);

export const hex = (color: string): Rgb => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as unknown as Rgb;

function normal([x, y, z]: number[]): number[] {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

/** The four corners of a side, in order against the clock, as two triangles. */
const side = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];

/** A block with its middle at x and z that starts `up` metres above the floor. Without an underside, which nobody sees. */
export function box(w: number, h: number, d: number, x: number, up: number, z: number, color: Rgb): Part {
  const [l, r, b, t, n, f] = [x - w / 2, x + w / 2, up, up + h, z + d / 2, z - d / 2];
  return {
    color,
    corners: [
      ...side([l, t, n], [r, t, n], [r, t, f], [l, t, f]), ...side([l, b, n], [r, b, n], [r, t, n], [l, t, n]), ...side([r, b, f], [l, b, f], [l, t, f], [r, t, f]),
      ...side([r, b, n], [r, b, f], [r, t, f], [r, t, n]), ...side([l, b, f], [l, b, n], [l, t, n], [l, t, f]),
    ],
  };
}

/** A round thing, a little narrower at its foot. */
export function can(radius: number, h: number, x: number, up: number, z: number, color: Rgb, sides = 8): Part {
  const corners: number[] = [];
  const at = (i: number, r: number, y: number) => [x + Math.sin((i / sides) * Math.PI * 2) * r, y, z + Math.cos((i / sides) * Math.PI * 2) * r];
  for (let i = 0; i < sides; i++) {
    corners.push(...side(at(i, radius * 0.85, up), at(i + 1, radius * 0.85, up), at(i + 1, radius, up + h), at(i, radius, up + h)));
    corners.push(x, up + h, z, ...at(i, radius, up + h), ...at(i + 1, radius, up + h));
  }
  return { corners, color };
}

/** A bunch of leaves: a ball of few sides. */
export function leaves(radius: number, x: number, up: number, z: number, color: Rgb): Part {
  const [rings, sides] = [4, 7];
  const at = (ring: number, i: number) => {
    const [fall, around] = [(ring / rings) * Math.PI, (i / sides) * Math.PI * 2];
    return [x + Math.sin(fall) * Math.sin(around) * radius, up + Math.cos(fall) * radius, z + Math.sin(fall) * Math.cos(around) * radius];
  };
  const corners: number[] = [];
  for (let ring = 0; ring < rings; ring++) {
    for (let i = 0; i < sides; i++) {
      if (ring < rings - 1) corners.push(...at(ring, i), ...at(ring + 1, i), ...at(ring + 1, i + 1));
      if (ring > 0) corners.push(...at(ring, i), ...at(ring + 1, i + 1), ...at(ring, i + 1));
    }
  }
  return { corners, color };
}

/** Cuts a room or another shape on the plan, whichever way around it is drawn, into triangles that look up. */
export function triangles(shape: HousePoint[]): HousePoint[] {
  const area = shape.reduce((sum, p, i) => sum + p.x * shape[(i + 1) % shape.length].y - shape[(i + 1) % shape.length].x * p.y, 0);
  // On the plan y runs down, so what turns against the clock from above has a negative area here.
  const rest = area > 0 ? [...shape].reverse() : [...shape];
  const turn = (a: HousePoint, b: HousePoint, c: HousePoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const out: HousePoint[] = [];
  while (rest.length > 2) {
    let ear = rest.findIndex((b, i) => {
      const [a, c] = [rest[(i + rest.length - 1) % rest.length], rest[(i + 1) % rest.length]];
      if (turn(a, b, c) >= -1e-9) return false;
      return !rest.some((p) => p !== a && p !== b && p !== c && turn(a, b, p) <= 0 && turn(b, c, p) <= 0 && turn(c, a, p) <= 0);
    });
    // Only corners on one line are left, or a shape that crosses itself: whatever comes next is as good.
    if (ear < 0) ear = 0;
    const [a, b, c] = [rest[(ear + rest.length - 1) % rest.length], rest[ear], rest[(ear + 1) % rest.length]];
    if (Math.abs(turn(a, b, c)) > 1e-9) out.push(a, b, c);
    rest.splice(ear, 1);
  }
  return out;
}

/** A shape on the plan pulled up from one height to another: its top and its sides. */
export function prism(shape: HousePoint[], from: number, to: number, color: Rgb): Part {
  const area = shape.reduce((sum, p, i) => sum + p.x * shape[(i + 1) % shape.length].y - shape[(i + 1) % shape.length].x * p.y, 0);
  const around = area > 0 ? [...shape].reverse() : shape;
  return {
    color,
    corners: [
      ...triangles(shape).flatMap((p) => [p.x, to, p.y]),
      ...around.flatMap((p, i) => {
        const q = around[(i + 1) % around.length];
        return side([p.x, from, p.y], [q.x, from, q.y], [q.x, to, q.y], [p.x, to, p.y]);
      }),
    ],
  };
}

export interface Placing {
  x?: number;
  z?: number;
  /** Turned on the plan, clockwise. */
  turn?: number;
  wide?: number;
  deep?: number;
  high?: number;
}

/** Bytes a corner takes: three floats for its place and four bytes for its colour. */
export const STRIDE = 16;

/** Gathers parts into one list of corners, so that however many there are, they are one thing to draw. */
export class Mesh {
  private readonly places: number[] = [];
  private readonly colors: number[] = [];

  /** `tint` darkens everything, for the dark theme. */
  constructor(private readonly tint: Rgb = [255, 255, 255]) {}

  get count(): number {
    return this.places.length / 3;
  }

  /** The height of the highest corner. */
  get top(): number {
    let top = 0;
    for (let i = 1; i < this.places.length; i += 3) top = Math.max(top, this.places[i]);
    return top;
  }

  add(parts: Part | Part[], { x = 0, z = 0, turn = 0, wide = 1, deep = 1, high = 1 }: Placing = {}, tinted = true): this {
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    for (const { corners, color } of Array.isArray(parts) ? parts : [parts]) {
      for (let i = 0; i < corners.length; i += 9) {
        const [a, b, c] = [0, 3, 6].map((at) => {
          const [px, pz] = [corners[i + at] * wide, corners[i + at + 2] * deep];
          return [x + px * cos - pz * sin, corners[i + at + 1] * high, z + px * sin + pz * cos];
        });
        const [u, v] = [b.map((n, k) => n - a[k]), c.map((n, k) => n - a[k])];
        const [nx, ny, nz] = normal([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
        // Never black in the shade: a side turned away from the sun still sees the sky.
        const light = 0.56 + 0.46 * ((nx * SUN[0] + ny * SUN[1] + nz * SUN[2]) * 0.5 + 0.5);
        this.places.push(...a, ...b, ...c);
        for (let k = 0; k < 3; k++) {
          for (let channel = 0; channel < 3; channel++) this.colors.push(Math.min(255, color[channel] * light * (tinted ? this.tint[channel] / 255 : 1)));
        }
      }
    }
    return this;
  }

  data(): ArrayBuffer {
    const data = new ArrayBuffer(this.count * STRIDE);
    const [floats, bytes] = [new Float32Array(data), new Uint8Array(data)];
    for (let i = 0; i < this.count; i++) {
      floats.set(this.places.slice(i * 3, i * 3 + 3), i * 4);
      bytes.set([...this.colors.slice(i * 3, i * 3 + 3), 255], i * STRIDE + 12);
    }
    return data;
  }
}
