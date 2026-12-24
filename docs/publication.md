# Prepare a Release in Kit

A Release is a player-facing page and its files for one existing Version. A content revision can change the page or media without changing the Schematic. Drafts stay in the private Build folder. Optional AI editing sends selected inputs to OpenAI as described below. No step starts a Run or deploys a site.

## Default credit

In **Settings → Default Release credit**, enter a creator and contribution and choose **Save default**. Kit saves the pair in this desktop profile and uses it across Workspaces for both local and AI drafts. Reopening an unapproved draft fills an empty credit list or an old blank creator placeholder. Existing names, links, extra contributors and approved Releases stay intact.

In **Review → Credits**, edit the credit for an individual Release or add other contributors. Check attribution before approving. Changing or clearing the default in Settings leaves credits already saved on a Release in place.

## First draft with OpenAI

In **Settings → Release AI**, enter an OpenAI API key and choose **Save and enable**. Kit encrypts the key in the local app profile with the OS credential service. Uncheck automatic drafting to use AI only on request. Remove the saved key for local editing only.

The first **Release** for a Build with no previous draft uses up to two paid requests.

1. **Plan the shoot.** GPT-5.4 reads the Build name, Version, dimensions, common block counts, inventory and entity summaries, and excerpts from the Brief and current Version notes. Kit supplies measured clear spaces, bounds, sampled block coordinates and observed facings. The model chooses Studio lighting and landscape, then suggests up to four interior perspectives or cutaways. It can skip Explore.
2. **Render locally.** Kit computes materials and setup findings, reuses a complete Studio set or renders four photos, and frames the requested views. It drops empty or invalid selections and checks marker blocks, visibility, crop and spacing against the Schematic.
3. **Review the pictures and write.** GPT-5.4 sees the Build facts and excerpts, measured block bounds for new tours, draft text, open questions, material and setup facts and up to eight reduced images. It reviews the new images without their proposed titles. It can discard or reorder candidates and omit markers. It chooses a page type, writes player copy and gallery descriptions, picks a cover and flags unknowns. Kit validates the result before saving. The model cannot verify gameplay, assign credits, change quantities, move markers or approve a revision.

Kit sends selected text and images, including potentially private notes. Keep sensitive information out of these inputs. The Schematic, client JAR, scripts and entire Workspace are never attached. Requests use `store: false`. See [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data) for retention details.

Reopening, switching Versions on an existing draft and **Recheck** do not spend credits. After a failed request, continue with the local draft. For an unapproved draft, choose one of these previews and review the result before **Apply AI edits**.

- **Preview AI edits** makes one paid writing request with the current sections and images. It preserves the Explore selections and marker positions.
- **Preview AI tour** uses up to two paid requests to plan and review fresh Explore images and edit the page. It keeps the gallery photos and can change order and descriptions. Applying replaces the tour, including any linked Usage illustration. Kit retains the previous PNGs and backs up replaced plans and writing under `release/illustrations/before-<new image id>.json`. Drafts with prior approvals or separate illustrations outside Explore need manual image editing.

Kit estimates the cost from reported tokens at standard [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4) rates. The estimate excludes discounts. Check your API account for actual usage and credit balance. Kit does not impose a monthly cap.

## Editor workflow

1. In **Builds**, choose **Release** beside the Version you like. Kit checks the Schematic, finds a matching local Minecraft client, drafts the page, calculates materials and prepares four [Studio photos](release-gallery.md). You can close the window and return later. Existing sections stay intact. If another Version is pinned, Kit asks before switching and keeps the existing sections for rechecking.
2. In **Review**, click a thumbnail to inspect a photo and click the large image to enlarge it. Choose **Edit details**, **Edit view**, **Edit Usage** or **Edit Credits** to open the matching fields beside the live preview. Use **Page type** and the **Explore** and **Usage** switches to decide what belongs on the page. Resolve open questions and choose **Save draft** (Ctrl+S) to recheck your changes before changing tabs. **Discard edits** returns to the last saved draft. Use **Gallery** to change landscape or lighting and **Materials** to adjust [supplies and sourcing choices](release-materials.md).
3. For optional deeper work involving local references, attribution research, custom [illustrations](release-illustrations.md) or sourcing, choose **Copy agent prompt**. Check the prompt before sharing it with a coding agent in the tuff-kit checkout. It contains your local folder path and the exact Schematic fingerprint.
4. **Recheck** after outside edits. If the draft has errors, choose **View blockers** to see what needs fixing. Dyes and recognized items without a clear recipe default to **Gather directly**. Change these choices in **Materials** if you want a more detailed breakdown. The editor checklist appears once the draft passes validation. Read the actual page, download facts, private sources, setup findings and both material views. Verify the cover and every caption and marker against the final image. Suggestions are optional. Confirm each editorial check and warning, then choose **Approve** and confirm the revision in the native dialog. Only the editor may do this.
5. Choose **Export approved directory**. Give Web only the resulting `release/bundles/r<number>/` directory. The complete inventory is UTF-8 `release.json`, one Schematic, selected PNGs and visible icons. Copy the directory outside the Workspace. In the local Web checkout, run `node packages/release/validate.mjs <directory> [previous-directory]`. A repeat export of the same revision should be compared byte for byte, without the previous-directory argument. Web owns display variants, presentation and player state.

## What Kit prepares

