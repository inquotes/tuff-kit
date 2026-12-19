# Prepare a Release in Kit

A Release is a player-facing page and its files for one existing Version. A content revision can change the page or media without changing the Schematic. Everything stays in the private Build folder until the editor chooses a handoff. No step starts a Run or deploys a site.

## Editor workflow

1. In **Builds**, choose **Release** on the Version you want. Confirm the permanent Build ID and the Java release you intend to support. A name starting with a digit needs a letter-led ID. Kit looks for a local client. Choose its JAR manually for another installation. A matching data version verifies file compatibility only.
2. Use **Copy publication prompt** to ask an agent for player copy, or edit **Writing** yourself. The app never starts an agent. Open the draft folder to coordinate work. The draft can remain incomplete.
3. Choose [Studio photos](release-gallery.md), save [illustration plans](release-illustrations.md) and reconcile [survival items, recipes and icons](release-materials.md). **Materials** edits the private choices. **Review** shows both item lists and the counts behind them. Save changes before switching sections.
4. **Recheck** after outside edits. Read the actual page, download facts, private sources, setup findings and both material views. Verify the cover and every caption and marker against the final image. Look for essential answers wherever they occur. Missing or misleading answers require a correction. Suggestions are optional. Confirm each editorial check and warning, then choose **Approve** and confirm the revision in the native dialog. Only the editor may do this.
5. Choose **Export approved directory**. Give Web only the resulting `release/bundles/r<number>/` directory. The complete inventory is UTF-8 `release.json`, one Schematic, selected PNGs and visible icons. Copy the directory outside the Workspace. In the local Web checkout, run `node packages/release/validate.mjs <directory> [previous-directory]`. A repeat export of the same revision should be compared byte for byte, without the previous-directory argument. Web owns display variants, presentation and player state.

## Private folder contract for agents

Start only on an explicit publication request. Read the current files again before writing. Never run the build script, make a Version, change source files, approve or publish. Keep individual work out of Git.

| Under the Build | Owner and use |
| --- | --- |
| `release/draft.json` | Kit pins the Build ID, selected Version, full fingerprints, Java client and proposed revision. The selected Schematic and matching notes remain in the Build root. |
| `release/writing.json` | Author and editor share `page` and private `evidence`. Keep editor changes, merge only requested edits, and leave provisional references until review. |
| `release/gallery.json`, `release/illustrations/` | Exact Studio selection and separate reusable selections, renders and digests. |
| `release/materials.json`, `release/icons/` | Setup decisions, recipe choices, substitutions, explicit bases, reviewed display corrections and local PNGs. |
| `release/approvals.json`, `release/bundles/` | Editor decisions and immutable exports. Never edit these to work around a failed check. |

From the renderer directory, Node 24 can read and update a single section with the same stale-edit protection as the app. Supply an absolute Build folder in `BUILD`. A conflict means reread and merge. Do not regenerate from a template over a saved section.

```js
import { openSource } from './src/node/publication/source.ts';
import { inputs, correct, review } from './src/node/publication/review.ts';
const source = await openSource(process.env.BUILD);
const { writing, editToken } = await inputs(source);
// Edit the requested fields on writing, preserving the rest.
await correct(source, editToken, 'writing', writing);
const { errors, warnings, report } = await review(source.dir);
console.log({ errors, warnings, report });
```

Read the Brief, references and named notes, including any earlier instructions explicitly carried forward. Inspect the selected file and setup findings. Cite each check against this Version. File inspection can establish placement and wiring. Gameplay claims need a result, conditions and limits. Use the [format 1 schema](../renderer/src/node/publication/release.schema.json) for the player fields. A minimal private writing example follows.

```json
{
  "page": {
    "title": "Workshop",
    "category": "Crafting",
    "summary": "A covered workbench opens onto a sheltered yard.",
    "archetypes": ["architectural"],
    "credits": [{"creator": "Example designer", "contribution": "Architecture"}]
  },
  "evidence": {
    "sha256": "<selected schematic SHA-256>",
    "claims": [{"claim": "Access from the yard", "kind": "file", "source": "v001 doorway and notes"}],
    "gaps": "",
    "questions": []
  }
}
```

- Choose `architectural` and `technical` independently. Write the common introduction once. Describe access, connections and usable space where useful. Omit empty sections and generic installation guidance.
- Optional `explore` entries each need a short name, title, text and asset ID. Use final-image percentage targets for markers. A Usage illustration can reuse that same ID.
- Technical Builds need `usage.text` and `usage.verification` with a summary, evidence and `inGame` set to `pending`, `partial` or `tested`. Explain the mechanism, placement, loading, controls, supplies, capacity and known problems where relevant. Keep essential caveats in visible text or a note. Use ordered tasks for genuine procedures. Include recipe assumptions in `page.assumptions`.
- Record private claims as `file`, `gameplay` or `editor`. When citing a local file, add its Build-relative path to the claim, for example `"file": "scratch/test-log.txt"`. Kit fingerprints that file again before approval and export. For evidence outside the Build, record a dated observation directly or save a private copy inside the Build. Repeat any measured rate with its units in the matching gameplay claim.
- List untested behavior in `gaps`. Put essential unresolved issues in `questions` to block approval. Confirm creator, contribution and optional HTTPS source. Use `incorporates` only for confirmed independent IDs, including unpublished designs. Describe the relationship and supply complete instructions locally.
- Keep paths, private notes and open questions out of every player field. Review the full manifest in Kit.

## Corrections and recovery

A newer experimental Version has no effect. Switch explicitly to recheck geometry, routes, media, quantities, claims and credits. Never replace the bytes under a Version already pinned. Restore damaged files from backup. For a photo fix, replace the chosen export under the same ID. For a new test, update the private evidence and the affected claims, caveats and setup. Review again. Changed content requires a new approval and revision.

Exports are staged and validated beside the destination. Errors leave the last good revision in place. Restore missing inputs or move a damaged destination aside and retry. If external JSON edits cannot be parsed, correct the named private file first. Keep the private approval history with the Build.

The schema is a snapshot of Web's Phase 3 contract. When it changes, compare the schema and validation rules with Web, rerun the ingredient parity cases and validate exported directories with both tools. Run `pnpm build` then `node scripts/publication-e2e.ts` from `renderer/` for the synthetic desktop check.
