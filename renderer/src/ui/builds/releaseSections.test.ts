import { expect, it } from 'vitest';
import type { Writing } from '../../node/publication/guidance.ts';
import { usageQuestion } from '../../node/publication/playerGuide.ts';
import { hideExplore, setPageType, setUsage, showExplore } from './releaseSections.ts';

function draft():Writing {
  return {
    page:{
      title:'Mill',category:'Workshop',summary:'A mill.',archetypes:['technical'],credits:[],
      explore:[{asset:'floor',name:'Explore',title:'Floor',text:'Input',markers:[{x:12,y:40,title:'Box',text:'Storage'}]}],
      usage:{
        text:'Load grain.',tasks:[{title:'Grind',steps:['Turn the wheel.']}],
        verification:{inGame:'partial',summary:'Partial',evidence:'Tested input.'},
        illustration:{asset:'floor',label:'Input'},
      },
    },
    evidence:{sha256:'test',questions:[usageQuestion,'Confirm author'],gaps:'Output',claims:[]},
  };
}

it('switches a technical-only page to architectural without losing the tour or unrelated checks',() => {
  const writing = draft();
  setPageType(writing,'architectural');
  expect(writing.page.archetypes).toEqual(['architectural']);
  expect(writing.page.usage).toBeUndefined();
  expect(writing.page.explore).toEqual(draft().page.explore);
  expect(writing.evidence.questions).toEqual(['Confirm author']);
  setPageType(writing,'both');
  expect(writing.page.usage).toEqual(draft().page.usage);
  expect(writing.evidence.questions).toContain(usageQuestion);
  expect(writing.hidden).toBeUndefined();
  setUsage(writing,false);
  expect(writing.page.archetypes).toEqual(['architectural']);
  setUsage(writing,true);
  expect(writing.page.archetypes).toEqual(['architectural']);
  expect(writing.page.usage).toEqual(draft().page.usage);
});

it('keeps marker edits and shared images when hiding and restoring sections independently',() => {
  const writing = draft();
  hideExplore(writing);
  expect(writing.autoExplore).toBe(false);
  expect(writing.page.usage?.illustration?.asset).toBe('floor');
  setUsage(writing,false);
  showExplore(writing);
  expect(writing.page.explore).toEqual(draft().page.explore);
  expect(writing.page.usage).toBeUndefined();
  expect(writing.hidden?.usage).toEqual(draft().page.usage);
});

it('adds pending verification when promoting optional instructions to technical',() => {
  const writing = draft();
  writing.page.archetypes = ['architectural'];
  writing.page.usage = {text:'Start here.'};
  writing.evidence.gaps = '';
  setPageType(writing,'technical');
  expect(writing.page.usage).toMatchObject({text:'Start here.',verification:{inGame:'pending'}});
  expect(writing.evidence.gaps).toBeTruthy();
});
