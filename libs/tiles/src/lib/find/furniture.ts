import { box as block, can as round, hex, leaves as ball, Part } from './mesh';
import { RoomKind } from './flooring';
import { Piece } from './furnishing';

// Furniture from a few blocks each.

const box = (w: number, h: number, d: number, x: number, up: number, z: number, color: string) => block(w, h, d, x, up, z, hex(color));
const can = (r: number, h: number, x: number, up: number, z: number, color: string, sides?: number) => round(r, h, x, up, z, hex(color), sides);
const leaves = (r: number, x: number, up: number, z: number, color: string) => ball(r, x, up, z, hex(color));

const WOOD = '#a8744a';
const DARK_WOOD = '#6f4a33';
const WHITE = '#f6f5f1';
const METAL = '#c4cad0';
const INK = '#2c3038';
const chair = (x: number, z: number, back: number) => [box(0.4, 0.06, 0.4, x, 0.42, z, WOOD), box(0.32, 0.42, 0.32, x, 0, z, DARK_WOOD), box(0.4, 0.45, 0.05, x, 0.48, z + back * 0.18, WOOD)];

const PIECES: Record<Piece, () => Part[]> = {
  sofa: () => [
    box(2, 0.28, 0.88, 0, 0.08, 0, '#3f7f86'), box(2, 0.45, 0.22, 0, 0.36, -0.33, '#3f7f86'), box(0.2, 0.28, 0.88, -0.9, 0.34, 0, '#38727a'), box(0.2, 0.28, 0.88, 0.9, 0.34, 0, '#38727a'),
    box(0.76, 0.13, 0.62, -0.4, 0.36, 0.1, '#5a9aa0'), box(0.76, 0.13, 0.62, 0.4, 0.36, 0.1, '#5a9aa0'), box(0.36, 0.32, 0.12, -0.58, 0.48, -0.14, '#f0b04c'), box(0.36, 0.32, 0.12, 0.58, 0.48, -0.14, '#e4785c'),
  ],
  tv: () => [box(1.5, 0.42, 0.38, 0, 0, 0, WOOD), box(1.2, 0.68, 0.05, 0, 0.5, -0.05, INK), box(1.12, 0.6, 0.02, 0, 0.54, -0.02, '#5a87b8'), box(0.4, 0.08, 0.16, 0, 0.42, -0.05, INK)],
  coffee: () => [box(1.9, 0.02, 1.3, 0, 0.005, 0, '#c65f4b'), box(1.66, 0.022, 1.06, 0, 0.007, 0, '#f0dcc0'), box(0.95, 0.06, 0.55, 0, 0.32, 0, WOOD), box(0.75, 0.32, 0.35, 0, 0, 0, DARK_WOOD), box(0.24, 0.04, 0.17, 0.2, 0.38, 0.05, '#4f79c4')],
  dining: () => [box(1.4, 0.06, 0.8, 0, 0.7, 0, '#c08a58'), box(0.9, 0.7, 0.3, 0, 0, 0, DARK_WOOD), ...[-0.38, 0.38].flatMap((x) => [...chair(x, 0.6, 1), ...chair(x, -0.6, -1)]), can(0.14, 0.12, 0, 0.76, 0, '#7fb069')],
  bookcase: () => [
    box(1, 1.5, 0.3, 0, 0, 0, DARK_WOOD),
    ...[0.12, 0.58, 1.04].flatMap((up, row) => ['#d9604c', '#f0b04c', '#4f79c4', '#7fb069', '#8d6cb0', '#e9e2d2'].map((c, i) => box(0.13, 0.28 + ((i * 5 + row * 3) % 4) * 0.025, 0.05, -0.37 + i * 0.148, up, 0.14, c))),
  ],
  plant: () => [can(0.16, 0.3, 0, 0, 0, '#d7855b'), leaves(0.26, 0, 0.56, 0, '#4f9a55'), leaves(0.18, 0.1, 0.8, 0.04, '#66b266')],
  counter: () => [
    box(2.2, 0.82, 0.58, 0, 0, 0, '#f1ede2'), box(2.24, 0.06, 0.62, 0, 0.82, 0, '#565c66'), box(0.5, 0.03, 0.4, -0.55, 0.87, 0, METAL), box(0.04, 0.2, 0.04, -0.55, 0.88, -0.22, METAL),
    box(0.56, 0.02, 0.46, 0.5, 0.88, 0, INK), box(0.5, 0.42, 0.02, 0.5, 0.22, 0.29, INK), ...[-0.95, -0.2, 0.95].map((x) => box(0.03, 0.18, 0.03, x, 0.5, 0.3, METAL)),
  ],
  fridge: () => [box(0.64, 1.6, 0.6, 0, 0, 0, '#dfe5ea'), box(0.64, 0.02, 0.61, 0, 0.98, 0, '#9aa4ad'), box(0.04, 0.4, 0.04, 0.24, 1.08, 0.31, '#8a949d'), box(0.04, 0.4, 0.04, 0.24, 0.5, 0.31, '#8a949d')],
  bed: () => [
    box(1.6, 0.26, 2, 0, 0.04, 0, WOOD), box(1.6, 0.85, 0.09, 0, 0, -0.97, DARK_WOOD), box(1.5, 0.2, 1.9, 0, 0.28, 0.03, WHITE), box(1.56, 0.12, 1.3, 0, 0.4, 0.34, '#6f8fd0'), box(1.56, 0.13, 0.26, 0, 0.4, -0.22, '#dfe7f7'),
    box(0.6, 0.13, 0.36, -0.37, 0.48, -0.66, WHITE), box(0.6, 0.13, 0.36, 0.37, 0.48, -0.66, WHITE),
  ],
  nightstand: () => [box(0.4, 0.42, 0.38, 0, 0, 0, WOOD), can(0.03, 0.2, 0, 0.42, 0, METAL), can(0.13, 0.17, 0, 0.58, 0, '#ffe3a0')],
  wardrobe: () => [box(1.3, 1.65, 0.53, 0, 0, 0, '#efe8da'), box(0.02, 1.55, 0.02, 0, 0.05, 0.27, '#b9ab93'), box(0.03, 0.26, 0.04, -0.08, 0.75, 0.28, DARK_WOOD), box(0.03, 0.26, 0.04, 0.08, 0.75, 0.28, DARK_WOOD)],
  desk: () => [
    box(1.3, 0.05, 0.62, 0, 0.7, -0.27, WOOD), box(0.06, 0.7, 0.56, -0.6, 0, -0.27, WHITE), box(0.4, 0.7, 0.56, 0.43, 0, -0.27, WHITE), box(0.66, 0.4, 0.04, -0.08, 0.86, -0.42, INK), box(0.6, 0.34, 0.02, -0.08, 0.89, -0.39, '#7fb2e0'),
    box(0.14, 0.12, 0.1, -0.08, 0.75, -0.42, INK), box(0.44, 0.02, 0.14, -0.08, 0.75, -0.16, WHITE), can(0.24, 0.08, -0.08, 0.42, 0.28, '#d9604c'), can(0.05, 0.42, -0.08, 0, 0.28, INK), box(0.42, 0.45, 0.07, -0.08, 0.5, 0.5, '#d9604c'),
  ],
  bath: () => [box(1.6, 0.5, 0.72, 0, 0, 0, WHITE), box(1.42, 0.02, 0.54, 0, 0.5, 0, '#8fd0e4'), box(0.05, 0.2, 0.05, -0.7, 0.5, 0, METAL), box(0.2, 0.04, 0.05, -0.62, 0.68, 0, METAL)],
  sink: () => [box(0.62, 0.7, 0.36, 0, 0, 0, '#8db0bd'), box(0.65, 0.1, 0.42, 0, 0.7, 0, WHITE), box(0.42, 0.01, 0.24, 0, 0.8, 0.03, '#cfe6ee'), box(0.04, 0.14, 0.04, 0, 0.8, -0.15, METAL), box(0.55, 0.6, 0.03, 0, 1.05, -0.2, '#bfe0ee')],
  toilet: () => [box(0.38, 0.4, 0.16, 0, 0.36, -0.22, WHITE), can(0.18, 0.36, 0, 0, 0.08, WHITE), can(0.21, 0.05, 0, 0.36, 0.08, '#e3e8ea')],
  bench: () => [box(0.9, 0.4, 0.32, 0, 0, 0, WOOD), box(0.86, 0.08, 0.3, 0, 0.4, 0, '#d9604c')],
  shelves: () => [
    ...[0.1, 0.6, 1.1].map((up) => box(1, 0.04, 0.38, 0, up, 0, METAL)), ...[-0.48, 0.48].map((x) => box(0.04, 1.3, 0.38, x, 0, 0, '#8a949d')),
    box(0.34, 0.26, 0.28, -0.24, 0.14, 0, '#c99a62'), box(0.3, 0.3, 0.28, 0.2, 0.64, 0, '#4f79c4'), box(0.36, 0.22, 0.28, -0.2, 0.64, 0, '#c99a62'), box(0.3, 0.2, 0.26, 0.1, 1.14, 0, '#d9604c'),
  ],
  boxes: () => [box(0.42, 0.36, 0.42, -0.17, 0, 0, '#c99a62'), box(0.34, 0.28, 0.34, 0.21, 0, 0.02, '#b98a54'), box(0.3, 0.24, 0.3, -0.14, 0.36, 0, '#d4a870')],
  cabinet: () => [box(1, 0.82, 0.58, 0, 0, 0, '#f1ede2'), box(1.01, 0.06, 0.62, 0, 0.82, 0, '#565c66'), ...[-0.25, 0.25].map((x) => box(0.03, 0.18, 0.03, x, 0.5, 0.3, METAL))],
  shower: () => [
    box(0.9, 0.06, 0.9, 0, 0, 0, WHITE), box(0.78, 0.01, 0.78, 0, 0.06, 0, '#cfe6ee'), box(0.04, 1.6, 0.04, 0, 0.06, -0.42, METAL), box(0.24, 0.04, 0.24, 0, 1.62, -0.3, METAL),
    box(0.03, 1.4, 0.88, 0.43, 0.06, 0, '#bfe0ee'),
  ],
  washer: () => [box(0.6, 0.85, 0.58, 0, 0, 0, WHITE), box(0.6, 0.12, 0.01, 0, 0.71, 0.295, '#d5dbe0'), box(0.36, 0.36, 0.02, 0, 0.22, 0.29, '#8a949d'), box(0.26, 0.26, 0.03, 0, 0.27, 0.29, INK)],
  lounger: () => [box(0.66, 0.08, 1.2, 0, 0.26, 0.24, '#f3ead6'), box(0.56, 0.26, 1.1, 0, 0, 0.24, WOOD), box(0.66, 0.45, 0.1, 0, 0.3, -0.38, '#f3ead6')],
  car: () => [
    box(1.76, 0.5, 4.1, 0, 0.28, 0, '#5b86b8'), box(1.56, 0.46, 2.1, 0, 0.78, -0.25, '#2f3c4d'), box(1.5, 0.06, 1.8, 0, 1.24, -0.25, '#5b86b8'),
    ...[-0.8, 0.8].flatMap((x) => [-1.25, 1.25].map((z) => box(0.2, 0.58, 0.6, x, 0, z, INK))), ...[-0.6, 0.6].flatMap((x) => [box(0.34, 0.12, 0.03, x, 0.52, 2.05, '#fff3c4'), box(0.34, 0.12, 0.03, x, 0.52, -2.05, '#d9604c')]),
  ],
  tree: () => [can(0.1, 1, 0, 0, 0, DARK_WOOD, 6), leaves(0.62, 0, 1.4, 0, '#4f9a55'), leaves(0.42, 0.34, 1.75, 0.12, '#62ad62'), leaves(0.38, -0.32, 1.7, -0.14, '#5aa45c')],
  bush: () => [leaves(0.34, 0, 0.26, 0, '#4f9a55'), leaves(0.24, 0.2, 0.2, 0.16, '#62ad62')],
};

/** A piece's blocks around its middle, its back at the negative z. */
export function partsOf(piece: Piece): Part[] {
  return PIECES[piece]();
}

/** The wallpaper of each kind of room. */
export const WALLPAPER: Record<RoomKind, string> = {
  living: '#c9d8c0', kitchen: '#f6e3ae', bedroom: '#cfd3ee', office: '#c4dbe2', bathroom: '#bfe3ea', toilet: '#cdeae4', hall: '#f1d9c6', landing: '#ece3d2', stairs: '#ece3d2',
  storage: '#dcdcd8', terrace: '#eee6d8', garden: '#d8e6c6', other: '#eee6d8',
};

