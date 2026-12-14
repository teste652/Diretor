// O espaço 3D (tela Motion 3D) desenhado pelo three.js numa placa de vídeo própria,
// fora da tela. É o mesmo desenho na prévia parada, na exportação, no cache de
// render (pelo renderFrame) e na prévia tocando (o compositor WebGL usa a imagem
// pronta como textura): a cena vem do src/core/scene3d.ts e volta daqui como uma
// imagem transparente do tamanho do quadro, que entra na ordem das camadas.
//
// - vídeo e imagem: um plano com o quadro (já com a cor do clipe) como textura;
// - título plano: o mesmo desenho do canvas comum (drawText) como textura;
// - texto 3D e forma 3D: o contorno com volume (ExtrudeGeometry), com material
//   fosco, brilho ou metal e uma luz de estúdio (RoomEnvironment);
// - forma plana: a forma na cor exata, sem luz.
//
// Com a câmera padrão e sem giro nem Z, cada camada cai nos mesmos pixels da tela
// Editar: ligar o 3D não muda a imagem.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ImageClip, Layer3DClip, Material3D, ShapeClip, TitleClip, VideoClip } from '../core/model';
import { drawText, imageFit, layoutText, type VideoFrame, videoFit } from '../core/render';
import { type Camera3D, project, type Scene3D, apply } from '../core/scene3d';
import { textShapes } from './fonts3d';
import { fontsVersion } from './fonts';

/** Escala da imagem de um texto: arredondada para cima em degraus de 2^(1/4) (a mesma regra do compositor). */
function spriteScale(s: number): number {
  if (!(s > 0)) return 0;
  return 2 ** (Math.ceil(Math.log2(s) * 4 - 1e-9) / 4);
}

/** Vista de edição (tela Motion 3D): outra câmera e as guias (chão, o quadro e a câmera da cena). */
export interface View3D {
  camera: Camera3D;
  /** Câmera ortográfica (Frente, Topo, Lado): quantos pixels do projeto cabem na altura da vista. */
  orthoHeight?: number;
  grid?: boolean;
  /** O retângulo do quadro no plano z = 0. */
  frame?: boolean;
  /** A câmera da cena, desenhada como um ícone (nas vistas de fora). */
  sceneCamera?: Camera3D;
  /** Fundo opaco (as vistas de fora não têm o resto do projeto atrás). */
  background?: number;
}

interface Entry {
  group: THREE.Group;
  mesh: THREE.Mesh | null;
  /** O que a geometria representa: mudou, refaz. */
  key: string;
  tex: THREE.Texture | null;
  /** Tamanho da imagem com que a textura foi criada. */
  texW?: number;
  texH?: number;
  sprite: OffscreenCanvas | null;
  used: number;
}

const MAX_ENTRIES = 48;

const MATERIAL: Record<Material3D, { roughness: number; metalness: number; clearcoat?: number }> = {
  fosco: { roughness: 0.85, metalness: 0 },
  brilho: { roughness: 0.28, metalness: 0, clearcoat: 1 },
  metal: { roughness: 0.3, metalness: 1 },
};

class Scene3DPass {
  private canvas: OffscreenCanvas | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private failed = false;
  private scene = new THREE.Scene();
  private persp = new THREE.PerspectiveCamera();
  private ortho = new THREE.OrthographicCamera();
  private entries = new Map<string, Entry>();
  private plane = new THREE.PlaneGeometry(1, 1);
  private measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  private guides = new THREE.Group();
  private guideKey = '';
  private stamp = 0;
  /** Quem desenhou a última cena (para os testes). */
  last: 'gl' | null = null;

