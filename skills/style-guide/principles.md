# Principles

Each principle is a rule, the numbers that make it concrete, and a **Check** to run on the Renders. Values quoted as examples come from the 26.3 catalog; read the current ones from `blocks.json`.

Two gaps in value come up throughout:

- a **step** is at most **8** between neighbouring blocks: they blend into one surface or one gradient;
- a **jump** is at least **15**: they read as two separate shapes.

A gap between 8 and 15 is neither; pick which one you want and move the blocks toward it.

## 1. Choose by colour and value, never by material

A block's role comes from its value, hue, chroma and busyness, not from being "stone" or "wood". Any block whose numbers fit a role can take it: a pale wood can be infill, a dark stone can be a roof.

- Large surfaces (infill, roof) look best at busy 0.1-0.35. Below 0.05 they read as flat plastic (white concrete is 0.01), so mix in a busier neighbour one step away; above 0.5 they look noisy on a small house.
- The base may be busier (cobblestone 0.45, mossy cobblestone 0.62): it is small and carries the wear.

**Check:** in the notes, every role names its blocks with their numbers, and the reason for each choice is a number, not a material.

## 2. Stone base, wood frame, light infill

The house stands on a stone-coloured base, has a darker frame of posts and beams, and fills the panels between them with the lightest blocks of the Palette.

- **Base:** mid-to-dark grey blocks (value about 30-57). On a one-storey cottage, 1-2 blocks tall and never more than a third of the wall height. On a two-storey house, the whole ground floor.
- **Frame:** pillar blocks (logs, stripped logs, wood) as posts at every corner and every 3-4 blocks along a wall, beside door and window openings, plus a horizontal beam along the top of the walls and at each floor line. Posts stand on the base. On a one-storey house the beam on top of the base is optional; leave it out when it would make the panels under 3 blocks tall.
- **Infill:** the lightest blocks of the Palette (value about 75-95), a **jump** above the frame so the timber pattern shows.

**Check:** a front three-quarter View shows three bands, base, framed walls, roof, and on every wall the posts divide the infill into panels no wider than 4 blocks.

## 3. Dark at the bottom, light at the top

Light falls from above, so the walls get lighter going up. Choose one light direction for the whole build, roof included.

- The base is darker than the infill. Inside the base, put its darkest block in the bottom course and its lightest in the top course.
- Under the eaves and in inside corners the infill may darken by one **step** to fake shadow; everywhere else it stays at its lightest.
- On the roof, the eaves may be a step darker than the ridge.

**Check:** in the side View, leaving out the frame, the walls get lighter or stay level from the ground up to the eaves, apart from the one-step shadow right under them.

## 4. Gradients in small steps

Blocks that touch and are meant to blend sit at most a **step** apart. To join two blocks a jump apart, put in-between blocks so each gap is a step. Take them from the Palette's Families first; when the Palette has `strict: false`, one outside block may bridge a gap no Palette block fills.

- Mix only blocks close in more than value: greys (chroma under 5) with greys; coloured blocks within about 20 degrees of hue; busy within about 0.2. Blocks with the same value and very different busyness read as a patch, not a blend.
- Example base gradient, bottom to top: tuff 45.8, mossy cobblestone 48.7, cobblestone 53.3, andesite 56.7 (steps of 3-5).

**Check:** in a front three-quarter View, every mixed surface reads as one material from a distance, with no lone block or stripe standing out.

## 5. Texture: little, in clumps, where wear happens

A small house needs little mixing; use it only where a surface still looks flat after the frame and depth are in.

- Mix about 75/25, or 50/30/20 for three blocks.
- Place the minority blocks in clumps of 2-5 touching blocks, varied in size and shape, never in rows or columns and never as single scattered dots (buildkit's `b.mix` makes clumps like these by default).
- Put them where weather and wear would be: the bottom of walls, corners, under the roof. Fade them out going away from there. Mossy blocks go near the ground.

**Check:** in a front three-quarter View, the mixing gathers at the bottom and corners; the upper middle of each wall is the calmest part.

## 6. The roof contrasts with the walls

The roof is its own shape, so its main block sits a **jump** away in value from the infill, usually darker (deepslate tiles 23.1 against calcite 89.0).

- The roof and the frame may be close in value but should differ in hue: if the frame is a brown wood, make the roof and its trim grey or near-black rather than the same wood.
- Build the roof from one main block's stairs and slabs plus at most one mixing block a step away.

**Check:** in the top View, the roof's outline is crisp against the ground and walls; in a front three-quarter View, the roof reads as a separate mass from the walls.

## 7. One small pop of contrast

Give the house one spot that stands out: a block clearly different in hue (at least 60 degrees from the house's main colours, or chroma above 25 on a grey-and-brown house), or a strong value contrast if the Palette has no such hue.

- Keep it small: about 1-6 blocks in one place, near the door or a front window, where the front Views see it.
- One spot only. Everything else stays calm, paths included.
- When no Palette block contrasts in hue and the Palette isn't strict, the accent may be up to about 6 blocks from outside the Palette; name them in the notes.
- A door set back 1 block (principle 8) hides most of a door accent in the two front three-quarter Views. Depth wins: check the accent in the straight front View (`--views front`), or put it where the fixed Views show it.

**Check:** in a front three-quarter View (the `front` View for an accent on a set-back door), the eye goes to exactly one spot, and it is near the entrance.

## 8. Depth in the walls

Every wall has at least two depth planes, each 1 block apart; on a small house, 1 block is all the depth any part needs.

- Push the base out 1 block from the wall line, set the infill back 1 block behind the posts, or both.
- Top a projecting base with stairs or slabs so it reads as a ledge.
- Set windows and the door back 1 block into the wall. Use glass panes, not glass blocks; give windows a sill or shutters (trapdoors, slabs, stairs). Vary the openings; fences make poor windows.

**Check:** in both front three-quarter Views, every wall shows a shadow line at the base or along the posts, and every window and door sits back from the wall face.

## 9. The roof overhangs

The roof reaches **1 block** past the walls on every side: at the eaves and at the gable ends. Under the eaves, put supports at the posts (fences, or upside-down stairs).

- Roof height is one to two storeys of the walls below it. Stairs give a 45-degree pitch, full blocks about 63 degrees, alternating slabs about 22.5 degrees.
- A plain gable works up to about 12 blocks wide; wider than that, split it into crossing gables. An odd width puts the ridge over the middle block.

**Check:** in the side View, the roof edge sticks out past the wall line on both sides with a shadow below it; the walls are not dwarfed by the roof.
