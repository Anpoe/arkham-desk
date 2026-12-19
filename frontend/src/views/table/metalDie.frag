precision highp float;
uniform vec4 planes[20];
uniform vec3 axisX[20],axisY[20],centers[20];
uniform int count,offset;
uniform float fontScale,extent,band,rounding;
uniform mat3 vein;
uniform sampler2D digits,ore,wear;
varying vec2 screen;

// Smooth intersection of the supporting planes. Carry the gradient through
// the same operation so both corners and edges reflect the studio lights.
float surface(vec3 p,out vec3 normal,out int face){
 float d=-10.,best=-10.;
 normal=vec3(0.);
 face=0;
 for(int i=0;i<20;i++){
  if(i>=count)break;
  float f=dot(planes[i].xyz,p)-planes[i].w;
  if(f>best){best=f;face=i;}
  float h=clamp(.5+.5*(f-d)/rounding,0.,1.);
  d=mix(d,f,h)+rounding*h*(1.-h);
  normal=mix(normal,planes[i].xyz,h);
 }
 return d;
}
float strip(float d,float width,float blur){
 return 1.-smoothstep(width,width+blur,abs(d));
}
vec3 studio(vec3 r){
 float y=r.y+.24*r.x;
 vec3 color=mix(vec3(.034,.032,.031),vec3(.40,.42,.46),(1.-smoothstep(-.8,.12,y)));
 color+=vec3(.47,.44,.38)*strip(y-.64,.12,.32);
 color+=vec3(.94,.90,.81)*strip(y+.62,.055,.16)*smoothstep(-.8,.2,r.z);
 color+=vec3(.58,.72,.94)*strip(r.x-.83,.025,.10)*smoothstep(-.5,.3,r.z);
 color+=vec3(.94,.89,.77)*strip(r.x+.88,.025,.09);
 color+=vec3(.54,.52,.49)*smoothstep(.45,.99,r.z)*(.68-.45*y);
 // Soft highlight roll-off keeps the face legible under the broad overhead light.
 return color/(vec3(.94)+.56*color);
}
void main(){
 vec3 eye=vec3(0.,0.,6.);
 vec3 ray=normalize(vec3(screen*extent,-6.));
 float nearHit=0.,farHit=9.;
 for(int i=0;i<20;i++){
  if(i>=count)break;
  float a=dot(planes[i].xyz,ray);
  float b=planes[i].w-dot(planes[i].xyz,eye);
  if(a<0.)nearHit=max(nearHit,b/a);
  else farHit=min(farHit,b/max(a,.000001));
 }
 if(nearHit>farHit)discard;
 vec3 p=eye+nearHit*ray,N;
 int face=0;
 for(int j=0;j<6;j++){
  float d=surface(p,N,face);
  if(d<.0002)break;
  float approach=-dot(N,ray);
  if(approach<=0.)discard;
  p+=ray*d/approach;
 }
 if(surface(p,N,face)>.001)discard;
 N=normalize(N);
 vec3 rel=p-centers[face];
 vec2 local=vec2(dot(rel,axisX[face]),dot(rel,axisY[face]))/fontScale;
 int index=(face+offset+count)%count;
 vec2 atlas=(vec2(index%5,index/5)+.5+clamp(local,-.49,.49))/5.;
 float ink=texture2D(digits,atlas).a;
 vec2 dx=vec2(.0022,0.);
 vec2 grad=vec2(texture2D(digits,atlas+dx).a-texture2D(digits,atlas-dx).a,
 texture2D(digits,atlas+dx.yx).a-texture2D(digits,atlas-dx.yx).a);
 float rim=smoothstep(.0003,.055,1.-dot(N,planes[face].xyz));
 vec2 st=local*fontScale*.4+.5+.12*vec2(sin(float(face)),cos(float(face)));
 vec3 age=texture2D(wear,st).rgb;
 float oxide=smoothstep(.38,.7,age.r);
 float scratches=age.g-.502;
 N=normalize(N+.95*(grad.x*axisX[face]+grad.y*axisY[face]));
 vec3 refl=reflect(ray,N);
 vec3 metal=studio(refl);
 float facing=max(0.,dot(-ray,N));
 metal*=.68+.32*facing;
 metal+=vec3(.37,.36,.32)*strip(refl.x+.6*refl.y-.58,.013,.053)*smoothstep(.2,1.,refl.z);
 metal+=.18*pow(1.-facing,3.);
 // Tarnish collects in recesses. Exposed bevels polish with handling.
 metal*=vec3(1.,.95,.86)*(1.03-.15*oxide);
 metal=mix(metal,vec3(.135,.091,.047),.245*oxide*(1.-rim));
 metal+=vec3(.95,.76,.52)*(.58*scratches+.14*(age.b-.5));
 metal+=rim*vec3(.23,.18,.11)*(.54+age.b);
 metal*=1.-.24*length(grad);
 vec3 v=vein*p;
 vec2 uv=vec2(.5+v.x/2.65,.5+(v.y-.34*v.x)/band);
 vec4 gem=texture2D(ore,uv);
 float glint=pow(max(0.,dot(refl,normalize(vec3(-.3,-.4,1.)))),14.);
 float grain=fract(sin(dot(floor(uv*vec2(355.,220.)),vec2(12.9898,78.233)))*43758.545);
 float sparkle=pow(max(0.,cos(grain*36.+refl.x*5.+refl.y*3.)),40.);
 vec3 stone=gem.rgb*(.45+.34*N.z)+metal*.11+glint*.15+sparkle*.3;
 vec3 color=mix(metal,stone,gem.a*(1.-.56*length(grad)));
 float cavity=smoothstep(.25,.72,ink);
 color=mix(color,vec3(.021,.016,.012)+metal*.055,cavity);
 color+=vec3(.96,.8,.54)*max(0.,dot(grad,vec2(-.55,-.82)))*.63;
 gl_FragColor=vec4(color,1.);
}