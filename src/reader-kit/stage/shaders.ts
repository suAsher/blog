import { MAX } from './shape';

/** Machined metal on a dark floor: a key light with soft shadows, a cool light
 * from behind, highlights that follow the turning marks, and lit edges. */
const OUTLINE = `uniform float wave[8];
float swell(float a){return 1.+wave[1]*sin(2.*a)+wave[0]*cos(2.*a)+wave[3]*sin(3.*a)+wave[2]*cos(3.*a)+wave[5]*sin(5.*a)+wave[4]*cos(5.*a)+wave[7]*sin(9.*a)+wave[6]*cos(9.*a);}`;
const PLACE = `in vec3 v;uniform vec4 ring[${MAX + 1}];uniform vec3 shade[${MAX + 1}];${OUTLINE}
vec3 at(float r,float a,float y){float w=r*swell(a);return vec3(cos(a)*w,y,sin(a)*w);}
void place(out vec3 p,out vec3 n,out float edge){
  int i=int(v.x),k=int(v.z);float a=v.y,r1=ring[i+1].x-.004,r0=ring[i].x+.004,h=ring[i+1].y;
  float b=max(min(.012,(r1-r0)*.28),0.);r1=max(r1,r0);
  vec3 t=at(1.,a+.01,0.)-at(1.,a-.01,0.),o=normalize(vec3(t.z,0.,-t.x)),up=vec3(0.,1.,0.);if(dot(o,vec3(cos(a),0.,sin(a)))<0.)o=-o;
  edge=(k==2||k==3||k==6||k==7)?1.:0.;
  if(k==0){p=at(r0,a,0.);n=-o;}else if(k==1||k==2){p=at(r0,a,h-b);n=k==1?-o:normalize(up-o);}
  else if(k==3||k==4){p=at(r0+b,a,h);n=k==3?normalize(up-o):up;}else if(k==5||k==6){p=at(r1-b,a,h);n=k==5?up:normalize(up+o);}
  else if(k==7||k==8){p=at(r1,a,h-b);n=k==7?normalize(up+o):o;}else{p=at(r1,a,0.);n=o;}}`;
const LIGHT = `uniform highp sampler2DShadow map;uniform mat4 sunView;uniform vec3 eye,sun,tone;uniform float texel;
float lit(vec3 p,float bias){vec4 q=sunView*vec4(p,1.);vec3 s=q.xyz/q.w*.5+.5;if(texel==0.||s.x<0.||s.x>1.||s.y<0.||s.y>1.)return 1.;float t=0.;for(int x=-2;x<=2;x++)for(int y=-2;y<=2;y++)t+=texture(map,vec3(s.xy+vec2(x,y)*texel*1.35,s.z-bias));return t/25.;}
vec3 film(vec3 c){c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(1./2.2));}`;

export const SOLID_VERTEX = `${PLACE}
uniform mat4 view;out vec3 P,N,C;out float E,Hot,Y;
void main(){vec3 p,n;float e;place(p,n,e);int i=int(v.x);gl_Position=view*vec4(p,1.);P=p;N=n;C=shade[i+1];E=e;Hot=ring[i+1].z;Y=p.y/max(ring[i+1].y,.001);}`;
export const SOLID_FRAGMENT = `in vec3 P,N,C;in float E,Hot,Y;out vec4 o;${LIGHT}
vec3 room(vec3 r){float key=smoothstep(.80,.97,dot(r,normalize(vec3(-.55,.62,.55)))),side=smoothstep(.86,.985,dot(r,normalize(vec3(.75,.42,-.5)))),strip=exp(-pow((r.y-.24)*7.,2.));
  return vec3(.012,.016,.04)+tone*.22*exp(-abs(r.y)*3.)+vec3(1.,.96,.9)*key*2.6+(tone*.6+.35)*side*1.7+vec3(.6,.7,1.)*strip*.34;}
void main(){vec3 n=normalize(N),v=normalize(eye-P),l=normalize(sun),t=normalize(vec3(-P.z,0.,P.x)+1e-5);float r=length(P.xz),top=step(.92,n.y);
  if(top>.5){float g=sin(r*760.)*.5+sin(r*1730.)*.5;n=normalize(n+normalize(vec3(P.x,0.,P.z)+1e-5)*g*.035);}
  float d=max(dot(n,l),0.),s=lit(P,.0012+.003*(1.-d)),ao=top>.5?1.:mix(.16,1.,smoothstep(0.,1.,Y));vec3 back=normalize(vec3(.55,.35,-.8));
  float h1=dot(t,normalize(l+v)),h2=dot(t,normalize(back+v)),a1=pow(sqrt(max(1.-h1*h1,0.)),90.)*s,a2=pow(sqrt(max(1.-h2*h2,0.)),70.);
  vec3 c=C*.62*(mix(vec3(.05,.06,.14),vec3(.2,.24,.44),n.y*.5+.5)*ao+vec3(1.,.95,.88)*d*s*1.15),f=room(reflect(-v,n));
  c+=(C*1.15+.04)*f*ao*mix(.35,1.,s)*.9+f*pow(1.-max(dot(n,v),0.),5.)*.5+top*(C*1.3+.12)*(a1*1.25+a2*.55)+tone*pow(max(dot(n,back),0.),2.)*.55*ao*(1.-top);
  c+=(C*1.7+.16)*E*(.55+.75*s)+(C*1.1+.14)*Hot*(.8+E*2.6);o=vec4(film(c),1.);}`;
export const DEPTH_VERTEX = `${PLACE}
uniform mat4 sunView;void main(){vec3 p,n;float e;place(p,n,e);gl_Position=sunView*vec4(p,1.);}`;
export const DEPTH_FRAGMENT = 'void main(){}';
export const FLOOR_VERTEX = 'in vec2 q;uniform mat4 view;out vec3 P;void main(){P=vec3(q.x*14.,0.,q.y*14.);gl_Position=view*vec4(P,1.);}';
export const FLOOR_FRAGMENT = `in vec3 P;out vec4 o;uniform float time;${OUTLINE}${LIGHT}
void main(){float r=length(P.xz),w=r/swell(atan(P.z,P.x));vec3 bg=vec3(.0028,.0042,.0145),c=bg+tone*.15*exp(-max(w-.75,0.)*2.1)+tone*.035*exp(-w*.4)+(tone*.8+.1)*pow(max(1.-abs(w-1.03)*6.,0.),2.)*.1;
  float g=w*5.2,p=fwidth(g),line=1.-smoothstep(.45,1.5,.5/p-abs(fract(g)-.5)/p),pulse=exp(-pow((w-1.-mod(time*.55,5.))*3.2,2.));
  c+=tone*line*smoothstep(1.02,1.12,w)*(.075+1.5*pulse)*exp(-(w-1.)*.55);c*=mix(.2,1.,lit(P,.0008));o=vec4(film(mix(bg*.9,c,exp(-r*.13))),1.);}`;
