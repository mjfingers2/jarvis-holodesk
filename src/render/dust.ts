/**
 * 홀로그램 둘레를 떠다니는 빛 입자. "허공에 떠 있다" 는 느낌을 만드는 장치다.
 * 밖에서 쓰는 것: createDust 하나.
 */

import * as THREE from 'three';

export interface Dust {
  /** @param strength 0 이면 안 보이고 1 이면 가장 진하다 */
  update(dt: number, strength: number): void;
  /** 입자 무리의 중심을 옮긴다 (방 공간 안에서 홀로그램을 따라다님) */
  setCenter(x: number, y: number, z: number): void;
  /** 홀로그램이 막 생겨날 때처럼 입자를 한 번 터뜨린다 */
  burst(): void;
  dispose(): void;
}

const COUNT = 520;
/** 입자가 떠다니는 공간의 반지름 */
const FIELD = 1.5;
/** 위로 떠오르는 속도 (초당) */
const RISE = 0.11;

export function createDust(scene: THREE.Scene): Dust {
  const positions = new Float32Array(COUNT * 3);
  const speeds = new Float32Array(COUNT);
  for (let i = 0; i < COUNT; i++) {
    scatter(positions, i, Math.random() * FIELD * 2 - FIELD);
    speeds[i] = 0.5 + Math.random();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const material = new THREE.PointsMaterial({
    size: 0.022,
    map: makeSprite(),
    color: 0x9beeff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  let shown = 0;
  let boost = 0;

  return {
    update(dt, strength) {
      // 갑자기 켜지지 않게 천천히 따라간다
      shown += (strength - shown) * Math.min(1, dt * 3);
      boost = Math.max(0, boost - dt * 1.6);
      material.opacity = Math.min(1, shown * 0.55 + boost * 0.45);
      material.size = 0.022 + boost * 0.02;
      if (material.opacity < 0.01) return;

      points.rotation.y += dt * 0.06;
      const array = geometry.attributes.position?.array as Float32Array | undefined;
      if (!array) return;
      for (let i = 0; i < COUNT; i++) {
        const y = array[i * 3 + 1] ?? 0;
        const next = y + RISE * (speeds[i] ?? 1) * dt;
        if (next > FIELD) scatter(array, i, -FIELD);
        else array[i * 3 + 1] = next;
      }
      (geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    },
    setCenter(x, y, z) {
      points.position.set(x, y, z);
    },
    burst() {
      boost = 1;
    },
    dispose() {
      scene.remove(points);
      geometry.dispose();
      material.map?.dispose();
      material.dispose();
    },
  };
}

/** 입자 하나를 기둥 모양 공간 안의 아무 곳에나 다시 놓는다. */
function scatter(array: Float32Array, index: number, y: number): void {
  const angle = Math.random() * Math.PI * 2;
  const radius = FIELD * Math.sqrt(Math.random());
  array[index * 3] = Math.cos(angle) * radius;
  array[index * 3 + 1] = y;
  array[index * 3 + 2] = Math.sin(angle) * radius;
}

/** 네모가 아니라 동그란 빛 점으로 보이게 하는 작은 그림 */
function makeSprite(): THREE.Texture {
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const glow = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.35, 'rgba(180,240,255,0.65)');
    glow.addColorStop(1, 'rgba(120,220,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
