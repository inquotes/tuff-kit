# tuff-kit

A toolkit for designing, generating and showing Minecraft builds. The words it uses are defined in [GLOSSARY.md](GLOSSARY.md).

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

## What's here

- [`renderer/`](renderer/): a desktop app for Linux and Windows that opens a Litematica Schematic and draws it the way Minecraft does. Its Palettes and Builds areas are where you pick blocks, write Briefs and Feedback, and see the Versions an agent hands back. See [ADR 0001](docs/adr/0001-own-renderer-as-electron-desktop-app.md) for why it's built from scratch.
- [`buildkit/`](buildkit/): the library a build script calls to make a Schematic (building pieces, hard checks, the `.litematic` writer), and the `tuff-kit` command. Its [README](buildkit/README.md) is the API reference. See [ADR 0002](docs/adr/0002-buildkit-in-typescript.md).
- [`skills/`](skills/): what an agent follows to turn a Brief into a build: `build` (the workflow) and `style-guide` (how builds should look).

To prepare an existing Version for local handoff, choose **Release** in Builds. Enable **Settings → Release AI** to use your OpenAI API key for automatic tour planning, writing and image review on new drafts. Use **Preview AI tour** to try new Explore images and copy on an existing unapproved draft. See [Preparing a Release](docs/publication.md) for data sharing, costs and the local workflow.

## What belongs in Git

Commit reusable toolkit code, documentation, skills, app assets and test fixtures. Keep individual Builds, custom Palettes, references and exports in a private Workspace outside the checkout. Use the ignored `output/` folder for temporary local comparisons, renders and generated artwork.

Before committing, review the staged paths with `git diff --cached --name-status`. The mossfarm Schematic is a shared renderer test fixture. Keep new samples local unless they are needed for tests and cleared for redistribution.

## Making a build

An agent (Claude Code or Codex) makes the Schematic; you give it a Brief and then Feedback. The two meet in a Build folder on disk, never directly ([ADR 0003](docs/adr/0003-build-folder-is-the-agent-contract.md)).

1. Make a Workspace, a private folder outside this repo that holds your Palettes and Builds:

   ```sh
   node buildkit/bin/tuff-kit.ts init ~/tuff-kit-work
   ```

   Then choose that folder in the app's **Settings**. (Choosing an empty folder there offers to set it up, which does the same as `init`.)

2. Choose **Builds → + New Build**. Pick the Build type before writing the Brief.

   | Build type | What the agent makes | Palette |
   | --- | --- | --- |
   | Architectural (default) | A building with a styled exterior and a usable interior | Required |
   | Technical | A working mechanism with necessary supports, protection and access, without decoration | Optional |
   | Both | A mechanism integrated into a styled building | Required |

   For Technical and Both, **Simulate in a disposable world** starts checked. Choose which measurements apply, then describe any performance target and test conditions. For example, request at least 150 ingots per hour on flat ground with no players. The agent derives the container positions and spawn bounds from the design. Clear the simulation checkbox to skip gameplay testing.

   You can also start in **Palettes**. Choose **Mosswood**, **Dune Market**, **Tidal Glass**, **Ember Forge** or **Cherry Frost** under **Built-in** and press **New Build with it**. These Palettes are available in every Workspace. Use **Edit a copy** to customize one, or **+ New** to start from scratch.

   Custom Palettes live in `palettes/<name>.yaml`. Briefs live in `builds/<name>/brief.md`. A handwritten Brief can refer to a built-in directly with `palette: builtin:tidal-glass` or name a custom Palette as shown below.

   Leave **Size limits** blank to let the agent choose dimensions from your idea and reference pictures. For a typical house it can start around 19 × 20 blocks (X × Z) and adjust to suit the design. Enter a maximum only where you need one. For example, set width and depth and leave height on Auto.

   ```yaml
   # palettes/tudor-cottage.yaml
   name: tudor-cottage
   version: "26.3"
   families: [cobblestone, andesite, tuff, spruce, dark_oak, white_concrete, calcite, deepslate, diorite]
   strict: false   # true: only these Families; false: a few bridging blocks are allowed
   ```

   ```markdown
   ---
   name: cottage
   palette: tudor-cottage
   style: tudor cottage
   references: []      # pictures under refs/
   ---
   A small spruce-and-cobblestone cottage, about 7 by 9 blocks at the walls, on a cobblestone base.
   ```

   In a handwritten Brief, omit `size` for automatic sizing. Use `size: 19 x auto x 20` to limit the footprint or `size: 11x12x13` to limit all three dimensions (width, height, depth).

