# buildkit

buildkit is the library a Build's script (`build.ts`) uses to make a Minecraft build as a Litematica Schematic (`.litematic`). The script places blocks and pieces (walls, frames, doors, roofs). Saving runs the hard checks and writes the Schematic. You then Render it to PNGs, look at them, edit the script and run it again. When it is right, `tuff-kit make-version` turns it into the Build's next numbered Version.

The **Workspace** holds `palettes/` and `builds/`. A **Build** is one folder, `builds/<name>/`, holding `brief.md`, `build.ts`, its Versions and a `scratch/` folder. The **Brief** gives the idea, Build type, validation preferences, any size limits and a **Palette** (optional for Technical). A Palette is a list of **Families**. A Family is one material in every shape (`spruce` = spruce planks, logs, stripped logs, stairs, slabs, fences, doors…). The Target version is Minecraft 26.3.

## Running a build script

```sh
cd <workspace>/builds/cottage
node build.ts            # saves scratch/cottage.litematic and prints a summary
node <tuff-kit>/buildkit/bin/tuff-kit.ts render scratch/cottage.litematic --out scratch
```

`<tuff-kit>` is the tuff-kit checkout; the summary prints the exact render line. Run with plain `node` (no flags, no build step). The script must be deterministic: the same script must always give the same Schematic. Use `mix` and `gradient` for randomness, never `Math.random()` or the clock.

## Testing a technical Build

An absent `buildType` means Architectural. Technical Builds use only functional components. Both combines a mechanism with architecture. Validation defaults on for Technical and Both. Follow any explicit `validation` settings in the Brief.

For requested checks, write [a simulation profile](../docs/simulation.md) at `scratch/simulation.json` and use `tuff-kit simulate scratch/<name>.litematic` to measure container gains or first-seen spawn positions, or both, in a disposable Java 26.3 GameTest world. Repair and retest before making the Version. Then run `tuff-kit simulate <name>_vNNN.litematic` on the numbered file. Only that trial can verify the Version. Record actual results, failures and unsupported checks in the notes.

## Coordinates

Minecraft's axes: **+x is east, +y is up, +z is south**. **The front of a build is its south face** (highest z); the fixed Views look at it from the south. Positions are `[x, y, z]` arrays of whole numbers. Use any coordinates you like: saving moves the build so its lowest north-west corner is `(0, 0, 0)`, and messages use your own coordinates. Boxes are given by two corners, both included, in any order, as in `/fill`.

Width is x, height is y and depth is z. If the Brief omits `size`, choose dimensions from the idea and references. A limit of `19 x auto x 20` allows up to 19 in x and 20 in z with height left open. A limit of `9x12x11` means at most 9 in x, 12 in y and 11 in z. The Build is never turned to make it fit.

## Writing blocks

A block is a string, the block ID with optional properties: `'spruce_planks'`, `'spruce_stairs[facing=north,half=top]'`, `'minecraft:glass_pane'`. Every block and property is checked against the Target version. A wrong name throws with near names (`Unknown block "spruce_stair". Did you mean spruce_stairs…`); a wrong property throws with the allowed ones. `'air'` removes a block. A **Family ID** used as a block means the Family's main block: `'spruce'` is `spruce_planks`, `'cobblestone'` is `cobblestone`.

Look blocks up with `tuff-kit catalog` (below). Value is lightness, CIELAB L* from 0 (black) to 100 (white).

### What buildkit works out for you

Litematica pastes block states exactly as written, so before saving, buildkit sets what the game would set for a player, from each block's final neighbours:

- **Stairs** `shape`: straight, or inner or outer corners where stairs meet at right angles.
- **Fences, glass panes, iron bars**: their `north/east/south/west` sides join neighbours as in game (fences join fences, fence gates in line and full block faces; panes join panes, bars, walls and full faces).
- **Walls**: each side `none`, `low` or `tall` (tall under a full block), and the `up` post (at ends, corners and lone walls, not along straight runs).
- **Fence gates**: `in_wall` when between walls.
- **Doors**: a door block placed alone gets its upper half; `hinge` is `right` when another door is on its left (a double door), else `left`.
- **Every other property you leave out** gets the game's default: `axis=y`, `facing=north`, `half=bottom`, `type=bottom`, `open=false`…

A property you write yourself is always kept. So write `facing` and `half` for stairs, and leave `shape` out unless you want a specific one. Not worked out: chests (single/double), beds, tall plants, redstone, vines, snowy grass, leaf `distance`, `waterlogged` (not supported).

## API

```ts
import { openBuild } from 'buildkit';
const b = await openBuild(import.meta.dirname);
```

