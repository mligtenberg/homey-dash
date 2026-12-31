# The Find devices tile shows ESPresense's devices on Companion's floor plan, through HomeyDash

The Find devices tile shows which room each phone, tag or beacon is in, and opens a map of the house with all of them on it.
[ESPresense](https://espresense.com) receivers hear the devices; ESPresense Companion works out where they are and already
holds the floors and rooms, drawn by the household. HomeyDash reads both from Companion's HTTP API: `/api/state/config` for
the plan and `/api/state/devices` for the devices it tracks. It never writes to it.

Companion is an account kind under Accounts ([ADR-0007](0007-accounts-set-up-in-management.md)): a name and an address,
checked by reading the plan before it is kept. Companion has no sign-in, so there is no key. A tile names its account in
`settings.account` (the oldest when it names none).

`EspresenseWatcher` looks every 3 seconds, or every 15 while Companion can't be reached, and pushes every house as
`Espresense` when something changed. Places are rounded to 10 cm, so a device lying still pushes nothing. Displays never
call Companion, and only get what the map draws: its config also holds MQTT settings.

HomeyDash adds three things to what Companion says:

- **Approximate.** With fewer than three receivers, or under 40% confidence, Companion puts a device on the receiver that hears
  it best. The tile then says `Near Kitchen`, and the map draws a dashed ring, rather than claiming a spot.
- **The last place.** Companion forgets where a device was as soon as nothing hears it, which is when someone goes looking.
  The watcher remembers it in memory: `Last in Kitchen · 22:12`. A restart of HomeyDash forgets it.
- **Rooms for devices in a wall.** Rooms are drawn with their walls between them, and a device placed in one has no room. It
  gets the nearest within 30 cm.

A tile shows the devices in `settings.devices`, `{ id, name? }` in order, or every device with a name when that is absent:
Companion often tracks beacons with only an id. Management lists them all with where they are now, to pick and name them.

## The model of the house

The map is a 3D model in the way of The Sims. The floors stand on top of each other as they do in the house: the top one is open,
with the walls in front cut low, and those below have their walls up. A device downstairs is seen through the floor above, with
the floor in its name. Picking a device or a floor takes the rest away and opens that floor. Dragging or the arrow keys turn it.

Companion's plan has outlines and names, no more. How the house looks comes from the household's **house file**, `house.json`
beside the database (`Espresense:HousePath` moves it): doors and windows, stairs, furniture, and what is around the rooms, such as
a garden. It describes someone's home, so it is a file of theirs and not in the code; git and the Docker image leave it out. Its
places are in Companion's own coordinates, which `HouseModelFile` turns into the map's. It is read each time a map opens
(`/api/accounts/espresense/{id}/house`), not pushed with the devices, which change every few seconds. A mistake in it is logged with
its place, and the model is then drawn as if there were no file.

What the file doesn't say is guessed: a room's name gives its floor and wallpaper (`flooring.ts`), and furniture when the file
puts none in it (`furnishing.ts`). Guessed furniture, windows and lawn are decoration.

Wall tablets are slow, so the model does next to nothing while it is shown:

- Light is worked out once, into the colours of the corners, and shadows into one picture for each floor (`mesh.ts`,
  `floor-art.ts`). What can't move by itself is one thing to draw: a house of two floors takes about a dozen draw calls.
- `house-scene.ts` draws with WebGL itself, in two small shaders, and works with WebGL 1. There is no library to load.
- It only draws when the house moves. Diamonds, names and buttons are ordinary elements above it.
- While it moves it draws fewer pixels when frames come slowly, and a tablet that is slow to start skips the opening.

The view is orthographic, so `model-layout.ts` can work out where everything is on the screen. Without WebGL the flat plan
(`house-map.ts`) takes its place.

## Considered Options

- **The ESPresense devices in Homey.** Rejected: they know the nearest receiver and a distance, not a place or a plan.
- **MQTT, which Companion publishes to.** Rejected: it needs a broker's address and password, and has no floor plan.
- **Companion's WebSocket.** Rejected for now: it pushes every device at every reading. Looking every 3 seconds is as good for
  finding something, and simpler to recover.
- **Companion's own page in a frame.** Rejected: it is an administration tool, in its own look, and shows every beacon.
- **Only a flat plan.** Built first, and replaced: a model is recognised as the house at a glance. The flat plan stays for where
  the model can't be drawn.
- **Drawing the model with CSS or SVG.** Rejected: no shadows, and walls that hide each other in the wrong order.

- **three.js.** Built first, and replaced: 150 kB to load, some 300 draw calls and live shadows for a model that hardly moves.
- **The look of the house in the database, with an editor.** Rejected for now: a file is enough for something written once.
- **Floors taken apart beside each other.** Built first, and replaced: nothing hid anything, but it wasn't the house.

## Consequences

- Rooms and floors are changed in Companion; the map follows at the next look. The house file names floors by Companion's ids, and
  places in it don't move along when the plan does.
- `Espresense:Fake=true` runs against a made-up house with one account that can't be changed, for development and tests.