3. Start an agent session **in this checkout** and paste one line (**Copy prompt** in Builds copies it):

   > Use the build skill to start the Build in `/home/you/tuff-kit-work/builds/cottage/`.

   The Run writes `build.ts`, Renders it, looks at the images, fixes it, and hands back exactly one Version: `cottage_v001.litematic` with `cottage_v001.notes.md`.
4. The Version shows up in Builds when the Run hands it back. Open it in the Viewer, write what you'd change as Feedback in Builds (saved as `cottage_v001.feedback.md`), and press **Copy prompt** again: the line now says **revise** in place of **start**. For a different approach to the same Brief, choose **Fresh take** first.

The app never starts an agent or talks to one; it only reads and writes the Build folder.

A Palette lists Families, not blocks: `spruce` allows spruce planks, logs, stripped logs and every stair, slab, fence and door made of them. `node buildkit/bin/tuff-kit.ts catalog <family or block>` looks one up, and `node renderer/scripts/catalog.ts --sheet <folder>` writes a page of every Family's colour. The block catalog is computed from your client jar and cached next to it (`blocks.json` in the game-file cache below).

### Checking a mechanism

The [build skill](skills/build/SKILL.md) tests supported measurements while the design is in scratch, repairs problems and repeats the trial on the final numbered Schematic. A trial uses a local Java 26.3 GameTest world with JDK 25 and [the verified server bundle](docs/simulation.md). Creating a Brief only records your preferences. The agent handles the tests during a Run.

Select the Version in **Builds** to see the latest matching trial, its measurements and the original structural checks. **Refresh** reads new evidence. **Retest** runs the same Version again, using its recorded profile or the Build's `scratch/simulation.json` if there is no recorded profile. You'll be asked to locate missing files. Retesting leaves the Schematic and previous trials intact.

**Passed** means the measured checks succeeded under the recorded conditions. **Failed** means a rate fell below a specified minimum or sightings outside the intended box exceeded the allowance (zero by default). **Partially verified** flags gaps such as no sightings, no net production, an unmeasured request, or an incomplete newer trial. **Untested** means there is no complete, consistent trial matching this Version's bytes. Expand **Conditions and limitations** before relying on a rate.

Existing Briefs without `buildType` keep the Architectural workflow. To switch, use **Edit Brief**. The [simulation guide](docs/simulation.md) covers private profiles, supported designs and manual checks.

### Flying through a build

Open a Schematic in the Viewer and click **Fly** or press **F**. Flight uses a 70° vertical field of view and lets you pass through walls and floors. Move the mouse to look around and click to identify the block under the crosshair.

Use **W/S** to fly forward or backward along your line of sight, **A/D** to strafe, **Space** to rise and **Shift** to descend. Scroll to change speed. Press **Esc** or **F** to return to orbit at your current position with the previous field of view. Choose a preset View to frame the whole build again.

### Making an orbit video

In **Studio**, choose a Build and Version, then **Orbit video…**. Play or scrub the preview to check the full turn. Choose the selected Version or **All Builds** for the latest complete Version of each Build in the Workspace. **Export MP4** writes one 30 fps loop per Version in its `exports/v002/` folder for Version 2. Cancel stops the batch and keeps completed videos. Repeating an export adds `_02`, `_03` and so on.

* **Cinematic** starts with warm light and a low camera that rises for wide Builds. Try 15 seconds in landscape for a house or portrait for a tower.
* **Technical** looks down at 39° and starts in clear daylight. Try a 20-second square loop with **Site grid** to show the footprint, access paths and exposed components of a farm.

Choose a **Background** independently of the camera style.

* **Scenic** is the default in Studio. The camera travels through a fixed landscape with room to see the Build from every direction. **Auto per Build** uses the Gallery landscape if the Version and Schematic match. Otherwise it suggests one from the blocks. Choose any of the 12 built-in landscapes to override it for the entire batch. **Match style** uses Golden hour for Cinematic and Clear day for Technical. You can also choose a specific light, including Misty morning and Blue hour.
* **Site grid** uses the guide site's pale green paper, stationary grid and soft shadow.
* **Solid color** opens a color picker. **Studio** keeps the original shaded backdrop.

