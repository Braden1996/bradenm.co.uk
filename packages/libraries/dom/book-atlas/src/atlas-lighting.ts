import {
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderChunk,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Material,
  type WebGLRenderer,
  type Texture,
  type IUniform,
  type Vector4,
} from "three";

const softShadow = `
  float blockers = 0.0;
  float blockerDepth = 0.0;
  vec2 texel = 1.0 / shadowMapSize;
  for (int i = 0; i < 16; i++) {
    float angle = float(i) * 2.39996323;
    vec2 offset = vec2(cos(angle), sin(angle)) * sqrt((float(i) + 0.5) / 16.0);
    float depth = texture2D(shadowMap, shadowCoord.xy + offset * texel * 10.0).r;
    if (depth < shadowCoord.z) { blockers += 1.0; blockerDepth += depth; }
  }
  if (blockers > 0.0) {
    float separation = shadowCoord.z - blockerDepth / blockers;
    float radius = clamp(separation * shadowRadius, 1.0, 14.0);
    shadow = 0.0;
    float rotation = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    for (int i = 0; i < 48; i++) {
      float angle = float(i) * 2.39996323 + rotation;
      vec2 offset = vec2(cos(angle), sin(angle)) * sqrt((float(i) + 0.5) / 48.0);
      float depth = texture2D(shadowMap, shadowCoord.xy + offset * texel * radius).r;
      shadow += step(shadowCoord.z, depth);
    }
    shadow /= 48.0;
  }
`;

export interface AtlasRegion {
  u: number;
  v: number;
  du: number;
  dv: number;
}

/** Artwork a cover is printed with, and the sharper print fading in over it. */
export interface AtlasArtwork {
  region: IUniform<Vector4>;
  next: IUniform<Texture | null>;
  nextRegion: IUniform<Vector4>;
  /** 0 shows the current print, 1 the next. */
  fade: IUniform<number>;
  /** The printed area, in world units. */
  size: IUniform<Vector2>;
  /** How far handling has rubbed the edges, in world units. Zero on the table, where it is under a pixel. */
  wear: IUniform<number>;
}

// Small covers sample a slightly larger mip than usual, which keeps their lettering crisp.
const artworkFragment = `
  vec4 artwork = texture2D(map, artRegion.xy + artUv * artRegion.zw, -0.7);
  if (artFade > 0.0)
    artwork = mix(artwork, texture2D(artNext, artNextRegion.xy + artUv * artNextRegion.zw, -0.7), artFade);
  if (artWear > 0.0) {
    // Ink rubs off the edges first, and off the corners most.
    vec2 at = artUv * artSize;
    vec2 near = min(at, artSize - at);
    float edge = min(min(near.y, artSize.x - at.x), length(near) * 0.45 + step(at.x, artSize.x * 0.5));
    float grain = artNoise(at * 26.0) * 0.6 + artNoise(at * 90.0) * 0.4;
    float rubbed = 1.0 - smoothstep(0.0, artWear, edge + (1.0 - grain) * artWear * 1.1);
    artwork.rgb = mix(artwork.rgb, vec3(0.80, 0.75, 0.67), rubbed * 0.5);
  }
  diffuseColor *= artwork;
`;
const artworkNoise = `
float artHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float artNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(artHash(i), artHash(i + vec2(1.0, 0.0)), f.x),
    mix(artHash(i + vec2(0.0, 1.0)), artHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

/** Scope these shaders to atlas materials; other site artwork is unaffected. */
export function finishAtlasMaterial(material: Material, soft: boolean, artwork?: AtlasArtwork): void {
  if (!soft && !artwork) return;
  material.onBeforeCompile = (shader) => {
    if (soft) {
      const chunk = ShaderChunk.shadowmap_pars_fragment.replace(
        /float depth = texture2D\( shadowMap, shadowCoord.xy \).r;[\s\S]*?shadow = step\( shadowCoord.z, depth \);\s*#endif/,
        softShadow,
      );
      shader.fragmentShader = shader.fragmentShader.replace("#include <shadowmap_pars_fragment>", chunk);
    }
    if (artwork) {
      shader.uniforms["artRegion"] = artwork.region;
      shader.uniforms["artNext"] = artwork.next;
      shader.uniforms["artNextRegion"] = artwork.nextRegion;
      shader.uniforms["artFade"] = artwork.fade;
      shader.uniforms["artSize"] = artwork.size;
      shader.uniforms["artWear"] = artwork.wear;
      shader.vertexShader = `varying vec2 artUv;\n${shader.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\nartUv = uv;")}`;
      shader.fragmentShader = `varying vec2 artUv;
uniform vec4 artRegion;
uniform sampler2D artNext;
uniform vec4 artNextRegion;
uniform float artFade;
uniform vec2 artSize;
uniform float artWear;
${artworkNoise}
${shader.fragmentShader.replace("#include <map_fragment>", artworkFragment)}`;
    }
  };
  material.customProgramCacheKey = () => `atlas-v4-${soft}-${!!artwork}`;
}

