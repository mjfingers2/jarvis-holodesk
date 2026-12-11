/**
 * 3D 덩어리를 웹캠 화면 위에 띄워서 보여 준다 (Three.js).
 * 밖에서 쓰는 것: createStage 하나.
 */

import * as THREE from 'three';
import type { Mesh as HoloMesh } from '../core/mesh';
import { meshBounds } from '../core/mesh';

export interface Stage {
  /** 덩어리를 화면에 올린다. 없으면 비운다. */
  show(mesh: HoloMesh | null, color: number): void;
  /** 손으로 돌리기 (화면 비율 이동량) */
  spin(dx: number, dy: number): void;
  resize(): void;
  dispose(): void;
}

export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(0, 0, 4);

  const pivot = new THREE.Group();
  scene.add(pivot);

  scene.add(new THREE.AmbientLight(0x5fd8ff, 0.7));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(2, 3, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x3bb6ff, 1.6);
  rim.position.set(-3, 1, -2);
  scene.add(rim);

  let current: THREE.Mesh | null = null;
  let spinY = 0;
  let spinX = 0;
  let auto = true;

  function clear(): void {
    if (!current) return;
    pivot.remove(current);
    current.geometry.dispose();
    (current.material as THREE.Material).dispose();
    current = null;
  }

  function show(mesh: HoloMesh | null, color: number): void {
    clear();
    if (!mesh || mesh.positions.length === 0) return;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions.slice(), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals.slice(), 3));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices.slice(), 1));

    const material = new THREE.MeshStandardMaterial({
      color,
      metalness: 0.35,
      roughness: 0.35,
      emissive: new THREE.Color(color).multiplyScalar(0.12),
      transparent: true,
      opacity: 0.92,
    });

    const bounds = meshBounds(mesh);
    const size = Math.max(
      bounds.max[0] - bounds.min[0],
      bounds.max[1] - bounds.min[1],
      bounds.max[2] - bounds.min[2],
      1e-3,
    );
    const scale = 1.6 / size;

    current = new THREE.Mesh(geometry, material);
    current.scale.setScalar(scale);
    current.position.set(
      -((bounds.min[0] + bounds.max[0]) / 2) * scale,
      -((bounds.min[1] + bounds.max[1]) / 2) * scale,
      -((bounds.min[2] + bounds.max[2]) / 2) * scale,
    );
    pivot.add(current);
  }

  function spin(dx: number, dy: number): void {
    auto = false;
    spinY += dx * 6;
    spinX = Math.max(-1.2, Math.min(1.2, spinX + dy * 6));
  }

  function resize(): void {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  let frame = 0;
  function loop(): void {
    frame = requestAnimationFrame(loop);
    if (auto) spinY += 0.006;
    pivot.rotation.y = spinY;
    pivot.rotation.x = spinX;
    renderer.render(scene, camera);
  }
  resize();
  loop();

  return {
    show,
    spin,
    resize,
    dispose() {
      cancelAnimationFrame(frame);
      clear();
      renderer.dispose();
    },
  };
}
