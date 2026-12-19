# Preparing Illustrated Features

Start a Release in Builds. Check `release/illustrations/plans.json` for existing views. Kit uses perspective for room interiors and angled orthographic cutaways for details. It projects labels onto the final crop and skips obstructed targets. Recheck them if you change the View, selection or crop.

Show one idea per image. Frame the parts a player needs to see together. An eye-level view can convey scale. A cutaway can reveal a relationship hidden by the exterior. Try the result at phone width. If a wall hides the subject, change the cut or move the View before writing the caption.

Create the file if it is missing. Use the selected `schematic.version` and full `schematic.sha256` from `release/draft.json`. Edit the entries you own, preserving other selections. The example needs a volume at least six cells on each axis.

```json
{
  "version": "v001",
  "sha256": "<pinned schematic digest>",
  "illustrations": {
    "ground-floor": {
      "subject": "Workshop",
      "alt": "Cutaway of the workshop and its courtyard",
      "selection": { "layers": [0, 3] },
      "view": { "yaw": 145, "pitch": 36, "projection": "orthographic" },
      "size": [1600, 1600],
      "crop": "tight"
    },
    "lift": {
      "subject": "Lift wiring",
      "alt": "Side section showing the piston and the dust beneath the walkway",
      "selection": {
        "keep": [[1, 0, 1, 3, 5, 5]],
        "hide": [[1, 1, 2, 1, 4, 5]]
      },
      "view": { "yaw": -105, "pitch": 20, "projection": "orthographic" },
      "size": [1200, 1200],
      "crop": [50, 50, 1100, 1100]
    }
  }
}
```

Run from `renderer/` with Node 24 after installing Kit dependencies. Omit the ID to regenerate all plans. Add `--no-build` only when reusing a current renderer build.

```sh
node scripts/illustrate.ts "/path/to/workspace/builds/house"
node scripts/illustrate.ts "/path/to/workspace/builds/house" lift
```

## Choose what remains visible

- Work from the minimum corner of the merged volume, starting at zero. X goes east, Y up and Z south. All cell endpoints are inclusive. Set `layers` to the lowest and highest visible Y. Use a single layer for a slice or several for a floor plan. List Region names in `hiddenRegions` to remove whole Regions.
- Use `keep` to show the union of boxes, each written as `[minX,minY,minZ,maxX,maxY,maxZ]`. Isolate a detail with one box or group related systems with several. Omit it to keep the full volume. Subtract `hide` boxes for openings or a cross-section. Layer and Region limits still apply. The Viewer remeshes with the mask, keeping visible states and entities. The Schematic stays untouched.
- Choose a built-in View such as `top-ortho` or embed a saved View's JSON so edits to the original View file cannot change the result. Kit frames the visible bounds. `size` sets the transparent Render width and height in pixels, each 1–8192. Use `"tight"` to remove transparent margins or specify the output rectangle as `[left,top,width,height]` in pixels from the Render's top left.
- Inspect at phone width. Keep the route or mechanism legible, show enough surroundings for orientation and explain any hidden parts that affect operation. Empty selections, unknown Regions, outdated Versions and empty crops need correction. Regenerate and reopen the Release. A changed plan or PNG cannot silently substitute for the reviewed image.

## Reuse and review

Use a unique stable asset ID across photographs and illustrations. In `release/writing.json`, set `page.explore[].asset` to the ID. Reuse the same ID in `page.usage.illustration.asset` with a descriptive `label`. Only one PNG is needed. Keep illustrations out of the Gallery.

Add optional `markers` on the feature, each with a `title`, `text` and `x`, `y` target percentages from the top left of the **final cropped PNG**. Divide the target's pixel coordinates by the final width and height respectively and multiply by 100. Keep the title and detail short, for example **Workstation · Lectern**. Web positions the controls. Recheck every target, caption and alt description after changing geometry or framing.

The generated PNG and its private record live beside the plans. Kit verifies the rendering inputs and exact file digest on reopen. Correct alt text in the plan without rerendering. To retire a selection, remove the entry and update its references. Generated files left behind are excluded. When switching Versions, revisit each selection against the new geometry before updating the Version and digest and regenerating.
