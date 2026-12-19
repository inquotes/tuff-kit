/** Display a survival quantity in full stacks, remainder and inventory slots. */
export function stackSummary(units: number, limit: number) {
  return { units, stacks: Math.floor(units / limit), remainder: units % limit, slots: Math.ceil(units / limit) };
}
