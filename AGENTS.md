# Repository scope

Commit reusable toolkit changes only. A general request to commit or push changes excludes individual Builds and generated work, even when the files are untracked.

- Keep Briefs, build scripts, custom Palettes, Schematics, notes, references and exports in the user's Workspace outside this checkout. Use `output/` for temporary local artifacts.
- Stage specific paths and review `git diff --cached --name-status` before committing. Leave unrelated work intact. Do not force-add ignored outputs.
- Include a new sample only when it serves a shared test and is cleared for redistribution. Document the test and add a narrow ignore exception.
