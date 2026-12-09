# Saved Views

Saved Views, one JSON file per View. When the viewer runs from the repository it saves Views here; the packaged app ships the Views in this folder as its default, read-only Views.

Only `*.json` files are read; anything else (like this README) is ignored.

Four Views are fixed: `tuff-kit render` uses them by default, and the build skill's check loop judges every build from them. The front of a build is its south face.

- `front-left` and `front-right`: perspective, three-quarter views from the front corners, a little above eye level.
- `top-down`: orthographic, straight down, north at the top.
- `side`: orthographic, a level elevation seen from the east.
