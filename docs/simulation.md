# Measuring a technical Build

Run `tuff-kit simulate` on a scratch Schematic during design and on the numbered Version at handoff. Measure container gains, where a chosen entity first appears, or both. Each invocation creates a fresh local GameTest world. It never connects to a server, opens a save, runs a build script or writes a Version.

## Request a test

Use **Builds → + New Build** or **Edit Brief**. Technical and Both start with production and containment selected. Choose the measurements that make sense for the mechanism. A handwritten Brief for a production-only test can look like this.

```markdown
---
name: coop
buildType: technical
validation:
  enabled: true
  production: true
  containment: false
  target: At least 20 eggs per hour
  conditions: Flat ground, Normal difficulty
---
Collect eggs from adult chickens in a double chest. Leave the chest accessible.
```

Use `buildType: both` and include a `palette` for a styled enclosure. Omitting `buildType` keeps the original architectural workflow. If you set `validation`, include all three switches. To skip gameplay testing, set `enabled: false`. A test request guides the build agent during a Run. The agent supplies the coordinates and translates supported goals into the profile below.

## Run it

Use Node 24 and JDK 25 with both `java` and `javac` on PATH. Save [Mojang's Java 26.3 server bundle](https://piston-data.mojang.com/v1/objects/33680f5f2ac32864d6d7cf5e56a705fdb3e05f4c/server.jar) outside the checkout. The command verifies SHA-256 `d052f14d7a173734fba553711e5b570162e2f2a313267ee31a21b975a679be64` before executing it. Use trusted Schematics. The disposable directory isolates world files and does not sandbox Java.

The server bundle is selected in order from `--server-jar <path>`, `TUFF_KIT_SERVER_JAR`, then `%LOCALAPPDATA%/tuff-kit/gametest/26.3/server.jar` on Windows or `$XDG_CACHE_HOME/tuff-kit/gametest/26.3/server.jar` on Linux (cache root defaults to `~/.cache`). There is no automatic download.

1. The agent writes `<build>/scratch/simulation.json` as UTF-8 JSON, choosing measurements and coordinates from the saved design. This example shows both groups. For the production-only Brief above, omit `watch`, `min`, `max` and `maxOutside`.

   ```json
   {
     "containers": [[3, 0, 1], [3, 0, 2]],
     "items": ["minecraft:egg"],
     "minimumPerHour": {"minecraft:egg": 20},
     "target": "At least 20 eggs per hour",
     "conditions": "Flat ground, Normal difficulty",
     "watch": "minecraft:chicken",
     "min": [0, 1, 0],
     "max": [2, 2, 3],
     "maxOutside": 0,
     "anchor": [0, 0, 0],
     "warmupTicks": 24000,
     "measureTicks": 72000
   }
   ```

2. From the checkout, test the scratch Schematic after saving and checking its Renders. Use `--profile <path>` to override the default profile. Explicit paths resolve from the current directory.

   ```sh
   node buildkit/bin/tuff-kit.ts simulate "/workspace/builds/coop/scratch/coop.litematic"
   ```

3. Open the printed `scratch/trials/<build>-<unique suffix>/` folder. Compare measurements with the Brief. Investigate low output or outside sightings, fix the script, save, inspect and test again. Align the mechanism with `anchor` and use comparable durations across trials. Repeat to check variation. Every trial gets its own folder.

4. After the Run's single `make-version`, test the numbered Schematic with the final profile.

   ```sh
   node buildkit/bin/tuff-kit.ts simulate "/workspace/builds/coop/coop_v001.litematic"
   ```

   Only `scratch/simulations/<Version>-<unique suffix>/` holds numbered evidence. Verify the filename and full SHA-256 in `conditions.json` against the numbered file. Its metadata differs from scratch. Cite the folder, actual conditions, rates, measured hours and outside/total sightings including warm-up in the Version notes. Record failures, unsupported checks and limits even when handing off an unverified Version. Never create a second Version to repair a failed numbered trial during the same Run.

## Choose a profile

Provide at least one complete group. Omit a group if the Brief disables that check or it cannot meaningfully measure the design.

| Measurement | Required fields | Optional thresholds |
| --- | --- | --- |
| Production | `containers` and `items` | `minimumPerHour` maps measured item IDs to finite, nonnegative rates. Compare each rate with its own minimum. |
| Containment | `watch`, `min` and `max` | `maxOutside` is a nonnegative integer limit for all outside sightings, including warm-up. The app uses zero by default. |

Use optional `target` and `conditions` for the Brief's exact text when covered by the trial. They describe the requested test and do not change the environment or set numerical thresholds. Leave unsupported preferences out of the profile and explain the gap in the notes. If neither group applies, document the untested behavior and a manual test. Skip simulation instead of inventing a proxy.

Use integer `[x, y, z]` coordinates from the **minimum corner of the Region**, with +X east, +Y up and +Z south. List each output container once, including **both halves of a double chest**. Counts sum all listed inventories for each item. Use full vanilla IDs. `min` and `max` are inclusive block coordinates of the intended spawn box for `watch`. The runner observes the whole loaded overworld, so first sightings beyond the Region are visible too.

The example shows the defaults for `anchor`, `warmupTicks` and `measureTicks`. The anchor is the bottom-layer point placed at world [0, 100, 0]. If a Version gains a border on the west and north, increase the X and Z coordinates in the profile, including the anchor, by those widths. Keep the Region within world X and Z −16 through 31 and Y 100 through 319. `warmupTicks` may be zero. `measureTicks` must be positive. Use 144000 for two measured hours.

## What happens

The [CLI](../buildkit/src/commands/simulate.ts) uses the shared Schematic reader. It unpacks the verified bundle and compiles the [Java harness](../buildkit/gametest/Simulation.java) inside a unique system temporary directory. It removes that directory, including the world, after success or handled failure. A hard interruption can leave a `tuff-simulation-*` directory in the system temp folder.

* GameTest runs at Normal difficulty with no players. The harness force-loads nine chunks, advances at least 100 setup ticks and waits up to tick 2000 for block and entity ticking. It builds a 48 × 48 stone pad at Y=99. Setup time is separate from warm-up.
* The harness checks placed block states, schedules fluid ticks and loads the original entity NBT with nested passengers. Vehicles determine their riders' seat positions. Original entities must stay alive, tick and keep their original mount relationships at samples. Check the occupant list against the design, since a missing occupant in the source file cannot be inferred.
* Each vanilla server tick advances the clock. After each tick the harness records the block position of each newly observed UUID of the watched type. It excludes pre-existing entities and leaves observed entities in place. It samples containers and checks all chunks and occupants at placement, tick 100 when reached, every 1000 ticks and both interval boundaries.
* A zero exit code means the evidence passed consistency checks. A stalled clock, missing container, lost passenger, incomplete sample sequence or inconsistent event count fails the command. Zero output and outside sightings are valid experimental outcomes. Decide what the design requires separately.

## Read the evidence

| File | Contents |
| --- | --- |
| `conditions.json` | Schematic filename and SHA-256, profile with defaults and supplied thresholds, placement, occupants, environment, harness and server hashes, limitations |
| `server.log` | JDK versions, world seed, placement and mount log, server output and errors |
| `observations.jsonl` | Samples with clock, item counts in profile order, cumulative sightings and ages in occupant order, interleaved with first sightings by UUID |
| `spawns.json` | Each first sighting with Region-relative position, tick, phase and inside/outside classification |
| `summary.json` | Actual setup ticks, warm-up and measurement intervals with initial and final counts, deltas, hourly rates and inside/outside totals, plus all sightings including warm-up |

Use `measurement.items` for production. Each rate is `(final − initial) × 72000 / measureTicks`. A sighting exactly at the end of warm-up belongs to warm-up. The measurement starts with the inventory at that boundary. Items in transit can cross boundaries. A partial folder without a summary is diagnostic evidence only.

Check the profile before interpreting zeros. With production omitted, `items` and `containers` are empty arrays in the saved profile and the summary contains empty item maps. With containment omitted, `watch` is absent, the spawn list is empty and sighting totals are zero. Even when watching, zero sightings leave containment unverified.

## Limits and verification

This path supports a single Region with 26.3 data version 5023, empty inventories, no saved block entity data and no pending block or fluid ticks. It places states directly. It does not reproduce client paste updates, construction order or arbitrary world-relative data inside entity NBT. It assumes persistent starting occupants. A player-dependent farm may be idle. Uneven terrain, nearby builds, caves, multiplayer activity, plugins and real-time performance remain unverified. First sightings can follow movement within a tick and miss entities removed before observation. A clean trial cannot guarantee future containment or a fixed yield.

`pnpm --dir buildkit test` exercises profile validation, placement and evidence checks with synthetic inputs. Set `TUFF_KIT_SERVER_JAR` to the absolute bundle path before running the tests to include short real GameTest trials with a boat passenger, each measurement mode and separate evidence folders. The Java harness calls version-specific server internals. Recheck loading, ticking and a known control before changing the Target version.
