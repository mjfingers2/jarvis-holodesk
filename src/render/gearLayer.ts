/**
 * 몸에 붙는 장비를 그리는 층. 홀로그램 본체와 달리 손·얼굴을 따라다니므로
 * 돌아가는 받침(pivot)에 넣지 않고 따로 둔다.
 * 모양은 전부 기본 도형을 조합해 직접 만든 것이다.
 * 밖에서 쓰는 것: createGearLayer 하나.
 */

import * as THREE from 'three';
import type { GearShape, Placement } from '../core/gear';

export interface GearView {
  readonly id: string;
  readonly shape: GearShape;
  readonly color: number;
  readonly placement: Placement;
}

export interface GearLayer {
  /** 지금 입고 있는 장비들을 화면에 맞춰 놓는다. */
  update(items: readonly GearView[], seconds: number): void;
  dispose(): void;
}

/** 장비를 띄우는 깊이 (카메라에 더 가깝게 둬서 홀로그램 앞에 보이게) */
const GEAR_Z = 1.1;

export function createGearLayer(scene: THREE.Scene, camera: THREE.PerspectiveCamera): GearLayer {
  const root = new THREE.Group();
  scene.add(root);
  const built = new Map<string, THREE.Group>();

  function get(id: string, shape: GearShape, color: number): THREE.Group {
    const found = built.get(id);
    if (found) return found;
    const made = buildShape(shape, color);
    built.set(id, made);
    root.add(made);
    return made;
  }

  function update(items: readonly GearView[], seconds: number): void {
    const alive = new Set(items.map((item) => item.id));
    for (const [id, group] of built) group.visible = alive.has(id);

    const distance = camera.position.z - GEAR_Z;
    const viewHeight = 2 * distance * Math.tan((camera.fov * Math.PI) / 360);
    const viewWidth = viewHeight * camera.aspect;

    for (const item of items) {
      const group = get(item.id, item.shape, item.color);
      group.visible = item.placement.visible;
      if (!item.placement.visible) continue;

      group.position.set(
        (item.placement.x - 0.5) * viewWidth,
        (0.5 - item.placement.y) * viewHeight,
        GEAR_Z - item.placement.depth * 2,
      );
      // 화면은 y 가 아래로 커지므로 기울기는 부호를 뒤집는다.
      group.rotation.z = -item.placement.roll - Math.PI / 2;
      group.rotation.y = Math.sin(seconds * 0.8) * 0.12;
      group.scale.setScalar(Math.max(1e-3, item.placement.size * viewWidth));
    }
  }

  return {
    update,
    dispose() {
      for (const group of built.values()) {
        root.remove(group);
        group.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            node.geometry.dispose();
            (node.material as THREE.Material).dispose();
          }
        });
      }
      built.clear();
      scene.remove(root);
    },
  };
}

/** 장비 한 벌을 기본 도형으로 조립한다. 크기는 1 을 기준으로 만든다. */
function buildShape(shape: GearShape, color: number): THREE.Group {
  const group = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({
    color,
    metalness: 0.75,
    roughness: 0.3,
    transparent: true,
    opacity: 0.93,
    side: THREE.DoubleSide,
  });
  const glow = new THREE.MeshBasicMaterial({
    color: 0xddfbff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  switch (shape) {
    case 'plate': {
      // 팔뚝을 감싸는 육각 통 + 띠 두 줄 + 빛나는 틈
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.28, 1, 6, 1, true), shell);
      const ringTop = new THREE.Mesh(new THREE.TorusGeometry(0.345, 0.035, 8, 6), shell);
      ringTop.rotation.x = Math.PI / 2;
      ringTop.position.y = 0.42;
      const ringLow = ringTop.clone();
      ringLow.position.y = -0.4;
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.02), glow);
      slit.position.set(0, 0, 0.32);
      group.add(body, ringTop, ringLow, slit);
      break;
    }
    case 'emitter': {
      // 손바닥에 붙는 둥근 발사기
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.14, 24), shell);
      disc.rotation.x = Math.PI / 2;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.04, 10, 28), shell);
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.2, 20, 14), glow);
      core.position.z = 0.06;
      group.add(disc, ring, core);
      break;
    }
    case 'launcher': {
      // 손목에 얹는 작은 사출기 — 통 두 개가 앞을 본다
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.34, 0.3), shell);
      const left = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.5, 12), shell);
      left.rotation.z = Math.PI / 2;
      left.position.set(0.22, 0.08, 0.06);
      const right = left.clone();
      right.position.y = -0.08;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), glow);
      tip.position.set(0.46, 0, 0.06);
      group.add(base, left, right, tip);
      break;
    }
    case 'visor': {
      // 눈 앞을 가로지르는 띠 + 빛나는 렌즈
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.055, 10, 28, Math.PI * 1.1), shell);
      band.rotation.z = Math.PI * 0.95;
      const lens = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.03, 8, 26, Math.PI * 0.95), glow);
      lens.rotation.z = Math.PI * 0.975;
      lens.position.z = 0.05;
      group.add(band, lens);
      break;
    }
    case 'core': {
      // 가슴 한가운데 도는 고리 + 빛나는 알
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.07, 12, 32), shell);
      const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.08, 28), glow);
      inner.rotation.x = Math.PI / 2;
      for (let i = 0; i < 6; i++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.05), shell);
        const angle = (i / 6) * Math.PI * 2;
        spoke.position.set(Math.cos(angle) * 0.22, Math.sin(angle) * 0.22, 0.02);
        spoke.rotation.z = angle;
        group.add(spoke);
      }
      group.add(ring, inner);
      break;
    }
    case 'drone':
    default: {
      // 공중에 떠 있는 작은 보조기
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), shell);
      const finLeft = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.05, 0.18), shell);
      finLeft.position.y = 0.1;
      const finRight = finLeft.clone();
      finRight.position.y = -0.1;
      finRight.rotation.z = 0.2;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), glow);
      eye.position.z = 0.4;
      group.add(body, finLeft, finRight, eye);
      break;
    }
  }
  return group;
}