  private ensure(): boolean {
    if (this.failed) return false;
    const gl = this.renderer?.getContext();
    if (this.renderer && gl && !gl.isContextLost()) return true;
    this.disposeRenderer();
    try {
      const cv = new OffscreenCanvas(16, 16);
      const r = new THREE.WebGLRenderer({ canvas: cv, alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'default' });
      r.setPixelRatio(1);
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.toneMapping = THREE.NoToneMapping;
      r.setClearColor(0x000000, 0);
      // Empate de distância (camadas no mesmo plano): vale a ordem das camadas, como no canvas comum.
      const order = (o: { object: THREE.Object3D }) => (o.object.userData.order as number) ?? 0;
      r.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || (Math.abs(a.z - b.z) > 1e-3 ? a.z - b.z : 0) || order(a) - order(b) || a.id - b.id);
      r.setTransparentSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || (Math.abs(a.z - b.z) > 1e-3 ? b.z - a.z : 0) || order(a) - order(b) || a.id - b.id);
      // Luz de estúdio para o volume (o metal reflete o ambiente) e uma luz de cima à esquerda para desenhar as bordas.
      const pmrem = new THREE.PMREMGenerator(r);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.9;
      pmrem.dispose();
      const key = new THREE.DirectionalLight(0xffffff, 1.8);
      key.position.set(-0.55, 0.9, 1);
      this.scene.add(key, key.target);
      this.scene.add(this.guides);
      this.canvas = cv;
      this.renderer = r;
      return true;
    } catch (e) {
      console.warn('3D sem placa de vídeo:', e);
      this.failed = true;
      return false;
    }
  }

  private disposeRenderer(): void {
    for (const e of this.entries.values()) this.drop(e);
    this.entries.clear();
    try {
      this.renderer?.dispose();
    } catch {
      /* contexto perdido */
    }
    this.renderer = null;
    this.canvas = null;
    this.guideKey = '';
  }

  /** O 3D funciona neste computador? */
  available(): boolean {
    return this.ensure();
  }

  private drop(e: Entry): void {
    this.scene.remove(e.group);
    if (e.mesh) {
      if (e.mesh.geometry !== this.plane) e.mesh.geometry.dispose();
      for (const m of [e.mesh.material].flat()) m.dispose();
    }
    e.tex?.dispose();
  }

  private entry(id: string): Entry {
    let e = this.entries.get(id);
    if (!e) {
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      this.scene.add(group);
      e = { group, mesh: null, key: '', tex: null, sprite: null, used: 0 };
      this.entries.set(id, e);
    }
    e.used = ++this.stamp;
    return e;
  }

  private setMesh(e: Entry, mesh: THREE.Mesh, key: string): void {
    if (e.mesh) {
      e.group.remove(e.mesh);
      if (e.mesh.geometry !== this.plane) e.mesh.geometry.dispose();
      for (const m of [e.mesh.material].flat()) m.dispose();
    }
    e.mesh = mesh;
    e.key = key;
    e.group.add(mesh);
  }

  /** Plano com textura (vídeo, imagem, título plano) de `w`×`h` px. */
  private texturedPlane(e: Entry, key: string, image: TexImageSource | OffscreenCanvas, w: number, h: number): THREE.Mesh {
    const size = sourceSize(image);
    // A textura do three.js guarda o tamanho da primeira imagem: outro tamanho (proxy, cor, texto novo) pede outra textura.
    if (e.tex && (e.texW !== size.w || e.texH !== size.h)) {
      e.tex.dispose();
      e.tex = null;
      e.key = '';
    }
    if (!e.mesh || e.key !== key || !e.tex) {
      const tex = e.tex ?? new THREE.Texture();
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      e.tex = tex;
      e.texW = size.w;
      e.texH = size.h;
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: true });
      this.setMesh(e, new THREE.Mesh(this.plane, mat), key);
    }
    const tex = e.tex!;
    tex.image = image as never;
    tex.needsUpdate = true;
    // Sobe já para a placa: a próxima camada pode reaproveitar o mesmo canvas (a cor devolve um canvas só).
    this.renderer!.initTexture(tex);
    e.mesh!.scale.set(w, h, 1);
    return e.mesh!;
  }

  private titleSprite(e: Entry, c: TitleClip, scene: Scene3D, q: number, k: number): THREE.Mesh | null {
    const L = layoutText(this.measure, sceneProject(scene), c, scene.time);
    const s = c.style;
    const margin = s.fontSize * 0.45 + s.fontSize * 0.6 + (s.stroke ? (s.strokeWidth ?? 0) : 0) + (L.fx?.pad ?? 0) * s.fontSize;
    const bw = L.width + margin * 2;
    const bh = L.height + margin * 2;
    const w = Math.max(1, Math.ceil(bw * q));
    const h = Math.max(1, Math.ceil(bh * q));
    if (w > 8192 || h > 8192) return null;
    const key = JSON.stringify(['t', L.lines, s, q, k, scene.width, fontsVersion(), L.fx?.key ?? null]);
    if (e.key === key && e.mesh) {
      e.mesh.scale.set(w / q, h / q, 1);
      return e.mesh;
    }
    const cv = e.sprite && e.sprite.width === w && e.sprite.height === h ? e.sprite : new OffscreenCanvas(w, h);
    e.sprite = cv;
    const g = cv.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    g.setTransform(q, 0, 0, q, 0, 0);
    // No 3D o giro vem da matriz da camada: a imagem do texto sai sem giro.
    // No 3D não há o que está atrás do texto: o vazado sai como texto comum (sem o quadro).
    drawText(g, c, { ...L, cx: bw / 2, cy: bh / 2, scale: 1, opacity: 1, turn: 0, frame: undefined }, k);
    // A imagem é um canvas guardado: troca a chave antes de subir (o plano é refeito com a textura nova).
    e.key = '';
    return this.texturedPlane(e, key, cv, w / q, h / q);
  }

  private solidMaterials(color: string, material: Material3D): THREE.Material[] {
    const m = MATERIAL[material];
    const make = (c: THREE.Color) =>
      m.clearcoat
        ? new THREE.MeshPhysicalMaterial({ color: c, roughness: m.roughness, metalness: m.metalness, clearcoat: m.clearcoat, clearcoatRoughness: 0.12 })
        : new THREE.MeshStandardMaterial({ color: c, roughness: m.roughness, metalness: m.metalness });
    const face = new THREE.Color(color);
    // As laterais um pouco mais escuras: o volume aparece mesmo com a luz de frente.
    const side = face.clone().multiplyScalar(material === 'metal' ? 0.8 : 0.62);
    return [make(face), make(side)];
  }

  private extrude(e: Entry, key: string, shapes: THREE.Shape[], depth: number, bevel: number, color: string, material: Material3D, maxBevel: number): THREE.Mesh {
    if (e.mesh && e.key === key) return e.mesh;
    const b = Math.max(0, Math.min(bevel, maxBevel));
    const geo = new THREE.ExtrudeGeometry(shapes, {
      depth: Math.max(0.01, depth - b * 2),
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b * 0.7,
      bevelOffset: -b * 0.7,
      bevelSegments: 3,
      curveSegments: 10,
    });
    // A frente fica no plano da camada (onde o texto plano estaria) e o volume vai para trás.
    geo.translate(0, 0, -(Math.max(0.01, depth - b * 2) + b));
    const mesh = new THREE.Mesh(geo, this.solidMaterials(color, material));
    this.setMesh(e, mesh, key);
    return mesh;
  }

  private shapeOutline(c: ShapeClip): THREE.Shape {
    const { width: w, height: h, radius, type } = c.shape;
    const s = new THREE.Shape();
    if (type === 'ellipse') {
      s.absellipse(0, 0, w / 2, h / 2, 0, Math.PI * 2, false, 0);
      return s;
    }
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    const x = -w / 2;
    const y = -h / 2;
    s.moveTo(x + r, y);
    s.lineTo(x + w - r, y);
    if (r) s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
    s.lineTo(x + w, y + h - r);
    if (r) s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
    s.lineTo(x + r, y + h);
    if (r) s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(x, y + r);
    if (r) s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
    return s;
  }

  /** A malha de uma camada neste instante (null: ainda sem quadro, sem imagem ou sem fonte). */
  private meshFor(c: Layer3DClip, scene: Scene3D, source: (c: VideoClip | ImageClip) => VideoFrame | null, k: number, world: number[]): THREE.Mesh | null {
    const e = this.entry(c.id);
    if (c.kind === 'video' || c.kind === 'image') {
      const f = source(c);
      if (!f || !f.width || !f.height) return null;
      const fit = c.kind === 'video' ? videoFit(sceneProject(scene), f) : imageFit(sceneProject(scene), f);
      return this.texturedPlane(e, `${c.kind}`, f.image as TexImageSource, fit.w, fit.h);
    }
    if (c.kind === 'shape') {
      const solid = c.solid && c.solid.depth > 0 ? c.solid : null;
      const key = JSON.stringify(['s', c.shape, solid]);
      if (solid) return this.extrude(e, key, [this.shapeOutline(c)], solid.depth, solid.bevel, c.shape.color, solid.material, Math.min(c.shape.width, c.shape.height) / 4);
      if (e.mesh && e.key === key) return e.mesh;
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(c.shape.color), side: THREE.DoubleSide, transparent: true });
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(this.shapeOutline(c), 32), mat);
      this.setMesh(e, mesh, key);
      return mesh;
    }
    // Título: com volume, as letras da fonte embutida; plano, a imagem do mesmo desenho da tela Editar.
    const solid = c.solid && c.solid.depth > 0 ? c.solid : null;
    if (solid) {
      const L = layoutText(this.measure, sceneProject(scene), c, scene.time);
      const key = JSON.stringify(['x', L.lines, c.style.fontSize, c.style.align, c.style.color, c.style.fontFamily, c.style.fontWeight, solid, fontsVersion()]);
      if (e.mesh && e.key === key) return e.mesh;
      const ts = textShapes(L.lines, c.style.fontSize, L.lineHeight, c.style.align, c.style.fontFamily, c.style.fontWeight);
      if (ts) return this.extrude(e, key, ts.shapes, solid.depth, solid.bevel, c.style.color, solid.material, c.style.fontSize * 0.05);
    }
    // Escala da imagem do texto: o tamanho em que ele aparece na tela (com a distância da câmera), sem borrar.
    const sx = Math.hypot(world[0], world[1], world[2]);
    const o = project(scene.camera, scene.width, scene.height, apply(world, [0, 0, 0]));
    const mag = o ? Math.min(4, Math.max(0.25, scene.camera.focal / o.depth)) : 1;
    return this.titleSprite(e, c, scene, spriteScale(Math.max(0.05, sx * mag * k)), k);
  }

  private setCamera(cam: Camera3D, aspect: number, orthoHeight?: number): THREE.Camera {
    const c = orthoHeight ? this.ortho : this.persp;
    if (orthoHeight) {
      this.ortho.left = (-orthoHeight * aspect) / 2;
      this.ortho.right = (orthoHeight * aspect) / 2;
      this.ortho.top = orthoHeight / 2;
      this.ortho.bottom = -orthoHeight / 2;
    } else {
      this.persp.fov = cam.fovY;
      this.persp.aspect = aspect;
    }
    const pc = c as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    pc.near = cam.near;
    pc.far = cam.far;
    pc.updateProjectionMatrix();
    c.matrixAutoUpdate = false;
    c.matrix.fromArray(cam.world);
    c.matrixWorldNeedsUpdate = true;
    return c;
  }

  private setGuides(scene: Scene3D, view: View3D | undefined): void {
    const key = view ? JSON.stringify([scene.width, scene.height, view.grid, view.frame, view.sceneCamera?.world, view.sceneCamera?.fovY]) : '';
    if (key === this.guideKey) return;
    this.guideKey = key;
    for (const ch of [...this.guides.children]) {
      this.guides.remove(ch);
      const o = ch as THREE.Mesh;
      o.geometry?.dispose();
      for (const m of [o.material].flat()) (m as THREE.Material | undefined)?.dispose();
    }
    if (!view) return;
    const { width: W, height: H } = scene;
    if (view.grid) {
      const size = Math.max(W, H) * 6;
      const grid = new THREE.GridHelper(size, 24, 0x5a6b7d, 0x2f3a46);
      grid.position.y = -H / 2;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = 0.7;
      grid.userData.order = -1;
      this.guides.add(grid);
    }
    if (view.frame) {
      const pts = [new THREE.Vector3(-W / 2, -H / 2, 0), new THREE.Vector3(W / 2, -H / 2, 0), new THREE.Vector3(W / 2, H / 2, 0), new THREE.Vector3(-W / 2, H / 2, 0)];
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0x7cc4ff, dashSize: 24, gapSize: 16 }));
      line.computeLineDistances();
      this.guides.add(line);
    }
    if (view.sceneCamera) {
      // A câmera da cena: uma pirâmide do corpo até o quadro que ela vê, a um terço do caminho.
      const cam = view.sceneCamera;
      const d = cam.focal * 0.35;
      const hh = (H / 2) * 0.35;
      const hw = (W / 2) * 0.35;
      const c0 = new THREE.Vector3(0, 0, 0);
      const corners = [new THREE.Vector3(-hw, -hh, -d), new THREE.Vector3(hw, -hh, -d), new THREE.Vector3(hw, hh, -d), new THREE.Vector3(-hw, hh, -d)];
      const segs: THREE.Vector3[] = [];
      for (let i = 0; i < 4; i++) segs.push(c0, corners[i], corners[i], corners[(i + 1) % 4]);
      // O "teto" da câmera (para saber o lado de cima).
      segs.push(new THREE.Vector3(-hw * 0.4, hh * 1.1, -d), new THREE.Vector3(0, hh * 1.45, -d), new THREE.Vector3(0, hh * 1.45, -d), new THREE.Vector3(hw * 0.4, hh * 1.1, -d));
      const icon = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segs), new THREE.LineBasicMaterial({ color: 0xf5c542 }));
      icon.matrixAutoUpdate = false;
      icon.matrix.fromArray(cam.world);
      this.guides.add(icon);
    }
  }

  /**
   * Desenha a cena em `width`×`height` pixels (o quadro do projeto vezes `k`). Devolve um canvas reaproveitado:
   * desenhe-o logo, antes de pedir outra cena. null: sem placa de vídeo (a cena sai plana).
   */
  render(scene: Scene3D, width: number, height: number, source: (c: VideoClip | ImageClip) => VideoFrame | null, k: number, view?: View3D): OffscreenCanvas | null {
    if (!this.ensure()) return null;
    const r = this.renderer!;
    try {
      r.setSize(width, height, false);
      const shown = new Set<string>();
      scene.nodes.forEach((n, i) => {
        if (n.opacity <= 0) return;
        const mesh = this.meshFor(n.clip, scene, source, k, n.world);
        if (!mesh) return;
        const e = this.entries.get(n.clip.id)!;
        shown.add(n.clip.id);
        e.group.matrix.fromArray(n.world);
        e.group.matrixWorldNeedsUpdate = true;
        e.group.visible = true;
        mesh.userData.order = i;
        for (const m of [mesh.material].flat()) {
          m.opacity = n.opacity;
          const basic = m instanceof THREE.MeshBasicMaterial;
          // Plano com textura ou forma plana: transparente (bordas do texto, opacidade); volume: só com opacidade.
          m.transparent = basic || n.opacity < 1;
          m.depthWrite = !basic || n.opacity >= 1;
          // Camadas no mesmo plano: a de cima ganha (sem piscar entre as duas).
          m.polygonOffset = true;
          m.polygonOffsetFactor = 0;
          m.polygonOffsetUnits = -i * 4;
        }
      });
      for (const [id, e] of this.entries) if (!shown.has(id)) e.group.visible = false;
      this.setGuides(scene, view);
      this.scene.background = view?.background !== undefined ? new THREE.Color(view.background) : null;
      const cam = this.setCamera(view?.camera ?? scene.camera, scene.width / scene.height, view?.orthoHeight);
      r.render(this.scene, cam);
      this.last = 'gl';
      // Limpa as camadas que não aparecem há mais tempo.
      if (this.entries.size > MAX_ENTRIES) {
        const old = [...this.entries.entries()].sort((a, b) => a[1].used - b[1].used).slice(0, this.entries.size - MAX_ENTRIES);
        for (const [id, e] of old) {
          this.drop(e);
          this.entries.delete(id);
        }
      }
      return this.canvas;
    } catch (e) {
      console.warn('Cena 3D não desenhou:', e);
      return null;
    }
  }
}

/**
 * Tamanho de uma imagem para a textura. O vídeo não diz o tamanho em `width` (o three.js lê dali): o elemento (fora da
 * tela) ganha o tamanho do quadro para a textura nascer certa.
 */
function sourceSize(img: TexImageSource | OffscreenCanvas): { w: number; h: number } {
  if (typeof HTMLVideoElement !== 'undefined' && img instanceof HTMLVideoElement) {
    if (img.width !== img.videoWidth) img.width = img.videoWidth;
    if (img.height !== img.videoHeight) img.height = img.videoHeight;
    return { w: img.videoWidth, h: img.videoHeight };
  }
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) return { w: img.naturalWidth, h: img.naturalHeight };
  const o = img as { width: number; height: number };
  return { w: o.width, h: o.height };
}

/** O projeto da cena (o layoutText precisa do tamanho do quadro e das propriedades do clipe). */
function sceneProject(scene: Scene3D) {
  return scene.project;
}

export const scene3dPass = new Scene3DPass();

/** O gancho `scene3d` do renderFrame. */
export const scene3d = (scene: Scene3D, width: number, height: number, source: (c: VideoClip | ImageClip) => VideoFrame | null, k: number) =>
  scene3dPass.render(scene, width, height, source, k);
