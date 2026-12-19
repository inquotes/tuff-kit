import { cutaway, type Cutaway } from '../../core/pick/cutaway.ts';
import type { BlockVolume, Vec3 } from '../../core/types.ts';
import { facing, viewOfPlacement } from '../../scene/framing.ts';
import type { Feature } from './guidance.ts';
import type { Plan } from './illustrations.ts';

export interface ViewRequest {
  subject:string;
  // Zero selects a section. Positive indices reference measured camera spaces.
  space:number;
  box:number[];
  from:keyof typeof bearings;
  pitch:number;
  markers:{block:string; at:number[]}[];
}
export const bearings = {north:0,northeast:45,east:90,southeast:135,south:180,southwest:-135,west:-90,northwest:-45};
export interface Pin { x:number; y:number; block:string; at:number[] }
interface Shot { plan:Plan; feature:Feature; pins:Pin[] }
type Box = [number,number,number,number,number,number];

function frame(volume:BlockVolume,selection:Cutaway) {
  const {min,max,hidden} = cutaway(volume,selection);
  const width = max[0]-min[0], height = max[1]-min[1], depth = max[2]-min[2];
  const center:Vec3 = [min[0]+width/2,min[1]+height/2,min[2]+depth/2];
  return {hidden,width,height,depth,center,radius:Math.hypot(width,height,depth)/2};
}

// Project the selected box and the actual blocks with the same orthographic
// basis. Test sight lines before putting a number on the final crop.
function section(volume:BlockVolume, asset:string, title:string, text:string, selection:Cutaway,
  yaw:number, pitch:number, labels:ViewRequest['markers']=[]):Shot {
  const {hidden,width,height,depth,center,radius} = frame(volume,selection);
  const [w,h,d] = volume.size;
  const [fx,fy,fz] = facing(yaw,pitch);
  const [rx,,rz] = facing(yaw+90,0);
  const [ux,uy,uz] = [-rz*fy,rz*fx-rx*fz,rx*fy];
  const side = 1600, scale = side/(2*radius*1.04);
  function inset(x:number,y:number,z:number) {
    return Math.max(0,Math.floor((side-scale*(width*Math.abs(x)+height*Math.abs(y)+depth*Math.abs(z)))/2)-16);
  }
  const left = inset(rx,0,rz), top = inset(ux,uy,uz);
  const pins:Pin[] = [];
  for (const {block,at} of labels) {
    if (at.length!==3 || !at.every((c,i)=>Number.isInteger(c) && c>=0 && c<volume.size[i]!)) continue;
    const [a,b,c]=at as [number,number,number];
    const p={x:a,y:b,z:c};
    const cell = (p.y*d+p.z)*w+p.x;
    if (!volume.cells[cell] || id(volume,cell)!==block) continue;
    if (hidden[cell]) continue;
    let blocked = false;
    for (let t=.5; t<2*radius; t+=.25) {
      const x=Math.floor(p.x+.5-t*fx), y=Math.floor(p.y+.5-t*fy), z=Math.floor(p.z+.5-t*fz);
      if (x<0 || x>=w || y<0 || y>=h || z<0 || z>=d) break;
      const i=(y*d+z)*w+x;
      if (i!==cell && !hidden[i] && volume.cells[i]) {
        blocked=true; break;
      }
    }
    if (blocked) continue;
    const dx=p.x+.5-center[0],dy=p.y+.5-center[1],dz=p.z+.5-center[2];
    const x=50+100*scale*(rx*dx+rz*dz)/(side-2*left);
    const y=50-100*scale*(ux*dx+uy*dy+uz*dz)/(side-2*top);
    if (Math.min(x,y,100-x,100-y)>5 && pins.every(m=>Math.hypot(x-m.x,y-m.y)>14))
      pins.push({x,y,block,at});
  }
  return {
    plan:{subject:title,alt:title+' cutaway, '+text,selection,view:{yaw,pitch,projection:'orthographic'},
      size:[side,side],crop:[left,top,side-2*left,side-2*top]},
    feature:{name:'Explore',asset,title,text},pins,
  };
}

// A single floor can contain several scenes. Keep distinct camera spaces
// instead of letting the largest room hide all of its neighbors.
interface Room { area:number; x:number; y:number; z:number; width:number; depth:number }
const spaceLimit=12;
function rooms(volume:BlockVolume) {
  const [w,h,d] = volume.size;
  const roof = new Int32Array(w*d);
  const result = [];
  for (let y=h-1; y>=0; y--) {
    const runs = new Int32Array(w+1);
    let floor:Room[]=[];
    for (let z=0; z<d; z++) {
      const stack:number[] = [];
      for (let x=0; x<=w; x++) {
        if (x<w) {
          const i=z*w+x;
          const solid=volume.cells[y*w*d+i];
          runs[x]=solid && roof[i]!>=y+4 ? runs[x]!+1 : 0;
          if (solid) roof[i]=y;
        }
        while (stack.length && runs[stack.at(-1)!]!>runs[x]!) {
          const depth=runs[stack.pop()!]!, start=(stack.at(-1) ?? -1)+1;
          const width=x-start, area=width*depth;
          // Only the leftmost column in an equal-height run is maximal.
          if (runs[start-1]===depth || Math.min(width,depth)<3 || area<18) continue;
          const overlaps=(r:Room)=>start<r.x+r.width && x>r.x && z>=r.z && z-depth+1<r.z+r.depth;
          if (floor.some(r=>r.area>=area && overlaps(r))) continue;
          floor=floor.filter(r=>!overlaps(r));
          floor.push({area,y,x:start,z:z-depth+1,width,depth});
          if (floor.length>spaceLimit) floor.sort((a,b)=>b.area-a.area).pop();
        }
        stack.push(x);
      }
    }
    result.push(...floor);
  }
  return result.sort((a,b)=>b.area-a.area);
}


