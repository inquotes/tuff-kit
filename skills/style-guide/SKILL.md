---
name: style-guide
description: How the owner's Minecraft builds should look - how to mass the volumes, shape the roof, show the structure and add signs of life, and which Palette blocks take which role (base, frame, infill, roof, trim, accent). Use when choosing blocks for, shaping, or reviewing a Minecraft build or its Renders.
---

# Style guide

Covers the **exterior** of houses and other medium buildings: cottages, barns, towers, workshops, farm buildings. The inside stays unfurnished but has to work: floors, a staircase between storeys, a fireplace behind each chimney (principle 13).

The rules are in [principles.md](principles.md), distilled from the owner's Feedback on reference builds. Read all of it before planning: principles 1-7 shape the build, 8-12 choose its blocks, 13 makes the inside work. The Brief and the owner's Feedback win over any principle they contradict; say so in the Version's notes when that happens.

## Read the block data, not the block names

Every principle works on numbers from the block catalog. Read them with the `catalog` command, run from the tuff-kit checkout:

- `node buildkit/bin/tuff-kit.ts catalog --build <build folder>` lists the Build's Palette, Families darkest first. Each Family gets a line with its value, colour, hue and chroma, then one row per `full` and `pillar` block, darkest first, with its value, colour and busy, then its shaped blocks (stairs, slab, fence and so on). This is the ladder of step 2.
- `node buildkit/bin/tuff-kit.ts catalog <block or Family>` looks up one name. For a block it prints its Family, shape, value, colour, hue, chroma, busy and properties; for a Family, the same rows as above. A wrong name gets suggestions.

Underneath is `blocks.json` in the per-version cache: `~/.cache/tuff-kit/<Target version>/blocks.json` (Windows: `%LOCALAPPDATA%\tuff-kit\<version>\blocks.json`). Read it for anything the command doesn't show, such as every `full` block within a value and hue range when a mix needs more blocks than the Palette has. It holds one Family or block per line, so `grep '^    "spruce"'` finds the Spruce Family and `grep '"family":"spruce"'` its blocks.

- **value**: lightness, 0 (black) to 100 (white). Most principles are about value.
- **hue** (degrees) and **chroma** (0 grey, about 30 clearly coloured). Below chroma 5 the hue means nothing: the block is grey.
- **busy**: 0 flat (concrete 0.01) to 1 noisy (bookshelf 0.9); smooth stone is 0.15, cobblestone 0.45.
- **shape**: `full`, `pillar` (logs, wood), `stairs`, `slab`, `wall`, `fence`, `door`, `trapdoor`, `pane` and more. A full block's `variants` names its stairs, slab and so on.

A Family's own `value` is only its representative block (planks, or the plain stone); its `valueRange` shows how far its members spread. Inside a Family the spread can be wide: spruce planks are 38.5, spruce logs 17.3.

## Steps

1. **Plan the shape** from principles 1-7, before any block is chosen: the volumes and where each stands, the storeys and their heights, the roof (ridges, dormers, chimney), where the structure shows, the entrance, and inside, the staircase and the fireplace (principle 13). Done when the plan names at least two volumes, gives every one its size and height, and fits any size limits in the Brief.
2. **Build the ladder.** List every `full` and `pillar` block of the Palette's Families with its value and busy and its Family's hue and chroma, sorted by value. Done when every Family in the Palette has its rows.
3. **Assign roles** from the ladder, following principles 4 and 8-12: base, frame, infill, roof, roof trim, accent. The frame, the trim and the accent get one block each; base, infill and roof get the three to five blocks of principle 10. Shaped parts (stairs, slabs, fences, trapdoors, doors) come from those blocks' `variants` or the same Family.
4. **Write the plan** into the Version's notes: the shape plan, then each role with its blocks and their values, and the value gap between roles that touch (base-infill, frame-infill, infill-roof, roof-frame).
5. **Check every Render** against the **Check** line of every principle, using the View it names. Done when each check passes, or the notes say why it doesn't.
