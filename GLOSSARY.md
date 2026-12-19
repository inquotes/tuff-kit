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

**Family**:
Every block made of one material, in every shape: Spruce is spruce planks, logs, stripped logs and wood, and all their stairs, slabs, fences and doors. Its blocks vary in colour on purpose.
_Avoid_: material, block set, wood type, block group

**Palette**:
A short, hand-picked list of Families a Build is meant to use. Only ever this; never a Region's Block-state table.
_Avoid_: block list, material list

**Workspace**:
The private folder that holds my Palettes and Builds, kept apart from the public toolkit.
_Avoid_: project, library, vault

**Build**:
One idea being turned into a Schematic: its Brief, its build script and every Schematic made for it so far.
_Avoid_: project, job, attempt

**Brief**:
What I hand over for one Build: the idea, the Palette, limits such as size, and any reference pictures. Never the prompt itself.
_Avoid_: prompt, request, spec

**Run**:
One agent session working on a Build, from reading the Brief (and any Feedback) to handing back exactly one new Version.
_Avoid_: generation, job, attempt

**Version**:
One numbered Schematic of a Build, the single result of one Run (`cottage_v001`, `cottage_v002`…). Work in progress inside a Run is never a Version.
_Avoid_: revision, iteration, draft, generation

**Feedback**:
My notes on one Version, which the next Run reads and acts on.
_Avoid_: correction, review, comments

## Publication

**Release**:
The approved player-facing content and files for one existing Version, ready for local handoff to Web. A draft stays private in the Build folder.

**Revision**:
One numbered approval of a Build's Release. Corrected media or copy can advance the revision without changing the Schematic Version.

**Raw Ingredients**:
The base resources needed for outstanding survival items, combining shared recipe demand before rounding each batch.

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
