# When a Run's tools fail

Each entry: what you see, why, and what to do. The rule throughout: what the user must fix, you tell them, exactly and once; you never work around setup by writing outside the Build folder or by putting machine-specific paths into `build.ts`.

## `Cannot find package 'yaml'` (or `fflate`, `fast-png`), or `electron-vite is not installed` / `Electron is not installed`

The checkout's packages aren't installed. buildkit uses the renderer's code, and `render` uses its Electron app. Install them (this is setup, not an edit to the checkout; it needs Node 24 and pnpm):

```sh
pnpm --dir renderer install
```

If `pnpm` or a recent enough `node` is missing, tell the user; don't install toolchains yourself.

## `Cannot find package 'buildkit' imported from <build>/build.ts`

The Workspace around the Build folder isn't set up for buildkit (its `package.json` and `node_modules/buildkit` link). The fix writes outside the Build folder, so ask the user before running it:

```sh
node buildkit/bin/tuff-kit.ts init <workspace>
```

It keeps the rest of an existing `package.json`.

## `… is not a Build folder` or `The Brief names Palette "…", which can't be read`

A Build must sit at `<workspace>/builds/<name>/`. A Brief can use a built-in Palette such as `builtin:mosswood` directly. Only custom Palettes need a file at `<workspace>/palettes/<palette>.yaml`. Check the Palette with `node buildkit/bin/tuff-kit.ts catalog --build <build>` and tell the user which path or Palette ID needs fixing.

## No client jar

Everything reads blocks, models and textures from the Minecraft client jar of the Target version (26.3). The tools look in the usual launcher folders (MultiMC, Prism Launcher, the official launcher), then in `~/.cache/tuff-kit/26.3/client.jar`, and otherwise download it from Mojang into that cache. `catalog` is the first command to need it. If the download fails (offline, or the session's sandbox blocks the network), the user can install 26.3 in a launcher, put the jar at the cache path, or let the session use the network.

`catalog` and `render` take `--client-jar <path>`, but `build.ts` and `make-version` don't: keep jar paths out of `build.ts`, since the script must run the same on any machine.

## Simulation fails to start or complete

Check `java -version`, `javac -version` (JDK 25) and the [server bundle and profile paths](../../docs/simulation.md). The simulator accepts `--server-jar`, `TUFF_KIT_SERVER_JAR` or the local GameTest cache. Keep the hash check intact. The client jar cannot substitute for the server bundle. Fix any profile or design errors indicated by the command or its `server.log`. If setup or the requested conditions remain unsupported, record that gap and continue handoff after the regular checks. Never use a live world as a fallback.

## `No display: DISPLAY and WAYLAND_DISPLAY are both unset`

The renderer is an Electron app and needs a display even for its hidden window. With `xvfb-run` on `PATH` it uses a virtual display by itself. Otherwise the user must run the session from a desktop or install xvfb.

Without Renders there is no check loop, so there is no Version: write `build.ts`, get it to pass the hard checks, and stop there, telling the user what blocked the Renders. The next Run starts from that `build.ts`.

## The first `render` is slow, or times out

`render` rebuilds the renderer from the checkout's sources the first time and after they change, which takes much longer than a Render (later Renders take seconds). If it times out, run it again with `--timeout 300`. `--verbose` shows the renderer's own output when a Render fails without a clear reason.

## The session can't write to the Build folder

The Build folder is outside the checkout, so a sandbox that only allows writing in the working directory (Codex's default, for example) blocks `build.ts`, `scratch/` and `make-version`. Ask the user to give the session write access to the Build folder; don't move the Build into the checkout.
