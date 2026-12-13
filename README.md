# tuff-kit

A toolkit for designing, generating and showing Minecraft builds. The words it uses are defined in [GLOSSARY.md](GLOSSARY.md).

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

## What's here

- [`renderer/`](renderer/): a desktop app for Linux and Windows that opens a Litematica Schematic and draws it the way Minecraft does. Its Palettes and Builds areas are where you pick blocks, write Briefs and Feedback, and see the Versions an agent hands back. See [ADR 0001](docs/adr/0001-own-renderer-as-electron-desktop-app.md) for why it's built from scratch.
- [`buildkit/`](buildkit/): the library a build script calls to make a Schematic (building pieces, hard checks, the `.litematic` writer), and the `tuff-kit` command. Its [README](buildkit/README.md) is the API reference. See [ADR 0002](docs/adr/0002-buildkit-in-typescript.md).
- [`skills/`](skills/): what an agent follows to turn a Brief into a build: `build` (the workflow) and `style-guide` (how builds should look).

## Making a build

An agent (Claude Code or Codex) makes the Schematic; you give it a Brief and then Feedback. The two meet in a Build folder on disk, never directly ([ADR 0003](docs/adr/0003-build-folder-is-the-agent-contract.md)).

1. Make a Workspace, a private folder outside this repo that holds your Palettes and Builds:

   ```sh
   node buildkit/bin/tuff-kit.ts init ~/tuff-kit-work
   ```

   Then choose that folder in the app's **Settings**. (Choosing an empty folder there offers to set it up, which does the same as `init`.)

2. In **Palettes**, click the Families you want and save. In **Builds**, press **New Build** and write the Brief. Both are plain files, `palettes/<name>.yaml` and `builds/<name>/brief.md`, so you can write them by hand too:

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

### Flying through a build

Open a Schematic in the Viewer and click **Fly** or press **F**. Flight uses a 70° vertical field of view and lets you pass through walls and floors. Move the mouse to look around and click to identify the block under the crosshair.

Use **W/S** to fly forward or backward along your line of sight, **A/D** to strafe, **Space** to rise and **Shift** to descend. Scroll to change speed. Press **Esc** or **F** to return to orbit at your current position with the previous field of view. Choose a preset View to frame the whole build again.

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