Kit derives the permanent ID from the Build folder, adding `build-` for a leading digit. It checks the Schematic's data version against installed Minecraft clients. The matching client provides the textures and recipes for this Release. On Windows, Kit checks Prism Launcher, the official launcher, portable MultiMC under `%USERPROFILE%\MultiMC` and `%SystemDrive%\Apps\MultiMC`, and Kit's local cache. If your launcher lives elsewhere, use **Choose game file** to select its matching client JAR. Kit remembers it with the draft.

Matching files establish compatibility only. The local starter describes dimensions and common blocks and offers a neutral interior, section or gallery photo. It leaves operating advice to the author. Review the suggested classification, instructions, supplies and third-party credits before approving.

**Player experience** in Version notes gives the editor a head start. Describe what a player should see or do, where the interesting parts are, any constraints that change play, and what was actually tested. Include details carried forward from previous Versions. Use merged cell positions when helpful. The minimum corner is zero on each axis. X increases east, Y up and Z south. Existing notes still work.

**Explore** should show something the gallery misses. Check each selection, sight line and label against the actual Render. A page can have no tour when the gallery already shows everything.

**Usage** explains what to do and what happens. It can include a separate caution, genuinely distinct tasks or an image from Explore. Check behavior against the notes and available gameplay evidence. A block count cannot prove function.

The first draft for a Technical or Both Brief starts with the corresponding page type and a Usage section for you to complete. Gameplay starts pending. If [a simulation](simulation.md) matches the selected Schematic's SHA-256 and the raw observations reproduce its summary, Kit records the measurements as partial gameplay evidence. Check the instructions in game and resolve any outstanding questions. A passing simulation alone cannot verify the whole player experience.

The private claims link the summary, conditions and observations in the Build folder. Retesting or changing the Brief preserves existing draft edits. Review and update those claims if you use a later trial.

**Technical** and **Both** require Usage and verification. Switching to **Architectural** hides Usage and keeps Explore as it is. Hiding Usage also switches a technical page to Architectural. You can turn Usage back on for optional instructions without changing the page type.

On an older unapproved Kit draft, choose **Replace floor plans** in Review to replace the original overhead Explore images and captions locally. Kit saves the old plans and writing in `release/illustrations/before-interiors.json` and keeps the original PNGs. It leaves Usage and the gallery alone. Use **Preview AI edits** for a new writing pass, or edit the page in Review. The local action skips custom selections and illustrations shared with Usage.

Reopen **Release** to add a missing tour to an older Kit starter for the same Version. To add a view manually, open **Explore** in the editor, select a photo or illustration and choose **Add view**. Hiding Explore or removing its last view opts out of automatic generation. A hidden section keeps its text, markers, tasks and image references in the private draft, even after saving. Switch it back on to restore it. Only illustrations referenced by visible sections go into the Release. The private `hidden` and `autoExplore` fields stay in `writing.json`.

Reopening a saved gallery preserves the selected files, order and descriptions. Use **Recheck** after outside edits. A failed shoot leaves the draft editable. A changed or missing approved input requires deliberate repair. **Source** shows the fingerprints and opens the private folder. **Edit JSON** is available for advanced corrections.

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

- Choose `architectural` and `technical` independently. Explain what makes this Build worth exploring in the introduction. Omit empty sections and generic installation guidance.
- Optional `explore` entries each need a short name, title, text and asset ID. Group one idea per view. Let a label carry the caption unless a short sentence adds something useful. Keep a marker only when its role or detail helps the player interpret the picture. Use final-image percentage targets for markers. A Usage illustration can reuse that same ID.
- Technical Builds need `usage.text` and `usage.verification` with a summary, evidence and `inGame` set to `pending`, `partial` or `tested`. Describe how to use it in one short paragraph, or two for linked systems. Follow the player's action to the result. Add setup, supplies and controls only where they affect use. Keep essential caveats in visible text or a note. Use ordered tasks for genuine procedures. Include recipe assumptions in `page.assumptions`.
- Record private claims as `file`, `gameplay` or `editor`. When citing a local file, add its Build-relative path to the claim, for example `"file": "scratch/test-log.txt"`. Kit fingerprints that file again before approval and export. For evidence outside the Build, record a dated observation directly or save a private copy inside the Build. Repeat any measured rate with its units in the matching gameplay claim.
- List untested behavior in `gaps`. Put essential unresolved issues in `questions` to block approval. Confirm creator, contribution and optional HTTPS source. Use `incorporates` only for confirmed independent IDs, including unpublished designs. Describe the relationship and supply complete instructions locally.
- Keep paths, private notes and open questions out of every player field. Review the full manifest in Kit.

## Corrections and recovery

A newer experimental Version has no effect. Switch explicitly to recheck geometry, routes, media, quantities, claims and credits. Never replace the bytes under a Version already pinned. Restore damaged files from backup. For a photo fix, replace the chosen export under the same ID. For a new test, update the private evidence and the affected claims, caveats and setup. Review again. Changed content requires a new approval and revision.

Exports are staged and validated beside the destination. Errors leave the last good revision in place. Restore missing inputs or move a damaged destination aside and retry. If external JSON edits cannot be parsed, correct the named private file first. Keep the private approval history with the Build.

The schema is a snapshot of Web's Phase 3 contract. When it changes, compare the schema and validation rules with Web, rerun the ingredient parity cases and validate exported directories with both tools. Run `pnpm build` then `node scripts/publication-e2e.ts` from `renderer/` for the synthetic desktop check.
