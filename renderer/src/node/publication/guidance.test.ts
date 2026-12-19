import { expect, it } from 'vitest';
import { guidance, type Writing } from './guidance.ts';

const writing: Writing = {
  page: { title:'Tile', category:'Floor', summary:'A single tile.', archetypes:['architectural'],
    credits:[{creator:'Builder', contribution:'Floor'}] },
  evidence:{sha256:'abc', claims:[{claim:'Tile', source:'Plan', kind:'file'}], gaps:'', questions:[]},
};

it('keeps source notes private and allows an architectural page without a tour or Usage', () => {
  const result = guidance(writing, 'abc');
  expect(result.errors).toEqual([]);
  expect(result.page).toEqual(writing.page);
  expect(result.page).not.toHaveProperty('evidence');
  expect(guidance(writing, 'def').errors.join()).toMatch(/Version/);
});

it('distinguishes in-game evidence from file checks and keeps an independent unpublished reference', () => {
  const both: Writing = {...writing, page: {...writing.page, archetypes:['technical','architectural'],
    incorporates:[{id:'feeder', title:'Feeder', description:'Supplies the line.'}],
    usage:{text:'Load the feeder.', verification:{summary:'Checked', evidence:'Plan', inGame:'tested'}}}};
  expect(guidance(both,'abc').errors.join()).toMatch(/gameplay/);
  both.page.usage!.verification!.inGame = 'pending';
  both.evidence = {...both.evidence, gaps:'Rate unknown'};
  expect(guidance(both,'abc').errors).toEqual([]);
  expect(guidance(both,'abc').page.incorporates?.[0]?.id).toBe('feeder');
});

it('requires evidence for the specific rate even when another gameplay check passed', () => {
  const result = guidance({...writing, page:{...writing.page,summary:'Produces 50000 items/hour.'},
    evidence:{...writing.evidence,claims:[{kind:'gameplay',claim:'Door opens. Another machine produces 150000 items/hour.',source:'Test log'}]}},'abc');
  expect(result.errors.join()).toMatch(/rate/);
});
