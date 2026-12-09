export interface PackedRect {
  readonly x: number;
  readonly y: number;
}

/**
 * Shelf packing: tallest first, left to right, a new shelf when a row is full.
 * All sizes and the returned positions are multiples of `align`. The width is a
 * power of two near the square root of the total area; the height is as small
 * as the shelves allow, rounded up to `align`.
 */
export function packShelves(
  sizes: readonly { width: number; height: number }[],
  align: number,
): { width: number; height: number; positions: PackedRect[] } {
  let area = 0;
  let widest = align;
  for (const size of sizes) {
    area += size.width * size.height;
    widest = Math.max(widest, size.width);
  }
  let width = align;
  while (width < widest || width * width < area) width *= 2;

  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b]!.height - sizes[a]!.height || sizes[b]!.width - sizes[a]!.width);
  const positions: PackedRect[] = new Array(sizes.length);
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const i of order) {
    const size = sizes[i]!;
    if (x + size.width > width) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    positions[i] = { x, y };
    x += size.width;
    shelf = Math.max(shelf, size.height);
  }
  const height = Math.max(align, Math.ceil((y + shelf) / align) * align);
  return { width, height, positions };
}