function id(volume:BlockVolume,i:number) {
  return volume.states[volume.cells[i]!]!.name.replace(/^minecraft:/,'');
}

function spaces(volume:BlockVolume) {
  return rooms(volume).slice(0,spaceLimit).map(({x,y,z,width,depth},i)=>({
    space:i+1, floor:[x,y,z,x+width-1,y,z+depth-1] as Box,
  }));
}

// Keep the complete cell grid local. Give the planner bounds and evenly
// spaced occupied samples, including rare blocks absent from the top counts.
export function survey(volume:BlockVolume, budget=18000) {
  const [w,,d]=volume.size;
  type Group={block:string; count:number; bounds:Box; samples:Vec3[]; faces:Set<string>};
  const groups=new Map<string,Group>();
  volume.cells.forEach((state,i)=>{
    if (!state) return;
    const block=id(volume,i);
    const x=i%w, y=Math.floor(i/(w*d)), z=Math.floor(i/w)%d;
    let group=groups.get(block);
    if (!group) {
      group={block,count:0,bounds:[x,y,z,x,y,z],samples:[],faces:new Set()};
      groups.set(block,group);
    }
    const b=group.bounds;
    b[0]=Math.min(b[0],x); b[1]=Math.min(b[1],y); b[2]=Math.min(b[2],z);
    b[3]=Math.max(b[3],x); b[4]=Math.max(b[4],y); b[5]=Math.max(b[5],z);
    group.count++;
    const face=volume.states[state]!.properties.facing;
    if (face) group.faces.add(face);
  });
  const seen=new Map<string,number>();
  volume.cells.forEach((state,i)=>{
    if (!state) return;
    const group=groups.get(id(volume,i))!;
    const n=seen.get(group.block) ?? 0;
    seen.set(group.block,n+1);
    const total=Math.min(group.count,7);
    if (n===Math.round(group.samples.length*(group.count-1)/Math.max(1,total-1)))
      group.samples.push([i%w,Math.floor(i/(w*d)),Math.floor(i/w)%d]);
  });
  const locations=[];
  let remaining=budget;
  for (const {faces,...group} of [...groups.values()].sort((a,b)=>a.count-b.count)) {
    const entry=faces.size ? {...group,faces:[...faces]} : group;
    remaining-=JSON.stringify(entry).length+1;
    if (remaining<0) break;
    locations.push(entry);
  }
  return {spaces:spaces(volume),locations,omittedTypes:groups.size-locations.length};
}

function interior(volume:BlockVolume, floor:Box, asset:string, title:string, yaw:number):Shot {
  const [x,y,z,X,,Z]=floor;
  const [dx,,dz]=facing(yaw,0);
  const cx=(x+X+1)/2, cz=(z+Z+1)/2;
  const distance=Math.min((X-x-0.5)/(2*Math.abs(dx)),(Z-z-0.5)/(2*Math.abs(dz)));
  const view=viewOfPlacement({
    position:[cx-dx*distance,y+2.65,cz-dz*distance],
    target:[cx+dx*.5,y+2.55,cz+dz*.5],
    projection:{kind:'perspective',fov:70},
  },frame(volume,{}),1.5,{name:title,aspect:null,framing:{kind:'fit-sphere',margin:.04}});
  return {plan:{subject:title,alt:title+' at eye level',selection:{},view,size:[1440,960],crop:'tight'},
    feature:{name:'Explore',asset,title,text:'Eye-level view'},pins:[]};
}

/** Translate a bounded editorial choice into renderer-owned geometry. */
export function directedPlans(volume:BlockVolume, requests:ViewRequest[]):Shot[] {
  const available=spaces(volume);
  const shots:Shot[]=[];
  const used=new Set<string>();
  for (const req of requests) {
    const asset='view-'+(shots.length+1);
    const yaw=bearings[req.from];
    if (!Number.isFinite(yaw) || req.pitch<0 || req.pitch>90) continue;
    const floor=available.find(s=>s.space===req.space)?.floor;
    const key=JSON.stringify(floor ? [floor,yaw] : [req.box,yaw,req.pitch]);
    if (used.has(key)) continue;
    if (floor) shots.push(interior(volume,floor,asset,req.subject,yaw));
    else if (req.space===0 && req.box.length===6) {
      const selection={keep:[req.box as Box]};
      try {
        shots.push(section(volume,asset,req.subject,'Cutaway',selection,yaw,req.pitch,req.markers));
      } catch {
        // Invalid or empty selection. Other requests can still be useful.
        continue;
      }
    } else continue;
    used.add(key);
  }
  return shots;
}

/** Offline drafts offer a neutral View without guessing the Build's use. */
export function explorePlans(volume:BlockVolume):Shot[] {
  const [w,h,d]=volume.size;
  if (Math.min(w,h,d)<3 || !volume.cells.some(Boolean)) return [];
  const [room]=spaces(volume);
  if (room) return [interior(volume,room.floor,'interior','Interior',-135)];
  const base=Math.floor(volume.cells.findIndex(Boolean)/(w*d));
  return [section(volume,'floor-cutaway','Section','Lower layers',{layers:[base,Math.min(h-1,base+Math.ceil(h/2))]},145,36)];
}