`openBuild(dir)` reads `brief.md`, any selected Palette, the block catalog and the data version. `b.brief`, `b.palette` and `b.catalog` are there to read. A Palette can be a name from `<workspace>/palettes/` or a built-in ID such as `builtin:mosswood`. Both work with `catalog --palette` and `catalog --build`. A Technical Brief can omit `palette`, in which case `b.brief.palette` is an empty string and `b.palette` is `undefined`.

Types: `Pos = [x, y, z]`; `Material = string | Mix` (a block, a Family ID, or a Mix); `Direction = 'north' | 'east' | 'south' | 'west'`. Everything that places blocks returns `b`, apart from `gableRoof`.

### Blocks and boxes

| Call | What it does |
|---|---|
| `b.setBlock(pos, material)` | One block. |
| `b.fill(from, to, material)` | Every block of the box. `'air'` clears it. |
| `b.getBlock(pos)` | The block there as placed (`'spruce_stairs[facing=north]'`), or `undefined` for an empty spot (never `'air'`). |
| `b.isEmpty(pos)` | `true` when nothing is placed there. |
| `b.blocks()` | Every placed block as `[pos, block]`, sorted. |
| `b.hollowBox(from, to, material, { top?, bottom? })` | The shell of the box: four walls, plus the top and bottom faces unless `top: false` / `bottom: false`. The inside is cleared to air. |
| `b.floor(from, to, material)` | One horizontal layer (both corners at the same y). |

### Starting occupants

`b.addEntity(pos, id, nbt?)` places a starting entity in both scratch and numbered Schematics. Use fractional script coordinates inside the box defined by the blocks. Saving shifts the position by the same minimum corner as the blocks. The writer supplies the root entity ID and position. Use typed NBT for additional data such as passengers.

```ts
import { nbt, TAG_COMPOUND } from 'buildkit';

b.addEntity([2.5, 1, 1.5], 'oak_boat', nbt.compound({
  Passengers: nbt.list(TAG_COMPOUND, [nbt.compound({ id: nbt.string('minecraft:chicken') })]),
}));
```

The block catalog does not validate entity types or behavior. Check the occupant list and mounts in the simulation evidence. Explain any manual stocking needed for survival use.

### Pieces

**`b.frame(from, to, material, { postEvery?, postsAt?, beamsAt?, beams? })`**: a timber frame on the edges of the box. Vertical posts from the bottom to the top: always at the four corners, plus every `postEvery` blocks along each wall, counted from the west or north corner (default 0: corners only). `postEvery: { x: 3, z: 4 }` spaces the north and south walls (which run along x) apart from the east and west walls. `postsAt` puts posts at exact coordinates on the walls it names, instead of the spacing: x on the north and south walls, z on the east and west walls. `{ south: [1, 3] }` puts posts either side of a door at x = 2. Horizontal beams along the four edges at each y in `beamsAt` (default: the bottom and the top). `beams` gives a different block for the beams. Logs and other blocks with an `axis` are turned to run along their post or beam. A Family ID means its log (`'spruce'` → `spruce_log`). Fill the panels between the posts first, then the frame on top.

**`b.door(pos, material, { outside, hinge?, open? })`**: a door, both halves, lower half at `pos`. `material` is a door or anything of its Family (`'spruce'`, `'spruce_door'`). `outside` is the side of the wall that faces out: the door sits flush with that face and opens inward. A front door is `{ outside: 'south' }`. Two doors side by side make a double door.

**`b.window(from, to, material, { outside?, setBack?, reveal? })`**: fills a flat rectangle in a wall (the corners share x or share z) with `material`: `'glass_pane'` (panes join up by themselves) or `'air'` for an open hole. `{ outside: 'south', setBack: 1 }` sets it 1 block back from the wall face: the rectangle becomes air and the window goes 1 block further in. Around it, behind the face, a reveal lines the recess beside, above and below the window, where nothing is placed yet. A pane with no reveal beside it draws as a thin post. A set-back window and its reveal take a row of cells inside the room, at window height. The reveal is the wall-face block next to each spot, or `reveal` for one block (or Mix) all round.

