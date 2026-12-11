/**
 * 3D 덩어리를 .glb 파일 한 덩어리로 만든다. 블렌더가 바로 연다.
 * 밖에서 쓰는 것: toGLB 하나.
 */

import type { Mesh } from './mesh';
import { meshBounds } from './mesh';

const MAGIC = 0x46546c67; // 'glTF'
const VERSION = 2;
const JSON_CHUNK = 0x4e4f534a; // 'JSON'
const BIN_CHUNK = 0x004e4942; // 'BIN'

const UNSIGNED_INT = 5125;
const FLOAT = 5126;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

function pad4(n: number): number {
  return (4 - (n % 4)) % 4;
}

/**
 * @param name 블렌더 안에서 보일 이름
 * @param color 겉색 (0~1 세 개). 기본은 자비스 금색.
 */
export function toGLB(mesh: Mesh, name: string, color: readonly [number, number, number] = [0.85, 0.65, 0.2]): ArrayBuffer {
  const indexBytes = mesh.indices.byteLength;
  const positionOffset = indexBytes + pad4(indexBytes);
  const positionBytes = mesh.positions.byteLength;
  const normalOffset = positionOffset + positionBytes;
  const normalBytes = mesh.normals.byteLength;
  const binLength = normalOffset + normalBytes;

  const bounds = meshBounds(mesh);
  const gltf = {
    asset: { version: '2.0', generator: 'JARVIS Holodesk' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 1, NORMAL: 2 }, indices: 0, material: 0 }] }],
    materials: [
      {
        name: `${name} surface`,
        pbrMetallicRoughness: {
          baseColorFactor: [color[0], color[1], color[2], 1],
          metallicFactor: 0.25,
          roughnessFactor: 0.45,
        },
      },
    ],
    accessors: [
      { bufferView: 0, componentType: UNSIGNED_INT, count: mesh.indices.length, type: 'SCALAR' },
      {
        bufferView: 1,
        componentType: FLOAT,
        count: mesh.positions.length / 3,
        type: 'VEC3',
        min: [bounds.min[0], bounds.min[1], bounds.min[2]],
        max: [bounds.max[0], bounds.max[1], bounds.max[2]],
      },
      { bufferView: 2, componentType: FLOAT, count: mesh.normals.length / 3, type: 'VEC3' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: indexBytes, target: ELEMENT_ARRAY_BUFFER },
      { buffer: 0, byteOffset: positionOffset, byteLength: positionBytes, target: ARRAY_BUFFER },
      { buffer: 0, byteOffset: normalOffset, byteLength: normalBytes, target: ARRAY_BUFFER },
    ],
    buffers: [{ byteLength: binLength }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLength = jsonBytes.length + pad4(jsonBytes.length);
  const binChunkLength = binLength + pad4(binLength);
  const total = 12 + 8 + jsonLength + 8 + binChunkLength;

  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  view.setUint32(0, MAGIC, true);
  view.setUint32(4, VERSION, true);
  view.setUint32(8, total, true);

  view.setUint32(12, jsonLength, true);
  view.setUint32(16, JSON_CHUNK, true);
  bytes.set(jsonBytes, 20);
  bytes.fill(0x20, 20 + jsonBytes.length, 20 + jsonLength);

  const binHeader = 20 + jsonLength;
  view.setUint32(binHeader, binChunkLength, true);
  view.setUint32(binHeader + 4, BIN_CHUNK, true);
  const binStart = binHeader + 8;
  bytes.set(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, indexBytes), binStart);
  bytes.set(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, positionBytes), binStart + positionOffset);
  bytes.set(new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, normalBytes), binStart + normalOffset);

  return buffer;
}