const blurVertex = `varying vec2 uvPass;
void main(){uvPass=uv;gl_Position=vec4(position.xy,0.0,1.0);}`;
const blurFragment = `uniform sampler2D source; uniform vec2 direction;
varying vec2 uvPass;
void main(){
  vec4 value=texture2D(source,uvPass)*0.227027;
  value+=texture2D(source,uvPass+direction*1.384615)*0.316216;
  value+=texture2D(source,uvPass-direction*1.384615)*0.316216;
  value+=texture2D(source,uvPass+direction*3.230769)*0.070270;
  value+=texture2D(source,uvPass-direction*3.230769)*0.070270;
  gl_FragColor=value;
}`;

/** Top-down geometry depth, softened in world space, grounds the bindings in the paper. */
export class AtlasContact {
  private readonly sourceUniform: IUniform<Texture | null> = { value: null };
  private readonly directionUniform = { value: new Vector2() };
  private readonly target: WebGLRenderTarget;
  private readonly intermediate: WebGLRenderTarget;
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 2);
  private readonly depth = new MeshDepthMaterial();
  private readonly blur = new ShaderMaterial({
    uniforms: { source: this.sourceUniform, direction: this.directionUniform },
    vertexShader: blurVertex,
    fragmentShader: blurFragment,
    depthTest: false,
    depthWrite: false,
  });
  private readonly blurScene = new Scene();
  private readonly quad = new Mesh(new PlaneGeometry(2, 2), this.blur);
  readonly plane: Mesh<PlaneGeometry, MeshBasicMaterial>;

  constructor(resolution: number) {
    this.target = new WebGLRenderTarget(resolution, resolution);
    this.intermediate = new WebGLRenderTarget(resolution, resolution);
    this.depth.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );",
        "float height = (1.0-fragCoordZ)*2.0; gl_FragColor = vec4(0.19, 0.15, 0.10, exp(-pow(height / 0.65, 2.0))*0.48);",
      );
    };
    this.plane = new Mesh(
      new PlaneGeometry(1, 1),
      new MeshBasicMaterial({
        map: this.target.texture,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.plane.rotation.x = -Math.PI / 2;
    this.plane.position.y = 0.003;
    this.camera.up.set(0, 0, -1);
    this.blurScene.add(this.quad);
  }

  update(renderer: WebGLRenderer, scene: Scene, x: number, z: number, width: number, length: number): void {
    this.plane.scale.set(width, length, 1);
    this.plane.position.set(x, 0.003, z);
    this.camera.left = -width / 2;
    this.camera.right = width / 2;
    this.camera.top = length / 2;
    this.camera.bottom = -length / 2;
    this.camera.position.set(x, 2, z);
    this.camera.lookAt(x, 0, z);
    this.camera.updateProjectionMatrix();
    const previous = scene.overrideMaterial;
    scene.overrideMaterial = this.depth;
    this.plane.visible = false;
    const shadowUpdate = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, this.camera);
    scene.overrideMaterial = previous;
    this.sourceUniform.value = this.target.texture;
    this.directionUniform.value.set(0.035 / width, 0);
    renderer.setRenderTarget(this.intermediate);
    renderer.render(this.blurScene, this.camera);
    this.sourceUniform.value = this.intermediate.texture;
    this.directionUniform.value.set(0, 0.035 / length);
    renderer.setRenderTarget(this.target);
    renderer.render(this.blurScene, this.camera);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = shadowUpdate;
    this.plane.visible = true;
  }

  dispose(): void {
    this.target.dispose();
    this.intermediate.dispose();
    this.depth.dispose();
    this.blur.dispose();
    this.quad.geometry.dispose();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
  }
}
