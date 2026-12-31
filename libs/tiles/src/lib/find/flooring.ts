/** What a room is for, which says how it looks on the model of the house. */
export type RoomKind =
  | 'bathroom' | 'toilet' | 'kitchen' | 'bedroom' | 'office' | 'storage' | 'stairs' | 'landing' | 'hall' | 'terrace' | 'garden' | 'living' | 'other';

/** What a room's floor is made of. */
export type Flooring = 'boards' | 'herringbone' | 'tiles' | 'stone' | 'checkered' | 'carpet' | 'concrete' | 'deck' | 'grass' | 'paving';

// Companion's plan only has names, so those tell what a room is, in the languages HomeyDash speaks. The first that fits counts:
// a bedroom on the garden side is a bedroom, and the cupboard under the stairs is a cupboard.
const KINDS: [RegExp, RoomKind][] = [
  [/toilet|\bwc\b|restroom|powder room/, 'toilet'],
  [/bath|bad(kamer)?\b|shower|douche|laundry|wasruimte|washok|sauna/, 'bathroom'],
  [/kitchen|keuken|pantry|scullery|utility/, 'kitchen'],
  [/bed ?room|slaap|\bkid|\bchild|kinder|baby|nursery|guest|logeer|dressing|walk-?in/, 'bedroom'],
  [/garage|carport|berging|schuur|\bshed\b|storage|opslag|kelder|basement|cellar|workshop|werkplaats|meterkast|(trap|voorraad)kast|closet|cupboard|boiler|techni/, 'storage'],
  [/landing|overloop/, 'landing'],
  [/stair|\btrap/, 'stairs'],
  [/\bhal\b|hall|entree|entrance|entry|foyer|portaal|vestibule|corridor|\bgang\b|porch/, 'hall'],
  [/balcon|balkon|terras|terrace|patio|veranda|\bdeck\b/, 'terrace'],
  // Not a garden room.
  [/(tuin|garden|yard|gazon|lawn)$/, 'garden'],
  [/office|werkkamer|kantoor|study|studeer|studio|hobby/, 'office'],
  [/living|lounge|woon|zitkamer|sitting|dining|eetkamer|salon/, 'living'],
];

const FLOORS: Record<RoomKind, Flooring> = {
  bathroom: 'tiles', toilet: 'tiles', kitchen: 'stone', bedroom: 'carpet', office: 'boards', storage: 'concrete', stairs: 'boards', landing: 'carpet',
  hall: 'checkered', terrace: 'deck', garden: 'grass', living: 'herringbone', other: 'boards',
};

/** What a room most likely is, going by its name. */
export function roomKindOf(name: string): RoomKind {
  const room = name.trim().toLowerCase();
  return KINDS.find(([pattern]) => pattern.test(room))?.[1] ?? 'other';
}

/** The floor a room most likely has, going by its name; boards when the name doesn't tell. */
export function flooringOf(name: string): Flooring {
  return FLOORS[roomKindOf(name)];
}