Studio starts in **Portrait** and remembers your last frame format. Drag a **Camera** slider or click the number beside it and type a whole value. The preview updates as you type. Press Enter to finish editing without starting an export.

* **Tilt** sets how far the camera looks down, from 2° near the horizon to 80° overhead. Auto follows the style and proportions of each Build.
* **Zoom** ranges from 75% to 300%. At 100% the camera leaves a margin around the whole Schematic. Portrait starts at 112% to fill more of the frame. Up to 117% keeps the entire Build in view. Try 145% and 35° tilt for a closer portrait of a wide Build. Scrub through the turn to check which details move outside the frame.
* **Start angle** chooses the opening view from 0° to 359° and pauses the preview there. The slider below the preview seeks without changing the opening view.

**Reset camera** restores automatic tilt, the default zoom for the format and a 30° start. The camera keeps a steady distance and zoom throughout the turn. Batch exports apply your settings relative to each Build's own framing. Orbit settings are independent of photo edits, imported landscapes and hidden Viewer layers. Mechanisms stay in their saved state.

#### Soundtrack, captions and covers

**Finish** starts at **Clean master**, with sound and graphics off. **Pinterest · Scenic** selects portrait scenery, automatic music, quiet ambience, the Tuff Builds wordmark, a title and a closing prompt. **Pinterest · Site grid** selects portrait grid, music and the same branding with footprint and block count. Choose a preset first, then adjust its settings. Switching back to Clean master clears sound and text while keeping the current framing and background.

