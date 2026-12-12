/**
 * 홀로그램을 웹캠 속 "내가 사는 방 공간" 에 띄운다 (Three.js).
 * - 고개 움직임에 맞춘 시차(Parallax)로 허공에 떠 있는 입체감
 * - 방 밝기·색온도 동기화 + 바닥 투영 링·빛기둥·접촉 그림자 + 공중 부유
 * - 보기 방식(채움·뼈대·설계도·투시), 부품 펼치기, 단면 자르기, 생겨나는 연출을 맡는다.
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

export interface ViewerPose {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

export interface Stage {
  /** 부품들을 올린다. null 이면 비운다. */
  show(parts: readonly Part[] | null, color: number): void;
  setView(options: ViewOptions): void;
  apply(transform: Transform): void;
  /** 보는 사람(얼굴) 위치에 맞춰 시차를 준다 */
  setViewer(viewer: ViewerPose | null): void;
  /** 내 방 밝기·색온도를 홀로그램 조명에 반영한다 */
  setRoomLight(brightness: number, kelvin: number): void;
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
const BLOOM = { strength: 0.36, radius: 0.45, threshold: 0.92 };
/** 이 fps 밑으로 떨어지면 빛 번짐을 끈다 (느린 기기에서 화면이 끊기지 않게) */
const BLOOM_MIN_FPS = 26;
/** fps 를 이만큼 지켜본 뒤에 끌지 말지 정한다 (초) */
const BLOOM_WATCH_SECONDS = 2;

const BASE_CAM = { x: 0, y: 0.72, z: 4.35 };
const FLOOR_Y = -0.98;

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

