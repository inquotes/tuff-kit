# Our own renderer, as an Electron desktop app

The schematic renderer is written from scratch (our own `.litematic` parser, blockstate and model resolution, and mesher) in TypeScript, on Three.js as the 3D layer only, and ships as an Electron desktop app for Linux and Windows. It reads models and textures at run time from the user's own Minecraft client jar, which a desktop app can do directly and a public web viewer cannot do without redistributing Mojang's files. Electron bundles its own Chromium, so a View renders the same on every machine; that matters because Views will later define the agent's repeatable renders.

## Considered Options

- **Wrap Nucleation** (MIT, Rust): already parses, meshes, renders headless and animates. Rejected because it does far more than we need and we'd be shaping our tool around its choices instead of building exactly what we want.
- **Build on deepslate** (MIT, WebGL): handles blockstate and model resolution. Rejected in favour of owning that logic; deepslate is kept as a reading reference and an MIT source for ported block-entity geometry.
- **Browser viewer**: rejected because the renderer depends on game files on the user's machine, and an installed, self-updating app is easier to keep in step across computers.
- **Tauri**: uses the system webview (WebKitGTK on Linux, WebView2 on Windows), so renders would differ between machines.
- **Rust + wgpu native**: smaller and natively headless, but a new toolchain and immediate-mode UI for every panel.

## Consequences

- ~~tuff-kit has two toolchains: Node/TypeScript for `renderer/`, Python for `buildkit` and `blocks/`. They share a documented jar cache layout, not code.~~ Superseded by [ADR 0002](0002-buildkit-in-typescript.md): `buildkit` is TypeScript too and shares the renderer's core.
- Viewing comes first; headless renders for agents come later through a hidden Electron window running the same renderer.