**`b.gableRoof(from, to, material, { ridge?, overhang?, gable?, cap? })`** → `{ eaveY, ridgeY }`: a gable roof of stairs. `from` and `to` are the corners of the **walls' top layer** (same y). From there:
- The slopes rise one block per block from the eaves to the ridge. The eaves hang `overhang` blocks (default 1) out past the walls on all four sides, and `overhang` blocks lower than the first course on the walls. So with overhang 1, the eave stairs are level with the walls' top layer, and the course above the wall line sits on the walls. The walls must reach `from.y`, or the roof doesn't close: saving warns if it doesn't.
- `ridge` is the axis the ridge runs along, `'x'` or `'z'`; default the longer side (x when square). The front (south) face shows a slope when the ridge is `'x'` and a gable when it is `'z'`.
- On an odd span (walls' width across the ridge plus 2 × overhang), the ridge is a row of bottom slabs (`cap: 'slab'`, default) or full blocks (`cap: 'full'`). On an even span the two top rows meet back to back.
- The two triangular gable ends above the walls are filled with `gable` (default the material's full block, e.g. spruce planks), only where nothing is placed yet. `gable: false` leaves them open. They sit in the plane of the end walls (`from`'s and `to`'s x or z), not out under the overhang. For timbers in a gable, place them before the call (the gable fills around them) or `setBlock` over the gable after it.
- Stairs, slabs and full blocks all come from `material`: `'spruce'`, `'spruce_planks'` and `'spruce_stairs'` all mean spruce stairs with a spruce-slab ridge. A Mix of full blocks gives each position the stairs of its pick.

**`b.ledge(from, to, material, { shape? })`**: a ring of stairs one block outside the edges of a box, on its layer (both corners at the same y): the ledge of a base that sticks out 1 block. The stairs face the box, so they step down away from the wall, and the corners become outer corners by themselves. `shape: 'slab'` makes a ring of bottom slabs instead. `material` is a Family, a block of one or a Mix (`'cobblestone'` → cobblestone stairs). It overwrites what is there. Around walls at x 0..6, z 0..8: `b.ledge([0, 0, 0], [6, 0, 8], 'cobblestone')` puts stairs at x = -1 and 7 and z = -1 and 9, at y = 0; to sit them on top of a projecting course at y = 0, give y = 1.

### Materials

**`b.mix(blocks, { seed?, clumps? })`** → `Mix`: a random mix for texture. `blocks` is a list (equal shares), `['cobblestone', 'mossy_cobblestone']`, or weights, `{ cobblestone: 3, mossy_cobblestone: 1 }`. The heaviest block fills; the others come in clumps of 2-6 touching blocks, never single dots, at about their share. When the others add up to more than a third (50/30/20), they come in larger patches instead. `clumps: false` picks every block on its own (scattered dots). Each position's pick depends only on the seed (default 0) and the position, so reruns and edits elsewhere never reshuffle it.

**`b.gradient(blocks, { from, to, axis?, noise?, clumps?, seed? })`** → `Mix`: the blocks sorted by value (dark to light; give them in any order), darkest at coordinate `from` and lightest at `to` along `axis` (default `'y'`), in equal bands. `noise` is how far blocks reach across the band edges, in bands (default 0.5; 0 for straight edges). The edges wave and blocks cross them in patches; `clumps: false` crosses them one block at a time (dots). For "dark at the bottom": `b.gradient(['cobbled_deepslate', 'tuff', 'andesite'], { from: 0, to: 4 })`.

**`b.shaped(material, shape, props?)`**: the same material in another shape, with optional properties. `b.shaped('spruce', 'stairs', { facing: 'east' })` → `'spruce_stairs[facing=east]'`; `b.shaped('cobblestone', 'wall')`; `b.shaped('spruce_planks', 'slab', { type: 'top' })`. On a Mix it gives a Mix. Shapes: `full`, `pillar`, `stairs`, `slab`, `wall`, `fence`, `fence_gate`, `door`, `trapdoor`, `pane`, `bars`, `button`, `pressure_plate`, `sign`, `wall_sign`, `carpet`. If the Family has no such shape, the error lists the shapes it has.

A `Mix` has `mix.at(pos)`, which gives its block for a position. A Mix, or `b.shaped(mix, …)`, goes straight into `setBlock`, `fill` and every piece: each position gets the Mix's pick for that position.

### Saving

**`await b.save()`** finishes the block states, runs the hard checks, writes `scratch/<build>.litematic` and prints a summary:

```
Saved scratch/cottage.litematic
  size     9 x 10 x 11 (W x H x D, x y z); the Brief allows 9 x 12 x 11
  corner   your (-1, 0, -1) is (0, 0, 0) in the Schematic
  blocks   345: spruce 189, cobblestone 60, dark_oak 34, glass 28 (not in Palette), …
Checks:
  ok    palette   bridging blocks from outside the tudor-cottage Palette (allowed, strict: false): glass 28
  ok    size      9 x 10 x 11 (W x H x D) fits the Brief's 9 x 12 x 11
  ok    floating  nothing floating (ground: y=0)
All hard checks passed.
Render: node …/tuff-kit.ts render …/scratch/cottage.litematic --out …/scratch
```

It still writes when a check fails (so you can Render it), but the script then exits with code 1. A scratch save is never a Version. Call `save()` exactly once, at the end. `b.schematic()` gives the same result without writing anything.

**Hard checks** (a Version can't be made unless all pass):
- **palette** applies only when a Palette is selected. Air is always allowed. With `strict: true`, any Family outside the Palette fails. With `strict: false`, other Families are allowed as bridging blocks and listed with their counts. Glass is a Family too.
- **size**: measures the box around every placed block (overhangs, chimneys and steps included) and checks each maximum the Brief specifies.
- **floating**: every block joins the ground through other blocks, face to face (touching only at an edge or corner doesn't count). The ground is the lowest layer of placed blocks. Failures list each loose group with its position.

Warnings (they don't block a Version) point at things that are allowed but probably wrong, such as walls that stop short of the roof or a door with no room for its upper half.

## Making the Version

Once per Run, when the Build is right:

```sh
node <tuff-kit>/buildkit/bin/tuff-kit.ts make-version <workspace>/builds/cottage
```

This runs `build.ts` twice. It refuses, and writes nothing, if a hard check fails, if the two runs give different Schematics, or if the script calls `save()` other than once. Otherwise it writes the next numbered Schematic and notes, for example `cottage_v001.litematic` and `cottage_v001.notes.md`. It never overwrites a file. Leave the generated facts alone and **fill in each `AGENT` section**, including functional validation when requested.

## Commands

All are run as `node <tuff-kit>/buildkit/bin/tuff-kit.ts <command>`; `--help` after any command gives its options.

| Command | Use |
|---|---|
| `render <file.litematic> --out <dir> [--views a,b] [--size WxH]` | Renders the four fixed Views (`front-left`, `front-right`, `top-down`, `side`) to `<dir>/<name>.<view>.png`. `--views` replaces that list, it doesn't add to it. |
| `catalog --build <dir>` | Lists the selected Palette's Families darkest first, or reports that no Palette is selected. `--palette <name>` lists any Palette. |
| `catalog <family-or-block>…` | One Family (its blocks darkest first) or one block (Family, shape, value, colour, properties and their values). |
| `make-version <build-dir>` | Makes the next Version (above). |
| `simulate <file.litematic> [--profile <file.json>] [--server-jar <path>]` | Tests a scratch Schematic or an existing Version. See [simulation](../docs/simulation.md) for defaults and evidence. |
| `init <dir>` | Creates a Workspace that build scripts can import buildkit from. |

## Example

A 7 x 9 cottage with a stone base, a timber frame and a spruce roof. The walls are x 0..6 and z 0..8; the front door is on the south wall (z = 8).

```ts
import { openBuild } from 'buildkit';

const b = await openBuild(import.meta.dirname);

// Stone base: floor slab and first course, a little moss.
const stone = b.mix({ cobblestone: 5, mossy_cobblestone: 2, andesite: 1 }, { seed: 7 });
b.fill([0, 0, 0], [6, 0, 8], stone);
b.hollowBox([0, 1, 0], [6, 1, 8], stone, { top: false, bottom: false });

// Light infill, slightly darker low down, then the frame over it.
const infill = b.gradient(['white_concrete', 'calcite', 'diorite'], { from: 2, to: 5, seed: 3 });
b.hollowBox([0, 2, 0], [6, 5, 8], infill, { top: false, bottom: false });
b.frame([0, 2, 0], [6, 5, 8], 'dark_oak_log', { postEvery: 3, postsAt: { south: [1, 3] }, beamsAt: [2, 5], beams: 'stripped_spruce_log' });
b.floor([1, 0, 1], [5, 0, 7], 'spruce_planks');

// Door (between the posts at x = 1 and 3), step, and windows between the posts.
b.door([2, 1, 8], 'spruce', { outside: 'south' });
b.setBlock([2, 0, 9], b.shaped('cobblestone', 'stairs', { facing: 'north' }));
b.window([4, 3, 8], [5, 4, 8], 'glass_pane');
for (const z of [1, 4]) {
  b.window([0, 3, z], [0, 4, z + 1], 'glass_pane');
  b.window([6, 3, z], [6, 4, z + 1], 'glass_pane');
}

// Roof on the walls' top layer (y = 5), ridge running north-south, gable at the front.
b.gableRoof([0, 5, 0], [6, 5, 8], 'spruce', { ridge: 'z' });

// Fence brackets under the eaves.
for (const z of [0, 8]) {
  b.setBlock([-1, 4, z], 'spruce_fence');
  b.setBlock([7, 4, z], 'spruce_fence');
}

await b.save();
```
