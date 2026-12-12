/**
 * 홀로그램을 웹캠 화면 위에 띄운다 (Three.js).
 * 보기 방식(채움·뼈대·설계도·투시), 부품 펼치기, 단면 자르기, 생겨나는 연출을 맡는다.
 * 밖에서 쓰는 것: createStage 하나.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Bounds, Mesh as HoloMesh, Part } from '../core/mesh';
import { meshBounds } from '../core/mesh';
import type { Transform } from '../core/transform';
import { createGearLayer, type GearView } from './gearLayer';
import { createDust } from './dust';

export type ViewMode = 'solid' | 'wire' | 'blueprint' | 'xray';

export interface ViewOptions {
  readonly mode: ViewMode;
  /** 부품 사이를 벌리는 정도. 0 이면 붙어 있음 */
  readonly explode: number;
  /** 0~1 높이에서 윗부분을 잘라 낸다. null 이면 안 자름 */
  readonly clip: number | null;
}

export interface Stage {
  /** 부품들을 올린다. null 이면 비운다. */
  show(parts: readonly Part[] | null, color: number): void;
  setView(options: ViewOptions): void;
  apply(transform: Transform): void;
  /** 몸에 붙는 장비들을 놓는다 (홀로그램과 따로 움직인다) */
  showGear(items: readonly GearView[]): void;
  /** 지금 올라와 있는 것 전체가 차지하는 상자 */
  measure(): Bounds;
  resize(): void;
  dispose(): void;
}

const EMPTY_BOUNDS: Bounds = { min: [0, 0, 0], max: [0, 0, 0] };
/** 홀로그램이 "생겨나는" 데 걸리는 시간(초) */
const MATERIALIZE_SECONDS = 0.9;
/** 빛 번짐 세기 / 번지는 범위 / 이보다 밝은 곳만 번진다 */
const BLOOM = { strength: 0.62, radius: 0.55, threshold: 0.5 };
/** 이 fps 밑으로 떨어지면 빛 번짐을 끈다 (느린 기기에서 화면이 끊기지 않게) */
const BLOOM_MIN_FPS = 26;
/** fps 를 이만큼 지켜본 뒤에 끌지 말지 정한다 (초) */
const BLOOM_WATCH_SECONDS = 2;

interface PartView {
  readonly mesh: THREE.Mesh;
  readonly edges: THREE.LineSegments;
  readonly baseY: number;
  readonly height: number;
  readonly index: number;
  /** 스캔한 사진. 없으면 단색으로 칠한다 */
  readonly photo: THREE.Texture | null;
}

/** GPU 없이 CPU 로 그리는 중인지. 그런 기기에서 빛 번짐은 너무 비싸다. */
function isSoftwareGpu(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    if (!info) return false;
    const name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '');
    return /swiftshader|llvmpipe|software|mesa offscreen/i.test(name);
  } catch {
    return false;
  }
}

