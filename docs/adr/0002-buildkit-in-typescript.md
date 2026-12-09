# buildkit in TypeScript, sharing the renderer's core

`buildkit` (the building pieces and `.litematic` writer that a Run's build script calls) and the block catalog are written in TypeScript, next to `renderer/`, and share its `core/`, instead of in Python as ADR 0001 first assumed. The renderer already reads `.litematic` files, block states and the client jar in TypeScript, and the app's palette picker needs the same block data (colour, value, shapes), so one toolchain means one block catalog built in one place, and every Schematic `buildkit` writes can be read back by the renderer's own parser in tests. Node 24 runs a build script (`build.ts`) directly, with no build step.

## Considered Options

- **Python with Litemapy**: a ready-made `.litematic` writer, and agents write Python scripts a little more fluently. Rejected: a second toolchain, and a second reader of the block data and jar that could disagree with the renderer's.

## Consequences

- The block catalog comes from the client jar alone (blockstate files, block tags, textures), with no `server.jar` data generator and no Java. It is cached per Target version and never committed.
