# Preparing the Material Checklist

Open **Materials** on the pinned Release. Kit counts the items in the Build and uses the matching client to calculate Raw Ingredients. Dyes and recognized items without a clear recipe default to **Gather directly**. You can approve the Release without deciding how players will obtain them. Unsupported placements, unknown items and invalid saved decisions still need review.

For a partial draft or new starting supplies, save your edits and choose **Fill missing choices** in Materials. Kit keeps existing decisions and adds suggestions for newly required ingredients. **Edit JSON** opens the Build's private `release/materials.json` for advanced corrections. Previous decisions can stay in the file when temporarily unused. Only reachable items leave the Build.

## Check placements and setup

Review **Placement, setup, recipe and display evidence**. The resolved volume counts occupied positions separately from the cost per state. Double slabs consume two units, paired halves and extended pistons count once, and wire consumes dust. Lighting a Nether portal creates its interior, so Kit counts only the obsidian frame for the portal. A state without a safe mapping blocks approval. Copy its exact key from the report, including sorted properties, into `placements`. Give the consumed items **per cell** and a reason. An empty map records a reviewed exclusion.

Minecarts count even when a paste may already place them. Check detected counts before adding anything. Use `add` for a missing item and `correct` for the final total of an existing one. A correction to zero removes the quantity. Duplicate decisions fail. Set `sha256` to the full Schematic digest from the source after reviewing these decisions. Recheck them when selecting different geometry.

This example uses a placeholder for the digest. Replace it before saving.

```json
{
  "sha256": "<selected Schematic digest>",
  "placements": {
    "minecraft:farmland;moisture=7": {
      "items": { "dirt": 1 },
      "reason": "Till the dirt in place with a reusable hoe."
    }
  },
  "setup": [
    { "id": "hopper_minecart", "kind": "add", "quantity": 1, "reason": "Place on the rail after construction." }
  ]
}
```

The report separates water, waterlogged cells, container supplies, loose items and other entities. Explain renewable water, reusable buckets, player-supplied mobs, tools, paste settings and required starting supplies in the player guidance wherever relevant. Add supplies to the checklist only when the player must bring them. Review unusual states and incomplete paired blocks against the Schematic.

## Choose recipes

Kit reads shaped and shapeless crafting and smelting recipes from the selected client. When a recipe is missing or the choice of recipe or ingredient is unclear, Kit keeps the item and its full quantity in Raw Ingredients. For example, red concrete still counts sand, gravel and red dye. Players can obtain that dye however they like.

Under **Materials → Optional recipes**, choose a specific recipe to count its inputs, or switch back to **Gather directly**. Saved choices and previously approved calculations stay in effect. For JSON edits, use the exact recipe filename stem or tag key. A substitution applies throughout the graph. A one-for-one transformation records a consumed input and the process. Remove conflicting choices when switching to a base.

```json
{
  "bases": ["spruce_log", "coal"],
  "choices": { "stick": "stick" },
  "substitutions": {
    "#planks": "spruce_planks",
    "#spruce_logs": "spruce_log",
    "coal|charcoal": "coal"
  },
  "transformations": {
    "stripped_spruce_log": { "input": "spruce_log", "reason": "Strip with an axe." }
  }
}
```

Check **Materials** and **Raw Ingredients** separately. Shared batches combine direct and indirect demand before rounding. Only ingredients consumed by the recipe count, including coal used for torches. Processing fuel and reusable equipment are excluded. Explain substitutions, exclusions, practical stopping points and uncertainty in the page's `assumptions`. Keep private reasons out of public text.

## Review names, stacks and icons

Kit uses the selected client's English names and renders GUI item models into PNGs in `release/icons/`. Review the art, especially transparent and special models. For a missing or unsuitable model put a reviewed PNG in that folder. A display correction may supply any of `name`, `stack` and `icon` with a required reason. Supply all three for a missing definition. Use a flat lowercase filename. For example,

```json
{
  "display": {
    "tile": { "name": "Glazed Tile", "stack": 16, "icon": "glazed.png", "reason": "Verified in the selected client. Original replacement artwork." }
  }
}
```

Display records are required for finished items and bases. Check slots for single items. Changing a recipe can bring new bases into view. If a generated icon was edited in place, move it aside and rerun. Use the replacement field for intentional edits.

### Stack limit provenance

The checked clients are identified by full archive SHA-256 in `renderer/src/node/publication/materials/display.ts`. Every English item definition matched a registry ID in each vanilla archive. The compact groups were checked exhaustively against the bound default item components for Java 26.3 (1,658 IDs) and 26.4 (1,686 IDs). A different archive requires reviewed limits.

To verify another client during development, bootstrap its vanilla registries, bind `BuiltInRegistries.DATA_COMPONENT_INITIALIZERS` using `VanillaRegistries.createWorldLookup()`, and compare each `BuiltInRegistries.ITEM` key and `Item.getDefaultMaxStackSize()` with the candidate groups. Only add the archive digest after comparing every ID. Keep registry dumps private. Kit requires no Java runtime for this lookup.
