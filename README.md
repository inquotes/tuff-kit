# tuff-kit

A toolkit for designing, generating and showing Minecraft builds. The words it uses are defined in [GLOSSARY.md](GLOSSARY.md).

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

## What's here

- [`renderer/`](renderer/): a desktop app for Linux and Windows that opens a Litematica Schematic and draws it the way Minecraft does. See [ADR 0001](docs/adr/0001-own-renderer-as-electron-desktop-app.md) for why it's built from scratch.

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

The cache is one folder per Target version, shared by every tuff-kit tool:

| OS | Folder |
| --- | --- |
| Linux | `$XDG_CACHE_HOME/tuff-kit/<version>/` (default `~/.cache/tuff-kit/<version>/`) |
| Windows | `%LOCALAPPDATA%\tuff-kit\<version>\` |

The client jar inside it is always named `client.jar`.

## Development

Needs Node 24 and pnpm 12.

```sh
cd renderer
pnpm install
pnpm dev          # run the app
pnpm test         # unit tests (the ones that need a client jar skip themselves without one)
pnpm typecheck
pnpm dist:linux   # build the AppImage into renderer/release/ (pnpm dist:win on Windows)
pnpm dist:dir     # just the unpacked app, quicker to try
```

Packaging is configured in [`renderer/electron-builder.config.ts`](renderer/electron-builder.config.ts); the icon is drawn by `renderer/build/make-icon.py`. Only code that runs in the app belongs in `dependencies`: electron-vite bundles everything else, so renderer libraries go in `devDependencies`. CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) typechecks, tests and builds every push and pull request.

## Release

1. Bump `version` in `renderer/package.json` (for example to `0.2.0`) and commit.
2. Tag the commit and push the tag: `git tag v0.2.0 && git push origin v0.2.0`. The tag must match the version.
3. [`release.yml`](.github/workflows/release.yml) builds the AppImage and the Windows installer and attaches them, with their update files (`latest-linux.yml`, `latest.yml`, `*.blockmap`), to a **draft** release.
4. Check the draft on GitHub, edit the notes, and publish it. Installed apps update only once it's published.

## Licence

MIT; see [LICENSE](LICENSE). Code ported from other projects keeps its notice in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
