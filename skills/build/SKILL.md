---
name: build
description: Turns a Build folder's Brief, and the Feedback on its latest Version, into exactly one new Version of the Build, by writing build.ts with buildkit and checking its Renders. Use when asked to start, revise, or make a fresh take on a Build.
---

# Build

A **Run** takes one Build folder from its **Brief** (and, once there are Versions, the user's **Feedback**) to exactly one new **Version**: a numbered Litematica Schematic plus its notes. The user pasted a single line naming the Build folder and the kind of Run: **start**, **revise** or **fresh take**. Everything else you need is in this skill and the files it points at. Use the tuff-kit words (Workspace, Build, Brief, Run, Version, Feedback, Palette, Family, View, Render) as `GLOSSARY.md` at the checkout root defines them.

Your working directory is the tuff-kit checkout; every command below runs from there. The Build folder is somewhere else on disk: below, `<build>` stands for its absolute path and `<name>` for its last path segment (the Build's name, e.g. `cottage`). `node buildkit/bin/tuff-kit.ts …` is the `tuff-kit` command; `--help` after any of its commands gives the options. If a command fails for want of setup (missing packages, no client jar, no display, a sandbox), read [setup.md](setup.md).

## The Build folder

| File | Who writes it |
|---|---|
| `brief.md` | The user. The idea, the Palette, any size limits, the style, the reference pictures. |
| `refs/` | The user. Reference pictures. |
| `build.ts` | You. The script that makes the build with buildkit. |
| `scratch/` | You, and `build.ts`'s `save()`. Work in progress and check Renders; never a Version. |
| `<name>_vNNN.litematic`, `<name>_vNNN.notes.md` | `make-version` writes both; you then fill in the notes' three AGENT sections. |
| `<name>_vNNN.feedback.md` | The user, on that Version. |

You write `build.ts`, anything in `scratch/`, and the notes of the one Version this Run makes. Everything else is read-only to you: `brief.md`, Feedback files, earlier Versions and their notes, the Palette in `<workspace>/palettes/`, and every file in the tuff-kit checkout. When buildkit has a bug or lacks a piece, work around it in `build.ts` with `setBlock` and `fill`, and tell the user about the gap at the end.

**Scope:** the exterior, and an inside that works: a floor on every storey, a staircase between storeys, a fireplace behind each chimney, a door onto walkable space (style-guide principle 13). No furniture. The front of a build is its south face.

## 1. Read

Every Run reads:

- **`<build>/brief.md`**: frontmatter (`palette`, optional `size` in W x H x D order, `style`, `references`) and the idea in the user's words. Open every reference picture (`references` and anything in `refs/`) with your image-reading tool and look at it.
- **`buildkit/README.md`**, all of it: the API, the coordinates, what buildkit sets for you, the hard checks and `make-version`. It is the only API reference; read `buildkit/src/` only where it leaves you unsure.
- **The style-guide skill** (`skills/style-guide/SKILL.md` and its `principles.md`). Every decision about which block takes which role and how walls and roof are shaped comes from it; this skill doesn't repeat it.
- **`node buildkit/bin/tuff-kit.ts catalog --build <build>`**: the Palette's Families darkest first, each block with its value, colour and busyness. This is the ladder of style-guide step 2. `catalog <block>` gives one block's hue and chroma. The command also finds the Minecraft client jar and builds the block catalog, so it is the first thing to fail when setup is missing.
- **`ls <build>`**: which Versions and Feedback files exist.

Then, by kind of Run:

- **Start.** Nothing more. If `build.ts` already exists, an earlier Run stopped before making a Version: read it, keep what serves the Brief, replace the rest.
- **Revise.** Read the latest Version's notes and its Feedback (the highest `_vNNN`), and the earlier Feedback files too, so you don't undo something the user asked for before. Render the latest Version (`node buildkit/bin/tuff-kit.ts render <build>/<name>_vNNN.litematic --out <build>/scratch`) and look at it with the Feedback beside it. Then write the Feedback out as a numbered list of items, each one change the user asked for. That list is the point of the Run: every item ends either done or with a reason in the notes.
  - No Feedback file on the latest Version: ask the user what to change before building anything.
  - Check `build.ts` is still the script that made the latest Version: the facts at the top of its notes include `build.ts: sha256 <16 hex>`; compare with `sha256sum <build>/build.ts | cut -c1-16`. If they differ, someone changed it since; Render it before you edit, work from it as it is, and say so in the notes.
- **Fresh take.** Read the notes and Feedback of every earlier Version, to learn what was tried and how the user took it. Copy the current `build.ts` to `<build>/scratch/build.<name>_vNNN.ts` (the latest Version's ID) so it isn't lost, then write a new `build.ts`. The Version number simply carries on.

If the kind doesn't fit the folder (start, but Versions exist: do a fresh take; revise, but no Version exists: do a start), go by the folder and say so at the end.

## 2. Plan

Follow style-guide steps 1 to 3. Plan the shape first, then the ladder and the roles. Include the chosen dimensions and why they suit the Brief in the few lines of plan that go into the notes.

- When `size` is absent, choose all dimensions yourself. When an axis says `auto`, choose that dimension. Use the idea, scale cues, reference pictures, rooms and storeys. Don't ask the user for an estimate.
- For a typical house with no scale cues, start around **19 wide by 20 deep (X by Z)**. Adjust freely for the request. A tiny shop needs less space and a sprawling manor needs more. Work out height (Y) from the storeys, roof and chimney.
- Each number in `size` is a hard maximum for that axis, including overhangs, chimney and steps. For example, `19 x auto x 20` limits width and depth and leaves height open.

- **Revise:** plan one change per Feedback item and nothing else. The user judged the whole Version; what the Feedback leaves alone, keep, unless it is broken. Changes nobody asked for make the next Feedback harder to give.
- **Fresh take:** choose an approach that looks clearly different from every earlier Version: another roof form, footprint, massing or role assignment, not the same house in other blocks.

**When Feedback and the style guide disagree, the Feedback wins**: it is the owner's taste about this build; the style guide is their general rules. First look for a way to do what the Feedback asks that keeps the principle (asked for a spruce roof over a spruce-log frame of the same brown: spruce stairs at 38.5 are still a jump from logs at 17.3, so the roof reads as its own mass by value). If there is none, follow the Feedback and name the principle that gave way in the notes. Feedback can't override the hard checks or the scope; when an item needs that, leave it undone and say why. When an item is ambiguous, do the likeliest reading and say which one you chose.

## 3. Write build.ts

Write it against buildkit, as in the README's example. The next Run will edit this file without your memory of it, so it reads as a description of the build:

- A header comment: what the build is, where its walls run in coordinates, which face is the front.
- Named constants for the dimensions and key positions, with the geometry worked out from them rather than the same numbers repeated.
- One section per part (base, floor, walls, frame, openings, roof, chimney, details), each opening with a comment that says what the part is for and which role its blocks play. A section that answers Feedback says which item.
- Every `mix` and `gradient` with an explicit `seed`; nothing reads `Math.random()`, the clock or the environment. `make-version` runs the script twice and refuses if the two Schematics differ.
- `await b.save()` once, at the end.
- Plain TypeScript that `node` runs by stripping the types: no `enum` or `namespace`.

The Views never see inside, so check the inside from your coordinates: a floor everywhere inside the walls, the door opening onto air, at least 2 blocks of air above the floor everywhere inside, and the walk of style-guide principle 13 from the door to every storey.

## 4. Check loop

One round:

1. **Run** `node <build>/build.ts`. It saves `<build>/scratch/<name>.litematic` and prints a summary with the hard checks. Fix errors and failed checks until it exits 0 (a failing build still saves, so you can Render it to see what fails), and read every warning: each one is probably a mistake. Compare the block counts with what you meant to place: a count lower than you expect means a later call overwrote it. Getting it to run is not a round.
2. **Render** `node buildkit/bin/tuff-kit.ts render <build>/scratch/<name>.litematic --out <build>/scratch`. It writes `<name>.front-left.png`, `.front-right.png`, `.top-down.png` and `.side.png` into `scratch/`, replacing the last round's.
3. **Look.** Open all four PNGs with your image-reading tool. For each, first write a sentence or two describing what you actually see, then judge it against the list below. The summary and the hard checks say nothing about how the build looks; only the images do.
4. **Fix** `build.ts` for everything the look found, and start the next round.

The four Views: **front-left** (perspective from the south-west: the front and the west side), **front-right** (from the south-east: the front and the east side), **side** (flat, from the east, south on the left), **top-down** (flat, north at the top). The two front Views look down from above, so eaves and jetties hide much of the walls: in every round, also Render `--views front,left,right` as a second command (`--views` replaces the four, it doesn't add to them) and judge the walls there. No View shows the back (north) wall; in a round where you change it, add `back,iso-nw` to that second command. Any built-in View name works there: `front`, `back`, `left`, `right`, `top`, `iso-ne`, `iso-nw`, `iso-se`, `iso-sw`, each also with `-ortho`.

What to look for, in this order:

1. **Broken.** Sky through a wall or roof that should be closed; a roof that doesn't meet the walls or the gables; stairs facing the wrong way or upside down; a door missing its top half or blocked; a window that shows as wall, or a pane drawn as a thin post (a pane with nothing beside it to join is one, in the game too); a window cut through a post or beam you meant to keep; stray blocks; anything mirrored or off by one against the coordinates you meant.
2. **The Brief.** Does it read as what the Brief describes: the kind of building, its size, its character, the reference pictures? Are the proportions right: base, walls and roof?
3. **The Feedback** (revise). Point at the place in a Render where each item is answered. If you can't point at it, it isn't done.
4. **The style guide.** Run every principle's **Check** on the View it names. On a revise, fix only what fails in the parts this Run changed; a Check that fails in a part the Feedback left alone goes into the notes, unfixed, for the user to judge.

When a Render shows something you didn't expect, find its cause in `build.ts` before changing anything (wrong coordinates, a later call overwriting an earlier one); a temporary `console.log(b.getBlock(pos))` before `save()` answers "what is actually at this spot".

**Stop** when a round's look finds nothing to fix under the four headings, or after **5 rounds**. Five because the first round finds the broken things, the next two take care of the Brief, the Feedback and the style checks, and two are spare for a fix that broke something else; a Run still changing things after that is usually trading one flaw for another or polishing to its own taste, and the user's next Feedback steers that better than more rounds. At the cap, if the hard checks pass, make the Version anyway and list what is still wrong: a Version with known flaws gives the user something to give Feedback on.

The Version must be the build you last looked at: if you change `build.ts` after a look, run, Render and look again (that is another round).

## 5. Make the Version

```sh
node buildkit/bin/tuff-kit.ts make-version <build>
```

Run it once, at the end. It runs `build.ts` twice and writes `<name>_vNNN.litematic` and `<name>_vNNN.notes.md` with the next number. When it refuses, it writes nothing and says why: a failed hard check, two runs that differ (find the unseeded randomness), or `save()` called other than once. Fix the cause and run it again; that is still the one Version. If the hard checks can't be made to pass, make no Version: tell the user what fails and why, and leave `build.ts` as your best attempt.

Once a Version exists, this Run's building is over; anything you notice after that goes into the notes, never into a second Version.

Then fill in the notes' three AGENT sections, replacing each `<!-- AGENT … -->` comment and leaving the facts above them alone:

- **Player experience**. Give a self-contained account of what a player would want to see or do in this Version. Include any still-relevant details from earlier Versions. Name distinctive subjects and useful viewpoints or cut planes. Where helpful give points or inclusive bounds in merged Schematic coordinates (minimum corner = 0,0,0, +X east, +Y up, +Z south). For interactive work explain what the player does, what should happen, and any supplies, constraints or risks that change how to use it. Separate intended behavior from what was actually verified and flag unknowns. Skip inapplicable details. Keep private information out of these notes. Release AI may read excerpts.
- **Which blocks went where, and why**: the plan from step 2 in a few lines, then the role plan of style-guide step 4 (each role, its blocks with their values, the value gaps between roles that touch), then the openings, the accent and every bridging block from outside the Palette with why. Name any principle the build departs from, and why.
- **What changed since the last Version** (the heading names it, e.g. `What changed since cottage_v002`): for a start, "First Version." and the approach in two or three lines. For a revise, one line per Feedback item, saying what you did or why you didn't, then any other change and its reason. For a fresh take, how this approach differs from the earlier Versions. End this section with anything you saw in the last Renders and left as it is.

## 6. Report

End the Run by telling the user, in a few lines:

- the Version made (`Cottage v002`) and the paths of its `.litematic` and notes;
- what you built or changed;
- what they should look at: flaws you left, Feedback items not done and why, principles that gave way, bridging blocks, and any buildkit gap you worked around.

If no Version was made, say why instead, and what state `build.ts` is in.
