---
name: style-guide
description: How the owner's Minecraft builds should look - which Palette blocks take which role (base, frame, infill, roof, trim, accent) and how to shape walls and roof. Use when choosing blocks for, shaping, or reviewing a Minecraft build or its Renders.
---

# Style guide

Covers the **exterior** of small houses and cottages. The inside needs only a floor, a door and hollow, walkable space; this guide has no rules for it.

The rules are in [principles.md](principles.md). The Brief and the owner's Feedback win over any principle they contradict; say so in the Version's notes when that happens.

## Read the block data, not the block names

Every principle works on numbers from the block catalog. Read them with the `catalog` command, run from the tuff-kit checkout:

- `node buildkit/bin/tuff-kit.ts catalog --build <build folder>` lists the Build's Palette, Families darkest first. Each Family gets a line with its value, colour, hue and chroma, then one row per `full` and `pillar` block, darkest first, with its value, colour and busy, then its shaped blocks (stairs, slab, fence and so on). This is the ladder of step 1.
- `node buildkit/bin/tuff-kit.ts catalog <block or Family>` looks up one name. For a block it prints its Family, shape, value, colour, hue, chroma, busy and properties; for a Family, the same rows as above. A wrong name gets suggestions.

Underneath is `blocks.json` in the per-version cache: `~/.cache/tuff-kit/<Target version>/blocks.json` (Windows: `%LOCALAPPDATA%\tuff-kit\<version>\blocks.json`). Read it for anything the command doesn't show. It holds one Family or block per line, so `grep '^    "spruce"'` finds the Spruce Family and `grep '"family":"spruce"'` its blocks.

- **value**: lightness, 0 (black) to 100 (white). Most principles are about value.
- **hue** (degrees) and **chroma** (0 grey, about 30 clearly coloured). Below chroma 5 the hue means nothing: the block is grey.
- **busy**: 0 flat (concrete 0.01) to 1 noisy (bookshelf 0.9); smooth stone is 0.15, cobblestone 0.45.
- **shape**: `full`, `pillar` (logs, wood), `stairs`, `slab`, `wall`, `fence`, `door`, `trapdoor`, `pane` and more. A full block's `variants` names its stairs, slab and so on.

A Family's own `value` is only its representative block (planks, or the plain stone); its `valueRange` shows how far its members spread. Inside a Family the spread can be wide: spruce planks are 38.5, spruce logs 17.3.

## Steps

1. **Build the ladder.** List every `full` and `pillar` block of the Palette's Families with value, hue, chroma and busy, sorted by value. Done when every Family in the Palette has its rows.
2. **Assign roles** from the ladder, following principles 1-4 and 6-7: base, frame, infill, roof, roof trim, accent, each with one main block and at most two mixing blocks. Shaped parts (stairs, slabs, fences, trapdoors, doors) come from those blocks' `variants` or the same Family.
3. **Write the role plan** into the Version's notes: each role, its blocks with their values, and the value gap between roles that touch (base-infill, frame-infill, infill-roof, roof-frame).
4. **Check every Render** against the **Check** line of every principle, using the View it names. Done when each check passes, or the notes say why it doesn't.
