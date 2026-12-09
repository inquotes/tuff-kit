# tuff-kit

A toolkit for designing, generating and showing Minecraft builds: a renderer, a building library, skills and palettes that share one vocabulary.

## Schematics

**Schematic**:
A `.litematic` file holding one build as one or more Regions.
_Avoid_: structure, save, litematic (as a noun for the build)

**Region**:
A named box of blocks inside a Schematic, placed at an offset from the Schematic's origin. Regions may overlap.
_Avoid_: area, selection, sub-schematic

**Block-state table**:
The list of distinct block states a single Region uses, which its blocks refer to by index. Litematica calls this a "palette"; we don't.
_Avoid_: palette, block palette

**Target version**:
The Minecraft release whose game files the tools read block definitions, models and textures from (currently 26.3).
_Avoid_: game version, MC version

**Unknown block**:
A block ID that the Target version doesn't define, such as a block from a newer release or a mod.
_Avoid_: missing block, invalid block, error block

## Building

**Palette**:
A short, hand-picked list of blocks a build is meant to use. Only ever this; never a Region's Block-state table.
_Avoid_: block list, material list

## Rendering

**View**:
A named camera setup defined relative to the build (direction, projection, framing and aspect), so it applies to any Schematic regardless of size.
_Avoid_: camera, angle, preset, shot

**Render**:
One image of one Schematic seen from one View.
_Avoid_: screenshot, snapshot, picture

**Sample**:
A Schematic kept together with in-game reference screenshots, used to judge whether Renders look like the game.
_Avoid_: fixture, test file, example
