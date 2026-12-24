---
name: build
description: Turns a Build's Brief and Feedback into one architectural, technical or combined Version. Write build.ts with buildkit, inspect Renders and run requested functional tests. Use when asked to start, revise or make a fresh take on a Build.
---

# Build

A **Run** takes one Build folder from its **Brief** (and, once there are Versions, the user's **Feedback**) to exactly one new **Version**: a numbered Litematica Schematic plus its notes. The user pasted a single line naming the Build folder and the kind of Run: **start**, **revise** or **fresh take**. Everything else you need is in this skill and the files it points at. Use the tuff-kit words (Workspace, Build, Brief, Run, Version, Feedback, Palette, Family, View, Render) as `GLOSSARY.md` at the checkout root defines them.

Your working directory is the tuff-kit checkout; every command below runs from there. The Build folder is somewhere else on disk: below, `<build>` stands for its absolute path and `<name>` for its last path segment (the Build's name, e.g. `cottage`). `node buildkit/bin/tuff-kit.ts …` is the `tuff-kit` command; `--help` after any of its commands gives the options. If a command fails for want of setup (missing packages, no client jar, no display, a sandbox), read [setup.md](setup.md).

## The Build folder

| File | Who writes it |
|---|---|
| `brief.md` | The user. The idea, Build type, validation preferences, any Palette, size limits, style and references. |
| `refs/` | The user. Reference pictures. |
| `build.ts` | You. The script that makes the build with buildkit. |
| `scratch/` | You, and `build.ts`'s `save()`. Work in progress and check Renders; never a Version. |
| `scratch/simulation.json` | You. The reusable measurement profile for this design, when validation is requested and supported. |
| `<name>_vNNN.litematic`, `<name>_vNNN.notes.md` | `make-version` writes both. You fill in each AGENT section. |
| `<name>_vNNN.feedback.md` | The user, on that Version. |

You write `build.ts`, anything in `scratch/`, and the notes of the one Version this Run makes. Everything else is read-only to you: `brief.md`, Feedback files, earlier Versions and their notes, the Palette in `<workspace>/palettes/`, and every file in the tuff-kit checkout. When buildkit has a bug or lacks a piece, work around it in `build.ts` with `setBlock` and `fill`, and tell the user about the gap at the end.

## Choose the workflow from the Brief

Read `<build>/brief.md` first. The front is south. Apply the same Build type on a start, revise or fresh take.

| `buildType` | Scope |
|---|---|
| `architectural` or absent | Follow the full style guide and visual loop. Give the exterior a working interior with floors, stairs, a fireplace behind each chimney and doors onto walkable space (principle 13). Skip furniture. |
| `technical` | Build only the working mechanism, necessary support, protection and access. Prioritize reliability, simplicity and material efficiency. Skip the style guide, decoration, ornamental shells and house requirements. Use the selected Palette if present. With no Palette, choose blocks by function and cost. |
| `both` | Plan the mechanism first, then integrate it into a building using the full architectural workflow. Reserve operating clearances and service routes. Inspect and test the complete assembly, including the roof, finishes and landscaping. |

Read `validation.enabled`, `production` and `containment`. When the mapping is absent, all three default to true for Technical and Both, false for Architectural. An explicit `enabled: false` skips simulation even when other flags are set. When enabled, read [the simulation guide](../../docs/simulation.md) and follow the validation steps below for the requested measurements. Record any `target` and `conditions`. Leave the Brief unchanged.

## 1. Read

Every Run reads:

- **The rest of the Brief**. Read the idea, any size limits in W x H x D order, Palette and applicable style. Open every reference picture (`references` and anything in `refs/`) with your image-reading tool and look at it.
- **`buildkit/README.md`**, all of it: the API, the coordinates, what buildkit sets for you, the hard checks and `make-version`. It is the only API reference; read `buildkit/src/` only where it leaves you unsure.
- **For Architectural and Both**, read the style-guide skill (`skills/style-guide/SKILL.md` and its `principles.md`) for roles, walls and roof shape.
- Run **`node buildkit/bin/tuff-kit.ts catalog --build <build>`** to find the client jar and list any Palette's Families darkest first (style-guide step 2). Use `catalog <block>` for block properties, allowed values and colour.
- **`ls <build>`**: which Versions and Feedback files exist.

Then, by kind of Run:

- **Start.** Nothing more. If `build.ts` already exists, an earlier Run stopped before making a Version: read it, keep what serves the Brief, replace the rest.
- **Revise.** Read the latest Version's notes and its Feedback (the highest `_vNNN`), and the earlier Feedback files too, so you don't undo something the user asked for before. Render the latest Version (`node buildkit/bin/tuff-kit.ts render <build>/<name>_vNNN.litematic --out <build>/scratch`) and look at it with the Feedback beside it. Then write the Feedback out as a numbered list of items, each one change the user asked for. That list is the point of the Run: every item ends either done or with a reason in the notes.
  - No Feedback file on the latest Version: ask the user what to change before building anything.
  - Check `build.ts` is still the script that made the latest Version: the facts at the top of its notes include `build.ts: sha256 <16 hex>`; compare with `sha256sum <build>/build.ts | cut -c1-16`. If they differ, someone changed it since; Render it before you edit, work from it as it is, and say so in the notes.
- **Fresh take.** Read the notes and Feedback of every earlier Version, to learn what was tried and how the user took it. Copy the current `build.ts` to `<build>/scratch/build.<name>_vNNN.ts` (the latest Version's ID) so it isn't lost, then write a new `build.ts`. The Version number simply carries on.

If the kind doesn't fit the folder (start, but Versions exist: do a fresh take; revise, but no Version exists: do a start), go by the folder and say so at the end.

## 2. Plan

For **Technical and Both**, trace inputs through processing and collection to the output. Locate controls, required occupants, supports, fluid paths, spawn surfaces, protection and maintenance access. Identify likely failure points and how to observe them. Reserve room for the mechanism before planning an enclosure. For a fresh take, choose a different layout or mechanism.

For **Architectural and Both**, follow style-guide steps 1 to 3. Plan the shape, ladder and roles. Apply house dimensions and style advice only to architecture. In every case, include the chosen dimensions and why they suit the Brief in the notes.

- When `size` is absent, choose all dimensions yourself. When an axis says `auto`, choose that dimension. Use the idea, scale cues, reference pictures, rooms and storeys. Don't ask the user for an estimate.
- For a typical house with no scale cues, start around **19 wide by 20 deep (X by Z)**. Adjust freely for the request. A tiny shop needs less space and a sprawling manor needs more. Work out height (Y) from the storeys, roof and chimney.
- Each number in `size` is a hard maximum for that axis, including overhangs, chimney and steps. For example, `19 x auto x 20` limits width and depth and leaves height open.

- **Revise:** plan one change per Feedback item and nothing else. The user judged the whole Version; what the Feedback leaves alone, keep, unless it is broken. Changes nobody asked for make the next Feedback harder to give.
- **Architectural fresh take.** Give the building a different roof form, footprint, massing or role assignment.

**When Feedback and the style guide disagree, the Feedback wins**: it is the owner's taste about this build; the style guide is their general rules. First look for a way to do what the Feedback asks that keeps the principle (asked for a spruce roof over a spruce-log frame of the same brown: spruce stairs at 38.5 are still a jump from logs at 17.3, so the roof reads as its own mass by value). If there is none, follow the Feedback and name the principle that gave way in the notes. Feedback can't override the hard checks or the scope; when an item needs that, leave it undone and say why. When an item is ambiguous, do the likeliest reading and say which one you chose.

## 3. Write build.ts

Write it against buildkit, as in the README's example. The next Run will edit this file without your memory of it, so it reads as a description of the build:

- A header comment describing the Build, its footprint, the front and any operating assumptions.
- Named constants for the dimensions and key positions, with the geometry worked out from them rather than the same numbers repeated.
- One section per part, each opening with a comment that says what the part is for and which role its blocks play. A section that answers Feedback says which item.
- Place required starting occupants with `b.addEntity`. Specify states the design depends on, including both halves of beds and double chests, hopper directions and redstone components. Check the saved coordinates against your plan.
- Every `mix` and `gradient` with an explicit `seed`; nothing reads `Math.random()`, the clock or the environment. `make-version` runs the script twice and refuses if the two Schematics differ.
- `await b.save()` once, at the end.
- Plain TypeScript that `node` runs by stripping the types: no `enum` or `namespace`.

Check hidden parts from your coordinates. Trace each mechanism through to its output and verify clearances, including space for occupants and maintenance. For architecture, check the floor, the door opening onto air, at least two blocks of headroom and the walk of style-guide principle 13 from the door to every storey.

## 4. Check loop

One round:

1. **Run** `node <build>/build.ts`. It saves `<build>/scratch/<name>.litematic` and prints a summary with the hard checks. Fix errors and failed checks until it exits 0 (a failing build still saves, so you can Render it to see what fails), and read every warning: each one is probably a mistake. Compare the block counts with what you meant to place: a count lower than you expect means a later call overwrote it. Getting it to run is not a round.
2. **Render** `node buildkit/bin/tuff-kit.ts render <build>/scratch/<name>.litematic --out <build>/scratch`. It writes `<name>.front-left.png`, `.front-right.png`, `.top-down.png` and `.side.png` into `scratch/`, replacing the last round's.
3. **Look.** Open all four PNGs with your image-reading tool. For each, first write a sentence or two describing what you actually see, then judge it against the list below. The summary and the hard checks say nothing about how the build looks; only the images do.
4. **Simulate when requested** using the scratch procedure below. Diagnose any failure from the observations and coordinates.
5. **Fix** `build.ts` and repeat the round, including the Renders and applicable measurements.

The four Views are **front-left** (perspective from the south-west), **front-right** (from the south-east), **side** (flat, from the east, south on the left) and **top-down** (flat, north at the top). For Architectural and Both, also Render `--views front,left,right` as a second command each round to see walls hidden by eaves and jetties. Add `back,iso-nw` when changing the north wall. The `--views` flag replaces the four defaults. Other built-in Views include `top`, `iso-ne`, `iso-se` and `iso-sw`, each also with `-ortho`.

For **Technical and Both**, inspect the Renders for broken routes, unintended spawn surfaces, exposed or blocked components, access to controls and storage, unnecessary blocks and deviations from the Brief and Feedback. Use coordinates to check anything the Views hide. For Technical, continue to the requested functional checks.

For **Architectural and Both**, also check the following in order.

1. **Broken.** Sky through a wall or roof that should be closed; a roof that doesn't meet the walls or the gables; stairs facing the wrong way or upside down; a door missing its top half or blocked; a window that shows as wall, or a pane drawn as a thin post (a pane with nothing beside it to join is one, in the game too); a window cut through a post or beam you meant to keep; stray blocks; anything mirrored or off by one against the coordinates you meant.
2. **The Brief.** Does it read as what the Brief describes: the kind of building, its size, its character, the reference pictures? Are the proportions right: base, walls and roof?
3. **The Feedback** (revise). Point at the place in a Render where each visual item is answered. For functional items, cite the relevant measurement or explain what remains unverified.
4. **The style guide.** Run every principle's **Check** on the View it names. On a revise, fix only what fails in the parts this Run changed; a Check that fails in a part the Feedback left alone goes into the notes, unfixed, for the user to judge.

When a Render shows something you didn't expect, find its cause in `build.ts` before changing anything (wrong coordinates, a later call overwriting an earlier one); a temporary `console.log(b.getBlock(pos))` before `save()` answers "what is actually at this spot".

### Functional validation in scratch (only when enabled)

1. Derive the profile yourself from the saved design. Write UTF-8 JSON to `<build>/scratch/simulation.json` using [the profile format](../../docs/simulation.md). Subtract the save summary's minimum corner from script coordinates. Recheck the profile when changing the footprint. Choose enough ticks for startup and multiple cycles, with comparable placement and duration across trials.
2. For production, list the actual output containers and item IDs. Translate measurable rate targets into `minimumPerHour`. For containment, choose the watched entity, intended inclusive spawn box and `maxOutside` (normally zero). Keep the box faithful to the design. Use only applicable, requested measurements. Copy supported `target` and `conditions` verbatim. Text cannot configure the world. Document any unmet preferences, unsupported checks or differences in the notes.
3. Run `node buildkit/bin/tuff-kit.ts simulate "<build>/scratch/<name>.litematic"`. Use only the disposable GameTest world. Read `conditions.json` and `summary.json` in the printed `scratch/trials/` folder. Check occupants, elapsed ticks, net item deltas and hourly rates against the target. Compare outside sightings including warm-up against the limit. Zero sightings give no containment evidence. Exit 0 alone proves no functional outcome.
4. For low yield or outside sightings, use `observations.jsonl`, `spawns.json`, `server.log` and the Renders to locate the fault. Check placement and measurement assumptions, repair the design and retest. Repeat variable trials when useful. Keep unfavorable evidence. Never weaken targets to obtain a pass. For Both, test again after enclosing or decorating the mechanism.
5. If one check is unsupported, run the other where applicable. If neither can run, or setup fails after troubleshooting, explain why and give a concrete manual test. Continue the structural and visual checks. Unsupported or inconclusive validation alone never blocks handoff.

### End the loop

**Stop** when the applicable visual and functional checks find nothing more to fix, or after **5 rounds**. At the cap, if the hard checks pass, make the Version and list the remaining flaws. Keep every repair in scratch.

The Version must be the build you last looked at: if you change `build.ts` after a look, run, Render and look again (that is another round).

## 5. Make the Version

```sh
node buildkit/bin/tuff-kit.ts make-version <build>
```

Run it once, at the end. It runs `build.ts` twice and writes `<name>_vNNN.litematic` and `<name>_vNNN.notes.md` with the next number. When it refuses, it writes nothing and says why: a failed hard check, two runs that differ (find the unseeded randomness), or `save()` called other than once. Fix the cause and run it again; that is still the one Version. If the hard checks can't be made to pass, make no Version: tell the user what fails and why, and leave `build.ts` as your best attempt.

Once a Version exists, this Run's building is over; anything you notice after that goes into the notes, never into a second Version.

**When validation was requested**, rerun the supported measurements on the exact file that `make-version` wrote, using the final profile.

```sh
node buildkit/bin/tuff-kit.ts simulate "<build>/<name>_vNNN.litematic"
```

Check the filename and full SHA-256 in the new `scratch/simulations/` folder's `conditions.json` against the numbered file. Use `sha256sum` or PowerShell `Get-FileHash -Algorithm SHA256`. The scratch file has different metadata. Never reuse scratch results, an earlier Version's evidence or incomplete output as verification. If the numbered trial fails, diagnose and report it. Retest setup errors against the same unchanged file. Leave further design changes for the next Run.

Fill in every AGENT section, replacing its `<!-- AGENT … -->` comment and leaving the generated facts alone.

- **Player experience**. Give a self-contained account of what a player would want to see or do in this Version. Include any still-relevant details from earlier Versions. Name distinctive subjects and useful viewpoints or cut planes. Where helpful give points or inclusive bounds in merged Schematic coordinates (minimum corner = 0,0,0, +X east, +Y up, +Z south). For interactive work explain what the player does, what should happen, and any supplies, constraints or risks that change how to use it. Separate intended behavior from what was actually verified and flag unknowns. Skip inapplicable details. Keep private information out of these notes. Release AI may read excerpts.
- **Which blocks went where, and why**. Give the plan from step 2. For a mechanism, explain the components, operating conditions and maintenance. For architecture, include the role plan of style-guide step 4, values and gaps, openings, accent and any departures from principles. Explain each bridging block if a Palette applies.
- **Functional validation**, when requested. Link the numbered trial folder relative to the Build. Record the target, actual conditions, duration, net gains and rates, outside and total sightings including warm-up, and outcome of each requested check. Distinguish failure, partial evidence and untested behavior. Explain limits, setup errors and what to check manually. Record scratch repairs separately from final measurements.
- **What changed since the last Version** (the heading names it, e.g. `What changed since cottage_v002`): for a start, "First Version." and the approach in two or three lines. For a revise, one line per Feedback item, saying what you did or why you didn't, then any other change and its reason. For a fresh take, how this approach differs from the earlier Versions. End this section with anything you saw in the last Renders and left as it is.

## 6. Report

End the Run by telling the user, in a few lines:

- the Version made (`Cottage v002`) and the paths of its `.litematic` and notes;
- what you built or changed;
- when requested, the numbered validation outcome, evidence path, key measurements, limitations and anything still unverified;
- what they should look at: flaws you left, Feedback items not done and why, principles that gave way, bridging blocks, and any buildkit gap you worked around.

If no Version was made, say why instead, and what state `build.ts` is in.
