// Unproject the depth buffer and intersect each view ray with the water
// plane. Absorption depends on the submerged segment, even with the lens
// below the surface. The finish pass supplies frame, focus and lod.
export const immersionShader = /* glsl */ `
  uniform mat4 invP;
  uniform mat4 eyeWorld;
  uniform float surface;
  uniform float highSun;
  float n2(vec2 v){
    vec2 i=floor(v), f=fract(v);f=f*f*(3.-2.*f);
    vec4 a=fract(sin(dot(i,vec2(32.781,87.76))+vec4(0.,32.781,87.76,120.541))*4375.123);
    return mix(mix(a.x,a.y,f.x),mix(a.z,a.w,f.x),f.y);
  }
  float waves(vec2 x){
    x*=vec2(.62,1.6);
    x+=vec2(n2(x*.64),n2(x.yx*1.2))*2.1;
     return .39*sin(x.x*2.8-.6*x.y+sin(x.y*1.4))+.21*sin(4.7*x.y+.5*x.x+sin(x.x))+.19*sin(x.x*6.+1.7*x.y+sin(x.y*2.))+.13*sin(x.y*9.+1.7*x.x);
  }
  vec3 oceanTint(vec3 colour,float depthVal,vec2 uv){
    vec4 at=invP*vec4(uv*2.-1.,depthVal*2.-1.,1.);
    vec3 pos=(eyeWorld*vec4(at.xyz/at.w,1.)).xyz;
    vec3 eye=eyeWorld[3].xyz;
    vec3 ray=normalize(pos-eye);
    float t=abs(ray.y)<.000001 ? -1. : (surface-eye.y)/ray.y;
    float len=length(pos-eye);
    bool wet=eye.y<=surface;
    bool hit=t>=0. && t<len;
    bool underwater=pos.y<surface;
    float amount=wet?(hit?t:len):(hit?len-t:0.);
    vec3 p=eye+clamp(t,0.,len)*ray;
    vec2 u=p.xz;
    float swell=(waves(u)*.54+(n2(u*vec2(.91,3.12))-.5)*.88)*smoothstep(.02,.43,abs(ray.y));
    float shine=highSun;
    float caustic=pow(1.-abs(sin(pos.x*1.23+pos.z*.8+waves(pos.xz*.82)*2.1)*cos(pos.z*.74+waves(pos.zx*.95))),6.);
    if(underwater){
      colour*=vec3(.91,1.,1.07);
      colour+=vec3(.09,.14,.16)*caustic*shine;
    }
    vec3 farColor=mix(vec3(.015,.16,.24),vec3(.015,.29,.41),shine);
    if(wet){
      float shafts=pow(.5+.5*sin(110.*ray.x+sin(ray.x*74.+ray.y*8.)+ray.y*9.),4.);
      farColor+=vec3(.005,.12,.12)*(shafts+.65)*smoothstep(-.3,.36,ray.y);
      if(hit){
        vec3 overhead=mix(vec3(.07,.52,.63),vec3(.47,.96,.98),.48+.92*swell);
        colour=overhead*shine+vec3(.0,.15,.2);
      }
      amount=amount*.206+max(0.,amount-focus.x*.93)*.82;
    }
    if(!wet)amount*=mix(.46,.86,smoothstep(.06,.46,-ray.y));
    vec3 attenuation=exp(-vec3(.048,.022,.017)*amount);
    colour=mix(farColor,colour,attenuation);
    if(!wet&&underwater)colour=mix(colour,farColor,.78*smoothstep(0.,14.,surface-pos.y-10.));
    if(hit&&!wet){
      float edge=1.-clamp(-ray.y+.065*swell,0.,1.);
      float fresnel=.055+.44*pow(edge,4.);
      vec3 reflected=mix(vec3(.10,.39,.58),vec3(.64,.87,.96),edge)*(.55+shine*.5);
      float glint=smoothstep(.51,.77,swell)*smoothstep(.05,.5,abs(ray.y))*(.22+.78*smoothstep(.38,.73,n2(u*.21)));
      colour=mix(colour,reflected,fresnel)+vec3(.77,.89,1.)*glint*.45;
      colour+=vec3(.05,.07,.07)*swell;
      float coast=1.-smoothstep(.05,.47,.07+surface-pos.y);
      colour+=vec3(.62,.94,1.)*coast*(.88+swell*.25);
      float sparkle=smoothstep(.52,.85,n2(u*vec2(.56,2.25))+.42*swell)*smoothstep(.02,.35,-ray.y);
      colour+=vec3(.34,.68,.77)*sparkle*.088;
      float edgeDist=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
      float distortion=smoothstep(.0,.03,edgeDist)*smoothstep(1.,6.,amount);
      vec2 offset=vec2(swell,n2(u*vec2(.7,2.1))-.5)*vec2(.003,.0016)*distortion;
      colour+=(textureLod(frame,uv+offset,lod).rgb-textureLod(frame,uv,lod).rgb)*attenuation*.52;
    }
    return colour;
  }
`;
