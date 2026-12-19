import { expect, it } from 'vitest';
import { buildVolume, parseLitematic } from '../../core/schematic/index.ts';
import { litematic } from '../../core/schematic/test-litematic.ts';
import { directedPlans, explorePlans, survey, type ViewRequest } from './explore.ts';

function sculpture() {
  const cells=new Uint8Array(9*7*9);
  const index=(x:number,y:number,z:number)=>x+9*(z+7*y);
  for (const y of [0,4,8]) cells.fill(1,index(0,y,0),index(0,y+1,0));
  cells[index(4,2,3)]=2;
  cells[index(4,2,4)]=3;
  return buildVolume(parseLitematic(litematic([{
    name:'Private region',position:[-20,12,-4],size:[9,9,7],cells,
    table:[{name:'minecraft:air'},{name:'minecraft:purpur_block'},
      {name:'minecraft:amethyst_block'},{name:'minecraft:observer',properties:{facing:'east'}}],
  }])));
}

const view:ViewRequest={subject:'Suspended crystal',space:0,box:[0,0,0,8,4,6],from:'north',pitch:0,
  markers:[{block:'amethyst_block',at:[4,2,3]},{block:'observer',at:[4,2,4]},
    {block:'fiction',at:[2,0,0]},{block:'purpur_block',at:[1,8,2]}]};

it('surveys occupied cells in merged coordinates without exporting the grid or region names',()=>{
  const volume=sculpture();
  const summary=survey(volume);
  expect(summary.locations).toContainEqual({block:'observer',count:1,bounds:[4,2,4,4,2,4],samples:[[4,2,4]],faces:['east']});
  expect(summary.locations.at(-1)!.samples).toHaveLength(7);
  expect(summary.spaces.map(s=>s.floor[1])).toContain(4);
  expect(JSON.stringify(summary)).not.toMatch(/Private region|cells/);
  expect(survey(volume,1)).toMatchObject({locations:[],omittedTypes:3});
});

it('can look inside two separated rooms on a single floor',()=>{
  const volume=sculpture();
  for(let z=0;z<7;z++) volume.cells[9*(7+z)+4]=1;
  const rooms=survey(volume).spaces.filter(s=>s.floor[1]===0);
  expect(rooms.map(r=>r.floor[0]).sort()).toEqual([0,5]);
});

it('requires an exact, visible block inside the crop and projects from the requested side',()=>{
  const [north,south]=directedPlans(sculpture(),[view,{...view,from:'south'}]);
  expect(north!.pins).toMatchObject([{block:'amethyst_block',x:50,y:50}]);
  expect(south!.pins).toMatchObject([{block:'observer',x:50,y:50}]);
});

it('rejects invalid, empty and repeated requests without losing a usable interior',()=>{
  const volume=sculpture();
  const room={...view,space:1,box:[],markers:[]};
  const shots=directedPlans(volume,[{...view,box:[0,1,1,2,1,1]},{...view,space:100},
    {...view,box:[-1,0,0,99,2,2]},room,{...room,subject:'Duplicate'}]);
  expect(shots).toHaveLength(1);
  expect(shots[0]!.plan.view).toMatchObject({projection:{kind:'perspective'}});
  expect(explorePlans(volume)[0]!.feature).toMatchObject({title:'Interior'});
  expect(directedPlans(volume,[])).toEqual([]);
});