/** 방 바닥(책상)에 떨어지는 부드러운 빛·그림자 원판 텍스처 */
function makeGlowDiscTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(95, 227, 255, 0.42)');
    grad.addColorStop(0.45, 'rgba(95, 227, 255, 0.16)');
    grad.addColorStop(0.75, 'rgba(10, 30, 50, 0.18)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 색온도(2000~9000K)를 은은한 환경광 색으로 바꾼다 */
function kelvinToColor(kelvin: number): THREE.Color {
  const t = Math.min(1, Math.max(0, (kelvin - 2500) / 5500));
  const warm = new THREE.Color(0xffe1be);
  const cool = new THREE.Color(0xdcf5ff);
  return warm.lerp(cool, t);
}

export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(BASE_CAM.x, BASE_CAM.y, BASE_CAM.z);
  camera.lookAt(0, -0.05, 0);

  const pivot = new THREE.Group();
  const content = new THREE.Group();
  pivot.add(content);
  scene.add(pivot);

  const ambient = new THREE.AmbientLight(0xffffff, 0.48);
  const hemi = new THREE.HemisphereLight(0xf2fbff, 0x264458, 0.68);
  const key = new THREE.DirectionalLight(0xffffff, 1.08);
  key.position.set(2, 3, 4);
  const rim = new THREE.DirectionalLight(0x5fe3ff, 0.72);
  rim.position.set(-3, 1, -2);
  scene.add(ambient, hemi, key, rim);

  // 방 바닥·책상 위에 투사되는 공간 앵커: 격자 + 회전 이중 고리 + 접촉 글로우 + 홀로그램 빛기둥
  const floor = new THREE.GridHelper(2.6, 12, 0x5fe3ff, 0x164a63);
  (floor.material as THREE.Material).transparent = true;
  (floor.material as THREE.Material).opacity = 0.18;

  const outerRing = new THREE.Mesh(
    new THREE.RingGeometry(0.92, 0.97, 64),
    new THREE.MeshBasicMaterial({ color: 0x5fe3ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
  );
  outerRing.rotation.x = -Math.PI / 2;

  const innerRing = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.65, 32),
    new THREE.MeshBasicMaterial({
      color: 0xaef2ff,
      transparent: true,
      opacity: 0.38,
      wireframe: true,
      side: THREE.DoubleSide,
    }),
  );
  innerRing.rotation.x = -Math.PI / 2;

  const glowTex = makeGlowDiscTexture();
  const glowDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(2.3, 2.3),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  glowDisc.rotation.x = -Math.PI / 2;
  glowDisc.position.y = 0.004;

  // 바닥 링에서 떠 있는 홀로그램까지 이어지는 반투명 프로젝터 빛기둥
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0x5fe3ff,
    transparent: true,
    opacity: 0.07,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.92, 1, 32, 1, true), beamMat);
  beam.position.y = 0.5;

  const stand = new THREE.Group();
  stand.add(floor, outerRing, innerRing, glowDisc, beam);
  stand.position.y = FLOOR_Y;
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

  // 공간 배치 & 시차 목표값 (부드럽게 따라간다)
  const targetPos = new THREE.Vector3(0, 0, 0);
  const smoothPos = new THREE.Vector3(0, 0, 0);
  let targetScale = 1;
  let smoothScale = 1;
  const targetCam = new THREE.Vector3(BASE_CAM.x, BASE_CAM.y, BASE_CAM.z);
  let targetRoomColor = new THREE.Color(0xf2fbff);
  let targetRoomIntensity = 0.95;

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
      view.edges.visible = options.mode === 'blueprint' || options.mode === 'xray' || options.mode === 'solid';
      (view.edges.material as THREE.LineBasicMaterial).clippingPlanes = planes;
      (view.edges.material as THREE.LineBasicMaterial).opacity =
        options.mode === 'solid' ? 0.26 : options.mode === 'xray' ? 0.45 : 0.9;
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
    targetScale = transform.scale;
    targetPos.set(transform.x, transform.y, transform.z);
  }

  function setViewer(viewer: ViewerPose | null): void {
    if (!viewer) {
      targetCam.set(BASE_CAM.x, BASE_CAM.y, BASE_CAM.z);
      return;
    }
    const dx = viewer.x - 0.5;
    const dy = viewer.y - 0.5;
    const depth = Math.min(0.45, Math.max(-0.35, (viewer.width - 0.18) * 2.4));
    // 머리가 움직이는 반대쪽으로 카메라를 살짝 비켜 줘서 창문 너머 공간 시차를 만든다
    targetCam.set(BASE_CAM.x - dx * 1.15, BASE_CAM.y - dy * 0.72, BASE_CAM.z - depth);
  }

  function setRoomLight(brightness: number, kelvin: number): void {
    if (brightness <= 0 || kelvin <= 0) return;
    targetRoomColor = kelvinToColor(kelvin);
    targetRoomIntensity = 0.72 + Math.min(1, brightness / 100) * 0.55;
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

    // 1. 공중 부유 + 방 공간 위치 부드럽게 추적
    const lerp = Math.min(1, dt * 10);
    smoothPos.lerp(targetPos, lerp);
    smoothScale += (targetScale - smoothScale) * lerp;
    const hover = views.length > 0 ? Math.sin((now / 1000) * 1.7) * 0.032 : 0;

    pivot.position.set(smoothPos.x, smoothPos.y + hover, smoothPos.z);
    pivot.scale.setScalar(smoothScale);

    // 2. 방 바닥 링·그림자·빛기둥이 떠 있는 물체 아래 바닥을 따라다닌다
    if (stand.visible) {
      const floorY = Math.min(FLOOR_Y, smoothPos.y - 0.72 * smoothScale);
      stand.position.set(smoothPos.x, floorY, smoothPos.z);
      const standScale = Math.max(0.55, Math.min(2.2, smoothScale * 0.92));
      stand.scale.setScalar(standScale);
      outerRing.rotation.z += dt * 0.22;
      innerRing.rotation.z -= dt * 0.45;

      const elevation = Math.max(0.15, (smoothPos.y + hover - floorY) / standScale);
      beam.scale.set(1, elevation, 1);
      beam.position.y = elevation * 0.5;
      beamMat.opacity = Math.max(0.03, Math.min(0.11, 0.14 / (1 + elevation * 0.5)));
    }

    // 3. 머리 추적 시차 카메라 & 방 조명 부드러운 반영
    camera.position.lerp(targetCam, Math.min(1, dt * 7));
    camera.lookAt(smoothPos.x * 0.25, smoothPos.y * 0.2 - 0.05, smoothPos.z * 0.15);
    hemi.color.lerp(targetRoomColor, Math.min(1, dt * 2));
    hemi.intensity += (targetRoomIntensity - hemi.intensity) * Math.min(1, dt * 2);

    gearLayer.update(gear, now / 1000);
    dust?.setCenter(smoothPos.x, smoothPos.y, smoothPos.z);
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
    setViewer,
    setRoomLight,
    showGear(items) {
      gear = items;
    },
    measure: () => bounds,
    resize,
    dispose() {
      cancelAnimationFrame(frame);
      clear();
      floor.geometry.dispose();
      (floor.material as THREE.Material).dispose();
      outerRing.geometry.dispose();
      (outerRing.material as THREE.Material).dispose();
      innerRing.geometry.dispose();
      (innerRing.material as THREE.Material).dispose();
      glowDisc.geometry.dispose();
      (glowDisc.material as THREE.Material).dispose();
      glowTex.dispose();
      beam.geometry.dispose();
      beamMat.dispose();
      gearLayer.dispose();
      dust?.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
