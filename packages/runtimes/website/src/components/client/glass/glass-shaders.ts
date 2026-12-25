/** A cover laid on the scene: positions and sheet coordinates both run downwards from the top left. */
export const coverVertex = `#version 300 es
layout(location=0) in vec2 corner;
uniform vec4 place; // x, y, width, height in the scene, 0..1
uniform vec4 region; // the same on the sheet of covers
out vec2 uv;
void main(){
  uv=region.xy+corner*region.zw;
  gl_Position=vec4((place.xy+corner*place.zw)*2.-1.,0.,1.);
}`;

export const coverFragment = `#version 300 es
precision mediump float;
uniform sampler2D sheet;
in vec2 uv;
out vec4 ink;
void main(){ink=vec4(texture(sheet,uv).rgb,1.);}`;

export const lensVertex = `#version 300 es
layout(location=0) in vec2 corner;
uniform vec2 canvas;
out vec2 at;
void main(){
  at=corner*canvas;
  gl_Position=vec4(corner.x*2.-1.,1.-corner.y*2.,0.,1.);
}`;

/*
 * A pane with a rounded shoulder. The flat middle is left clear for the browser's own blur of
 * the real page; only the shoulder, where glass bends light, is drawn here.
 */
export const lensFragment = `#version 300 es
precision highp float;
uniform sampler2D scene;
uniform vec2 canvas;
uniform vec4 pane; // x, y, width, height on the canvas, in CSS pixels
uniform vec4 drop; // what has poured out of the pane: left, right, depth, shoulder
uniform vec2 dropCorners; // its left and right lower corners
uniform float radius;
uniform vec2 sceneSize;
uniform float sceneInset;
uniform float stage; // the canvas's own top edge in the window
uniform float veil; // how far down the letterhead's paper reaches
uniform float light;
uniform float tint;
uniform float ground; // how much of the bare page the shoulder may cover
uniform vec3 press; // x, y on the canvas, and how firmly
in vec2 at;
out vec4 ink;

const vec3 PAPER=vec3(.961,.945,.910);
const vec3 HONEY=vec3(.965,.80,.44);

float box(vec2 p,vec2 halfSize,float r){
  vec2 q=abs(p)-halfSize+r;
  return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
}

// The same outline as the menu's clip-path: a bar, and a drop joined to it by a round shoulder.
float edge(vec2 p){
  vec2 halfSize=pane.zw*.5;
  float bar=box(p-pane.xy-halfSize,halfSize,min(radius,min(halfSize.x,halfSize.y)));
  if(drop.z<=0.)return bar;
  float top=pane.y+halfSize.y;
  // Twice as tall as the drop and cut off at the bar, so its corners can be as round as it is deep.
  vec2 size=vec2((drop.y-drop.x)*.5,halfSize.y+drop.z);
  vec2 q=p-vec2(drop.x+size.x,top);
  float fall=max(box(q,size,q.x<0.?dropCorners.x:dropCorners.y),-q.y);
  // Only on the left: down the right side the two edges are one line, with nothing to round.
  float s=p.x<drop.x+dropCorners.x?drop.w:0.;
  return max(s,min(bar,fall))-length(max(vec2(s-bar,s-fall),0.));
}

vec4 under(vec2 p){
  vec2 uv=(p+sceneInset)/sceneSize;
  // As soft as the body's own blur beside it, or a cover's corners would show as blocks along
  // the edge: a ring of taps from a small copy of the scene, wide enough to hide its texels.
  vec4 c=.16*textureLod(scene,uv,2.);
  for(int i=0;i<12;i++){
    float a=float(i)*2.39996;
    c+=.07*textureLod(scene,uv+vec2(cos(a),sin(a))*(2.+.75*float(i))/sceneSize,2.);
  }
  float y=(p.y+stage)/max(veil,1.);
  float pale=y<.4?mix(1.,.7,y/.4):mix(.7,0.,clamp((y-.4)/.6,0.,1.));
  return c*(1.-pale*step(.5,veil));
}

void main(){
  float d=edge(at);
  float inside=clamp(.5-d,0.,1.);
  // Nothing is drawn past the shoulder, so the flat middle is not worth working out.
  if(inside<=0.||(d<-24.&&press.z<=0.)){ink=vec4(0.);return;}
  vec2 e=vec2(.5,0.);
  vec2 slope=vec2(edge(at+e.xy)-edge(at-e.xy),edge(at+e.yx)-edge(at-e.yx));
  vec2 n=slope/max(length(slope),1e-4);

  // A squircle shoulder: steep at the very edge, flat before it meets the middle.
  float bezel=min(16.,radius);
  float t=clamp(-d/bezel,0.,1.);
  float k=1.-t;
  float rise=min(k*k*k/pow(max(1.-k*k*k*k,.02),.75),3.2);
  vec3 bent=refract(vec3(0.,0.,-1.),normalize(vec3(n*rise,1.)),1./1.5);
  vec2 shift=bent.xy/-bent.z*(6.+18.*pow(max(1.-k*k*k*k,0.),.25));

  // A finger warms the glass and swells it a little.
  vec2 away=at-press.xy;
  float warm=press.z*exp(-dot(away,away)/2600.);
  shift-=away*.16*warm;

  vec4 c=under(at+shift);
  vec3 seen=min(c.rgb,vec3(1.))+PAPER*(1.-c.a);
  // The body's own recipe (liquid-glass.css), so the edge is the same glass and only bends more.
  float luma=dot(seen,vec3(.2126,.7152,.0722));
  seen=clamp(mix(vec3(luma),seen,2.2),0.,1.);
  seen=clamp(((seen-.5)*.38+.5)*1.43,0.,1.);
  seen=mix(seen,vec3(.973,.957,.915),tint);

  float shoulder=1.-smoothstep(0.,1.,t);
  float cover=shoulder*mix(ground,1.,clamp(c.a*1.4,0.,1.));

  // One lamp, up and to the left; the far edge answers it. Scrolling walks it along the rim.
  vec2 lamp=vec2(cos(light),sin(light));
  float facing=dot(n,lamp);
  float glint=pow(max(facing,0.),5.)+.55*pow(max(-facing,0.),6.);
  float hair=exp(-max(-d-.4,0.)*.75);
  float sheen=exp(-pow((-d-5.5)/3.2,2.))*.12;
  float shine=clamp(glint*(hair*.95+sheen),0.,1.);
  // And the shadow the shoulder keeps on the side turned from it.
  float shade=.05*shoulder*exp(-max(-d,0.)*.3)*(1.-abs(facing));

  vec4 o=vec4(seen*cover,cover);
  o=vec4(o.rgb*(1.-shade),o.a+shade*(1.-o.a));
  float glow=.2*warm;
  o=vec4(mix(o.rgb,HONEY,glow),mix(o.a,1.,glow));
  o=vec4(mix(o.rgb,vec3(1.),shine),mix(o.a,1.,shine));
  ink=o*inside;
}`;