export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(0, 0, 4);

  const pivot = new THREE.Group();
  const content = new THREE.Group();
  pivot.add(content);
  scene.add(pivot);

  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  scene.add(new THREE.HemisphereLight(0xf2fbff, 0x264458, 0.95));
  const key = new THREE.DirectionalLight(0xffffff, 1.85);
  key.position.set(2, 3, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x5fe3ff, 1.15);
  rim.position.set(-3, 1, -2);
  scene.add(rim);

  // 바닥 격자와 받침 고리 — 홀로그램이 떠 있어 보이게 하는 장치
  const floor = new THREE.GridHelper(4, 16, 0x5fe3ff, 0x1d5a78);
  (floor.material as THREE.Material).transparent = true;
  (floor.material as THREE.Material).opacity = 0.22;
  const base = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.02, 64),
    new THREE.MeshBasicMaterial({ color: 0x5fe3ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
  );
  base.rotation.x = -Math.PI / 2;
  const stand = new THREE.Group();
  stand.add(floor, base);
  stand.visible = false;
  scene.add(stand);

  const gearLayer = createGearLayer(scene, camera);
  // 그래픽 카드 없이 CPU 로 그리는 브라우저에서는 빛 번짐·입자를 아예 안 만든다 (너무 비싸다).
  const fancy = !isSoftwareGpu(renderer);
  const dust = fancy ? createDust(scene) : null;
  let gear: readonly GearView[] = [];

  // 빛 번짐(블룸): 밝은 부분을 번지게 해서 "빛나는 영상" 처럼 보이게 한다.
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    BLOOM.strength,
    BLOOM.radius,
    BLOOM.threshold,
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  let bloomOn = fancy;
  let watchedSeconds = 0;
  let watchedFrames = 0;

  const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  const revealPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);

  let views: PartView[] = [];
  let color = 0x5fe3ff;
  let bounds: Bounds = EMPTY_BOUNDS;
  let fit = 1;
  let options: ViewOptions = { mode: 'solid', explode: 0, clip: null };
  let materializeLeft = 0;
  let frame = 0;
  let lastAt = performance.now();

  function clear(): void {
    for (const view of views) {
      content.remove(view.mesh, view.edges);
      view.mesh.geometry.dispose();
      (view.mesh.material as THREE.Material).dispose();
      view.edges.geometry.dispose();
      (view.edges.material as THREE.Material).dispose();
      view.photo?.dispose();
    }
    views = [];
    stand.visible = false;
    bounds = EMPTY_BOUNDS;
  }

  function toGeometry(mesh: HoloMesh): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions.slice(), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals.slice(), 3));
    if (mesh.uvs.length === (mesh.positions.length / 3) * 2) {
      geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs.slice(), 2));
    }
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices.slice(), 1));
    return geometry;
  }

  /** 스캔한 사진을 3D 에 입힐 수 있게 바꾼다. uv 는 glTF 방식(위가 0)이라 뒤집지 않는다. */
  function toPhoto(dataUrl: string | undefined): THREE.Texture | null {
    if (!dataUrl) return null;
    const photo = new THREE.TextureLoader().load(dataUrl, () => {
      /* 다 읽히면 다음 프레임에 저절로 보인다 */
    });
    photo.flipY = false;
    photo.colorSpace = THREE.SRGBColorSpace;
    photo.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return photo;
  }

  function show(parts: readonly Part[] | null, nextColor: number): void {
    clear();
    color = nextColor;
    if (!parts || parts.length === 0) return;

    let min: [number, number, number] = [Infinity, Infinity, Infinity];
    let max: [number, number, number] = [-Infinity, -Infinity, -Infinity];

    parts.forEach((part, index) => {
      if (part.mesh.positions.length === 0) return;
      const partBounds = meshBounds(part.mesh);
      const lowY = partBounds.min[1] * part.scale + part.offsetY;
      const highY = partBounds.max[1] * part.scale + part.offsetY;
      min = [
        Math.min(min[0], partBounds.min[0] * part.scale),
        Math.min(min[1], lowY),
        Math.min(min[2], partBounds.min[2] * part.scale),
      ];
      max = [
        Math.max(max[0], partBounds.max[0] * part.scale),
        Math.max(max[1], highY),
        Math.max(max[2], partBounds.max[2] * part.scale),
      ];

      const geometry = toGeometry(part.mesh);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
      mesh.scale.setScalar(part.scale);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry, 24),
        new THREE.LineBasicMaterial({ color: 0xaef2ff, transparent: true, opacity: 0.85 }),
      );
      edges.scale.setScalar(part.scale);
      edges.visible = false;

      content.add(mesh, edges);
      views.push({
        mesh,
        edges,
        baseY: part.offsetY,
        height: highY - lowY,
        index,
        photo: toPhoto(part.meshTexture ?? part.texture),
      });
    });

    if (views.length === 0) return;
    bounds = { min, max };

    const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-3);
    fit = 1.6 / size;
    stand.visible = true;
    dust?.burst();
    materializeLeft = MATERIALIZE_SECONDS;
    frameModel();
    paint();
  }

  /** 펼친 만큼 늘어난 높이까지 화면에 들어오도록 크기와 위치를 다시 잡는다. */
  function frameModel(): void {
    const totalHeight = Math.max(1e-3, bounds.max[1] - bounds.min[1]);
    const spread = options.explode * totalHeight * 0.35 * Math.max(0, views.length - 1);
    const shrink = (totalHeight + spread) / totalHeight;
    const scale = fit / shrink;

    content.scale.setScalar(scale);
    content.position.set(
      -((bounds.min[0] + bounds.max[0]) / 2) * scale,
      -((bounds.min[1] + bounds.max[1]) / 2 + spread / 2) * scale,
      -((bounds.min[2] + bounds.max[2]) / 2) * scale,
    );
    stand.position.y = -((totalHeight + spread) / 2) * scale - 0.08;
  }

  /** 지금 보기 방식에 맞는 재료를 각 부품에 입힌다. */
  function paint(): void {
    const planes: THREE.Plane[] = [];
    if (options.clip !== null) planes.push(clipPlane);
    if (materializeLeft > 0) planes.push(revealPlane);

    for (const view of views) {
      const old = view.mesh.material as THREE.Material;
      old.dispose();
      view.mesh.material = makeMaterial(options.mode, color, planes, view.photo);
      view.edges.visible = options.mode === 'blueprint' || options.mode === 'xray';
      (view.edges.material as THREE.LineBasicMaterial).clippingPlanes = planes;
      (view.edges.material as THREE.LineBasicMaterial).opacity = options.mode === 'xray' ? 0.45 : 0.9;
    }
  }

  function makeMaterial(
    mode: ViewMode,
    base: number,
    planes: THREE.Plane[],
    photo: THREE.Texture | null,
  ): THREE.Material {
    const shared = { clippingPlanes: planes, clipShadows: true, side: THREE.DoubleSide as THREE.Side };
    switch (mode) {
      case 'wire':
        return new THREE.MeshBasicMaterial({ ...shared, color: base, wireframe: true, transparent: true, opacity: 0.75 });
      case 'blueprint':
        return new THREE.MeshBasicMaterial({ ...shared, color: 0x071d2e, transparent: true, opacity: 0.88 });
      case 'xray':
        return new THREE.MeshBasicMaterial({
          ...shared,
          color: base,
          transparent: true,
          opacity: 0.2,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
      case 'solid':
      default:
        // 사진이 있으면 경계 채움 불투명 텍스처를 그대로 써서 구멍·색 변질이 없게 한다.
        return new THREE.MeshStandardMaterial({
          ...shared,
          color: photo ? 0xffffff : base,
          map: photo,
          metalness: photo ? 0.04 : 0.35,
          roughness: photo ? 0.65 : 0.35,
          emissive: new THREE.Color(photo ? 0x000000 : base).multiplyScalar(photo ? 0 : 0.12),
          transparent: !photo,
          opacity: photo ? 1 : 0.92,
        });
    }
  }

  function setView(next: ViewOptions): void {
    const repaint =
      next.mode !== options.mode || (next.clip === null) !== (options.clip === null);
    options = next;
    if (repaint) paint();
    layout();
  }

  /** 부품을 펼치고 자르는 높이를 반영한다. */
  function layout(): void {
    const totalHeight = Math.max(1e-3, bounds.max[1] - bounds.min[1]);
    for (const view of views) {
      const push = options.explode * totalHeight * 0.35 * view.index;
      view.mesh.position.y = view.baseY + push;
      view.edges.position.y = view.mesh.position.y;
    }
    frameModel();
    if (options.clip !== null) {
      const cut = bounds.min[1] + totalHeight * options.clip;
      clipPlane.constant = (cut - (bounds.min[1] + bounds.max[1]) / 2) * content.scale.x;
    }
  }

  function apply(transform: Transform): void {
    pivot.rotation.y = transform.yaw;
    pivot.rotation.x = transform.pitch;
    pivot.scale.setScalar(transform.scale);
    stand.scale.setScalar(transform.scale);
  }

  function resize(): void {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    // 빛 번짐은 흐릿한 효과라 절반 크기로 만들어도 똑같아 보이고 훨씬 싸다
    bloomPass.setSize(Math.max(1, w / 2), Math.max(1, h / 2));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function loop(): void {
    frame = requestAnimationFrame(loop);
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastAt) / 1000);
    lastAt = now;

    gearLayer.update(gear, now / 1000);
    dust?.update(dt, views.length > 0 ? 1 : 0.3);

    if (materializeLeft > 0 && views.length > 0) {
      materializeLeft = Math.max(0, materializeLeft - dt);
      const done = 1 - materializeLeft / MATERIALIZE_SECONDS;
      const half = ((bounds.max[1] - bounds.min[1]) / 2) * content.scale.x;
      revealPlane.constant = -half + done * half * 2.2;
      if (materializeLeft === 0) paint();
    }

    if (bloomOn) {
      composer.render(dt);
      // 느린 기기에서는 빛 번짐이 너무 비싸다. 2초 평균 fps 가 낮으면 끈다.
      watchedSeconds += dt;
      watchedFrames++;
      if (watchedSeconds >= BLOOM_WATCH_SECONDS) {
        if (watchedFrames / watchedSeconds < BLOOM_MIN_FPS) {
          bloomOn = false;
          console.info('빛 번짐을 껐어요 (화면이 느려서).');
        }
        watchedSeconds = 0;
        watchedFrames = 0;
      }
    } else {
      renderer.render(scene, camera);
    }
  }

  resize();
  loop();

  return {
    show,
    setView,
    apply,
    showGear(items) {
      gear = items;
    },
    measure: () => bounds,
    resize,
    dispose() {
      cancelAnimationFrame(frame);
      clear();
      gearLayer.dispose();
      dust?.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