* **Soundtrack** synthesizes the score locally. Meadow uses soft piano, Dusk adds sustained chords, Drift uses glassy tones, Ancient emphasizes low notes and Workshop uses plucked and mallet sounds. Auto uses the Build and scene to pick a repeatable theme and variation. Select a theme or one of its three variations to lock it. Press **Play** to listen. **Nature** controls the background independently. For silence, turn Music off and set Nature to zero.
* **Custom WAV** accepts a mono or stereo WAV up to 32 MiB. Use music you have permission to publish. Short tracks repeat and long tracks are trimmed to one turn with a brief fade. Sound exports as stereo AAC at 48 kHz. A player may include a fraction of an audio frame of padding at the loop boundary.
* **Branding and text** lets you position and size the wordmark, adjust overall opacity and edit the title, facts and call to action. Clear any field to hide it. In the last three fields, `{build}` uses the folder name with word breaks, `{footprint}` gives width × depth, `{height}` gives height and `{blocks}` gives the non-air block count. These resolve separately for each Build. Check longer labels and tall Builds in the preview. Long captions can shorten to two lines.
* Turn on **Safe zone** to preview [Pinterest's portrait margins](https://help.pinterest.com/en/article/review-pin-specs). At 1080 × 1920 the labels start at the top of the safe area, 270 px down and by default 65 px from the left. They leave at least 195 px on the right and 790 px at the bottom.
* In a 15-second turn, the wordmark and title fade in from 1 to 1.75 seconds. The title clears by 4 seconds. Grid facts follow until the closing prompt starts at 10.5 seconds. All remaining graphics fade out from 13.5 to 14.25 seconds. These timings scale with the turn length. Music continues through the loop.
* Scrub to any angle and use **Save cover** for a full-size PNG. **Clean cover** is on by default. Clear it to include the graphics visible at that frame. Neither the PNG nor the MP4 includes the guides. The time beside the slider gives the whole second for a video thumbnail.

#### Orbit command line

From `renderer/`, pass a Build folder or use `--all` with the Workspace root. The batch skips Builds without Versions. To pin one Version or supply its matching client jar, use the single-Build command.

```sh
pnpm studio "/path/to/workspace" --all --orbit cinematic --background scenic
pnpm studio "/path/to/workspace/builds/hall" --orbit cinematic --background scenic --format portrait --tilt 35 --zoom 145 --start 70
pnpm studio "/path/to/workspace/builds/cottage" --orbit cinematic --background scenic --locations cherry --lights golden-hour
pnpm studio "/path/to/workspace/builds/farm" --orbit technical --background grid --format square --seconds 20
pnpm studio "/path/to/workspace/builds/farm" --orbit technical --background "#e2ebf5"
pnpm studio "/path/to/workspace/builds/tower" --orbit cinematic --version v002 --format portrait --client-jar "/path/to/client.jar"
pnpm studio "/path/to/workspace/builds/cottage" --orbit cinematic --finish scenic --music meadow --variation 2 --ambience 20 --title "Hill Cottage"
pnpm studio "/path/to/workspace" --all --orbit technical --finish grid --facts "{footprint} · {blocks} blocks" --cta "Get the schematic"
pnpm studio "/path/to/workspace/builds/hall" --orbit cinematic --background grid --format portrait --wav "./score.wav" --volume 70
```

Use `--finish clean|scenic|grid`. Explicit background and format options override preset defaults. Choose `--music auto|off|meadow|dusk|drift|ancient|workshop` or supply `--wav`. Omit `--variation` for automatic selection or pick 1–3. Volume and ambience take percentages from 0 to 100. Graphics accept `--brand`, `--title`, `--facts`, `--cta` (use `off` to hide a field), `--position left|center|right`, `--brand-size 60–150` and `--opacity 0–100`. Exports stay local.

The CLI defaults to `--background studio` for compatibility. With `--background scenic`, omit `--locations` for automatic selection or pass one of `meadow`, `spruce`, `cherry`, `lake`, `valley`, `autumn`, `winter`, `desert`, `garden`, `glacier`, `badlands` or `ocean`. Use one of `golden-hour`, `clear-day`, `misty-morning` or `blue-hour` for `--lights`.

The CLI accepts `landscape` (1920 × 1080, default), `portrait` (1080 × 1920) or `square` (1080 × 1080) and 3–30 whole seconds (default 15). Pass whole degrees to `--tilt` and `--start`, and a whole percentage to `--zoom` (CLI default 100 in every format). Export uses Electron's H.264 encoder and requires device support. Encoding runs locally. No FFmpeg installation is needed.

### Photographing a build

Open **Studio** from the rail or beside a Version in **Builds**. Pick a Build and Version. The studio always uses the whole Schematic, independent of the Viewer’s hidden layers and inspection camera.

1. Pick a **Landscape** and a **Collection** in the left panel. The strip below the preview shows each shot as it renders. **Website & Pinterest** starts with seven angles, each with its own lighting. **Placement & variation** adjusts the whole landscape.
2. Click a thumbnail to edit that photo. The controls on the right affect only that shot. To share its exact lighting across the collection, choose **Apply lighting to all shots**. **Reset shot** restores the selected photo's original settings.
3. All shots start checked. Uncheck any you want to leave out, then click **Export** in the top right. The button shows how many photos will be written, including your latest edits. **Open folder** leads to `builds/<build>/exports/v002/` for Version 2. The 1000 × 1500 PNGs are ready for the website and Pinterest. Publishing is a separate step.

#### Editing and saving a photo

In **Camera**, choose a **Shot preset**, drag the portrait to reframe it, scroll to zoom, or hold Shift and drag to orbit and tilt. Lower **Tilt** for a street-level view. Adjust **Field of view** to change perspective. **Reset** restores the selected camera. **Thirds** toggles a guide that stays out of the PNG. **Scene** and **Light** adjust the individual photo. **Export PNG** renders just the current preview.

**Save photo** keeps a named composition in `builds/<build>/photos/<name>.json` for reuse across Versions of the same Build. Starring a shot saves it and adds it to **Favorites** in **Saved photos**. Removing a star keeps the saved photo. Use **Save changes** to update an existing composition, **Duplicate** or **Save as…** to make a second composition, or **+ New** to start from the defaults.

PNG names start with the Version, Build, landscape and framing, as in `v002_trading-hall_lakeside_custom.png`. A distinct composition name follows, as in `v002_fletcher-house_flower-meadow_standard_hero.png`. Studio adds `_02`, `_03` and so on to preserve previous exports. Hover over **Export PNG** or a saved photograph to preview the name before numbering.

In PNG filenames, **Standard** means the camera matches its preset for this Version, location and facing. With **Free camera**, Studio compares against the original defaults. Moving the camera away from that framing gives **Custom**. Lighting changes leave the label alone. A saved standard preset automatically refits to another Version’s dimensions. Custom cameras keep their adjustments. Existing photographs still work.

#### Collection choices

Choose **Website & Pinterest** for all seven shots, **Essentials** for the first four or **Mood** for Hero, Atmosphere and Low angle. **Customize…** lets you try up to 120 combinations of shots, locations, lighting, Build facings and variations. **Match each shot** uses the lighting designed for each preset. You can also select specific lighting presets to compare them.

| Shot | Composition |
| --- | --- |
| Hero | Low three-quarter view with extra space for reflections at Lakeside |
| Approach | Street-level view looking toward the entrance |
| Exterior | Opposite corner |
| Detail | Close crop aimed at the path, steps or doorway |
| Atmosphere | Wider view with more scenery |
| Low angle | Low view from the other side, called `evening` in filenames and the CLI |
| Overview | Higher angle for the roof and layout |

Studio remembers edits and checked shots for each composition as you switch between landscapes and collections on the same Version. Switching Builds or Versions or closing the app clears those temporary edits. Save or star any compositions you want to reuse. Exporting PNGs and saving compositions are independent.

#### Export without opening Studio

From the `renderer` directory, replace the example path with your Build folder. Each command writes to the same Version folder as Studio and preserves earlier exports.

```sh
pnpm studio "/path/to/workspace/builds/cabin" --locations garden --collection pinterest
pnpm studio "/path/to/workspace/builds/cabin" --locations auto --shots hero,approach,overview,evening
pnpm studio "/path/to/workspace/builds/cabin" --locations ocean --waterline 75 --relief 65 --vegetation 40
pnpm studio "/path/to/workspace/builds/cabin" --locations badlands --ground blend --surface red_sand
pnpm studio "/path/to/workspace/builds/cabin" --locations winter,lake --shots hero,approach --lights golden-hour,clear-day --rotations 0,90 --variations 0,1
pnpm studio "/path/to/workspace/builds/cabin" --locations library/lantern-court --shots hero
pnpm studio "/path/to/workspace/builds/cabin" --collection favorites --version v002
```

The defaults are the newest readable Version, the Pinterest collection and Flower meadow. Use `--version v001` to pin a Version. For `--collection saved` or `--collection favorites`, `--shots` filters by saved name and the photo supplies its own scene. For generated collections, `--locations all` selects the twelve built-ins. Their IDs are `meadow`, `spruce`, `cherry`, `lake`, `valley`, `autumn`, `winter`, `desert`, `garden`, `glacier`, `badlands` and `ocean`. With an up-to-date renderer build, `--no-build` skips recompilation.

Studio and the local publication shoot suggest a starting location from the blocks actually used. Extensive ice, layered clay with red sand, or a combination of water, aquatic plants and marine blocks can suggest a different setting. Otherwise the starting location is Flower meadow. Use `--locations auto` for the same selection in a batch. Existing gallery selections and saved compositions take priority.

#### Terrain and water

Open **Terrain & water** under the Studio landscape picker for a collection, on **Scene** for a single photograph, or in **Gallery** before **Shoot four photos**. Gallery remembers the last shoot settings. Saved library landscapes have fixed geometry, so only waterline applies to them.

| Setting | Effect |
| --- | --- |
| Ground join (`--ground`) | `auto` continues uneven natural ground when at least 60% of the perimeter is supported. Use `blend` to extend recognized ground even for a flat base or `level` to keep foundations exposed. Walls, steps, unsupported overhangs and air stop sampling. |
| Surface (`--surface`) | Keep the biome palette with `native` or change the main cover to `grass_block`, `moss_block`, `gravel`, `sand`, `red_sand`, `snow_block`, `packed_ice` or `stone`. |
| Terrain height and vegetation (`--relief`, `--vegetation`) | Set each independently from 0 to 100% of the biome’s normal height and planting. The join still follows the Build. |
| Waterline (`--waterline`) | Set the surface from 0 to 150% of Build height. Zero disables immersion. Auto (`--waterline=-1`) uses 80% in Open ocean and zero elsewhere. Try Approach below the surface and Overview above it. Water is a photographic effect. It adds no playable water or bubble columns. |

Each view gets a budget of 12 million terrain cells. The footprint, height, lens and camera direction determine the area. The generator reduces peak height when necessary and rejects views that still exceed the budget before allocating the grid. Try a wider lens or another angle. The lowest layer sits at ground level and the original front faces south. Studio generates scenery locally and leaves the Schematic unchanged.

#### Studio locations

| Location | What appears in the photograph |
| --- | --- |
| Flower meadow | Rolling hills, wildflowers, oaks and birches |
| Spruce forest | Tall evergreens, mossy rocks, ferns and mushrooms |
| Cherry grove | Broad pink canopies, azaleas and fallen petals |
| Lakeside | A dock, reeds, lily pads and rippled reflections of the Build and sky |
| Mountain valley | Exposed rock, conifers and two ridges with snowcapped peaks |
| Autumn woodland | Amber and red trees, pumpkins, leaf litter and a winding trail |
| Snowy pines | Snow-covered spruce boughs, rock shelves and a winding path |
| Desert oasis | Palms, cacti, a sandy bank and a reflective inlet |
| Lantern garden | A paved entrance walk with paired lanterns, flower beds, clipped hedges and cherry trees |
| Glacial basin | Broken ice, snow drifts and distant ice ridges |
| Badlands | Banded terracotta mesas, dry slopes, bushes and cacti |
| Open ocean | A coral seabed, rippled surface and depth-dependent underwater lighting |

For a lake reflection, start facing the entrance at about 4° tilt. Try a negative **Vertical shift** to leave more room for water below the Build. For a valley, lower **Mist** to bring out the cliffs.

The location list and saved settings live in [photo.ts](renderer/src/core/photo.ts). [landscapes.ts](renderer/src/core/landscapes.ts) generates a separate 3D block volume from the location, variation, placement and Build footprint. It leaves a clearing for the Build, keeps the view open on the camera side and extends the foreground for a narrow lens. Changing the camera sector or crossing the narrow-lens threshold can change the scenery.

[buildContent.ts](renderer/src/ui/content/buildContent.ts) turns these blocks into textured geometry using the game files. Studio keeps two meshes warm and caches up to 32 compressed generated landscapes under the local game-file cache in `scenery/`. Studio and command-line exports share the cache. A change to the Schematic bytes or terrain settings selects a different cache entry. The cache can be regenerated from the settings.

The [portrait renderer](renderer/src/scene/photograph.ts) combines the two meshes with sky, shadows, mist, depth of field and color grading. Lakeside and Desert oasis render a second camera mirrored across the water surface and sample it with small ripples. The Studio preview, gallery and PNGs use the same renderer at different resolutions.

#### Landscape library

In **Landscape → Landscape library**, choose a source and give the location a name. Studio creates `<workspace>/landscapes/<name>.litematic` and adds it to the library picker below the landscape tiles, **Location** and **Customize…** for every Build in the Workspace. Take that file along when moving photos that reference it to another Workspace.

* **Save current scenery** freezes the generated landscape around the current clearing without including the Build. Choose a generated location first. The saved trees and paths stay where they are when you move the camera.
* **Import a .litematic** accepts hand-built scenery. Studio centers the Build horizontally. Set the ground layer to the supporting block, counting from zero at the bottom.
* **Import a Java world** reads an existing Java 1.18+ world or dimension’s `region` folder. Close the world first. Enter the X, Y and Z of the ground block directly under the center of the Build. Studio reads 161 × 161 blocks from Y−8 through Y+55. The area must already be generated. Standard gzip, zlib and uncompressed Anvil chunks are supported. External and LZ4 chunks are unsupported.

Studio copies block states only. Entities and block-entity data are omitted. A snapshot stays fixed, so variations apply only to generated locations. Studio clears a temporary footprint for the Build and leaves the original world, Schematic and library file untouched. Check the preview for trees in the sightline or uneven ground before exporting.

#### Quick meadow export from the Viewer

Open a Schematic in the Viewer, choose **Save image**, then set **Scene** to **Flower meadow · Golden hour**. Adjust **Tilt** from 2° to 28° in the portrait preview. A lower angle shows more of the front, while a higher angle reveals the roof. **Auto** restores the suggested angle for the build (5° to 10°). Each time you open the dialog it starts with the automatic angle.

Choose **Save** to export a 1000 × 1500 PNG. The landscape appears only in the image. Your Schematic and the regular inspection Views stay unchanged.

The Viewer camera frames the visible blocks from the southeast, so show all layers for a complete exterior. For a Workspace Version the save dialog starts in that Version’s export folder.

To export with automatic tilt from this checkout, run these commands in `renderer/` with its dependencies installed.

```sh
pnpm build
pnpm shot path/to/house.litematic --meadow --out house.meadow.png --no-build
```

### Skills

Skills live once in `skills/<name>/` in the Agent Skills `SKILL.md` format. `.claude/skills` and `.agents/skills` are relative symlinks to `skills/`, so Claude Code and Codex both find them when a session starts in the checkout; a new skill needs no new link. On Windows, clone with symlinks turned on (Developer Mode, then `git clone -c core.symlinks=true …`), or the links arrive as text files and neither agent sees the skills.

## Install

Download the latest build from [Releases](https://github.com/inquotes/tuff-kit/releases).

- **Linux**: `tuff-kit-viewer-<version>-x86_64.AppImage`. Make it executable and run it:

  ```sh
  chmod +x tuff-kit-viewer-*.AppImage
  ./tuff-kit-viewer-*.AppImage path/to/build.litematic
  ```

  If your system has no FUSE 2, add `--appimage-extract-and-run`. To get a menu entry and "Open with…" for `.litematic` files, integrate the AppImage with a tool such as Gear Lever or AppImageLauncher.
- **Windows**: `tuff-kit-viewer-setup-<version>-x64.exe` installs for your user only, with no admin rights needed. It isn't code-signed yet, so SmartScreen warns on first run: choose **More info → Run anyway**. The installer associates `.litematic` files with the viewer.

On the command line, run `tuff-kit-viewer path/to/build.litematic`. Opening a second file while the viewer is running hands it to the open window.

The app updates itself from GitHub Releases. It checks once at start, downloads in the background, and installs the new version when you quit. If you're offline or there's nothing new, it carries on silently. On Linux this works only for the AppImage itself, and its folder must be writable; set `TUFFKIT_NO_UPDATE=1` to turn updates off.

| | Linux | Windows |
| --- | --- | --- |
| Settings and your Views (user-data folder) | `~/.config/tuff-kit/` | `%APPDATA%\tuff-kit\` |
| Game-file cache (see below) | `~/.cache/tuff-kit/` | `%LOCALAPPDATA%\tuff-kit\` |
| Default Views, licence and notices (read-only) | `resources/` inside the AppImage | `resources\` in the install folder |

## Game files

tuff-kit ships no Minecraft models or textures. The renderer reads them at run time from your own Minecraft client jar. It looks for the jar in this order:

1. the `--client-jar <path>` flag
2. a launcher's files (MultiMC, Prism Launcher, the official launcher)
3. tuff-kit's cache
4. a download from Mojang, saved into the cache

The cache is one folder per Target version, shared by every tuff-kit tool. It also holds the block catalog, `blocks.json`:

| OS | Folder |
| --- | --- |
| Linux | `$XDG_CACHE_HOME/tuff-kit/<version>/` (default `~/.cache/tuff-kit/<version>/`) |
| Windows | `%LOCALAPPDATA%\tuff-kit\<version>\` |

The client jar inside it is always named `client.jar`.

## Development

Needs Node 24 and pnpm 12. `renderer/` and `buildkit/` are separate packages, each with its own `pnpm install`; buildkit has no runtime dependencies of its own and imports the renderer's `src/core` and `src/node` by relative path, so install both.

```sh
cd renderer
pnpm install
pnpm dev          # run the app
pnpm test         # unit tests (the ones that need a client jar skip themselves without one)
pnpm typecheck
pnpm dist:linux   # build the AppImage into renderer/release/ (pnpm dist:win on Windows)
pnpm dist:dir     # just the unpacked app, quicker to try

cd ../buildkit
pnpm install
pnpm test
pnpm typecheck
```

Plain `node` runs `buildkit/` and the renderer's `src/core` and `src/node` with no build step, which is how `node build.ts` works inside a Build folder. So in those folders every relative import names its `.ts` file, and only TypeScript syntax that Node can strip is allowed: no enums, namespaces or constructor parameter properties. `pnpm typecheck` enforces it.

Packaging is configured in [`renderer/electron-builder.config.ts`](renderer/electron-builder.config.ts); the icon is drawn by `renderer/build/make-icon.py`. Only code that runs in the app belongs in `dependencies`: electron-vite bundles everything else, so renderer libraries go in `devDependencies`. CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) typechecks and tests both packages and builds the app on every push and pull request.

## Release

1. Bump `version` in `renderer/package.json` (for example to `0.2.0`) and commit.
2. Tag the commit and push the tag: `git tag v0.2.0 && git push origin v0.2.0`. The tag must match the version.
3. [`release.yml`](.github/workflows/release.yml) builds the AppImage and the Windows installer and attaches them, with their update files (`latest-linux.yml`, `latest.yml`, `*.blockmap`), to a **draft** release.
4. Check the draft on GitHub, edit the notes, and publish it. Installed apps update only once it's published.

## Licence

MIT; see [LICENSE](LICENSE). Code ported from other projects keeps its notice in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
