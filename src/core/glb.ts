/**
 * 3D 덩어리를 .glb 파일 한 덩어리로 만든다. 블렌더가 바로 연다.
 * 스캔한 사진을 같이 넣으면 색까지 그대로 들어간다.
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
const LINEAR = 9729;
const REPEAT = 10497;

export interface Texture {
  /** PNG 파일 내용 그대로 */
  readonly png: Uint8Array;
}

function pad4(n: number): number {
  return (4 - (n % 4)) % 4;
}

/**
 * @param name 블렌더 안에서 보일 이름
 * @param color 사진이 없을 때 쓸 겉색 (0~1 세 개)
 * @param texture 스캔한 사진. 주면 그 색이 그대로 입혀진다.
 */
export function toGLB(
  mesh: Mesh,
  name: string,
  color: readonly [number, number, number] = [0.85, 0.65, 0.2],
  texture: Texture | null = null,
): ArrayBuffer {
  const useTexture = texture !== null && mesh.uvs.length === (mesh.positions.length / 3) * 2;

  const chunks: { bytes: Uint8Array; offset: number; length: number }[] = [];
  let cursor = 0;
  const place = (bytes: Uint8Array): { offset: number; length: number } => {
    const offset = cursor;
    chunks.push({ bytes, offset, length: bytes.byteLength });
    cursor += bytes.byteLength + pad4(bytes.byteLength);
    return { offset, length: bytes.byteLength };
  };

  const indexSlot = place(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength));
  const positionSlot = place(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength));
  const normalSlot = place(new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength));
  const uvSlot = useTexture
    ? place(new Uint8Array(mesh.uvs.buffer, mesh.uvs.byteOffset, mesh.uvs.byteLength))
    : null;
  const imageSlot = useTexture && texture ? place(texture.png) : null;
  const binLength = cursor;

  const bounds = meshBounds(mesh);
  const attributes: Record<string, number> = { POSITION: 1, NORMAL: 2 };
  if (uvSlot) attributes['TEXCOORD_0'] = 3;

  const bufferViews: Record<string, number>[] = [
    { buffer: 0, byteOffset: indexSlot.offset, byteLength: indexSlot.length, target: ELEMENT_ARRAY_BUFFER },
    { buffer: 0, byteOffset: positionSlot.offset, byteLength: positionSlot.length, target: ARRAY_BUFFER },
    { buffer: 0, byteOffset: normalSlot.offset, byteLength: normalSlot.length, target: ARRAY_BUFFER },
  ];
  if (uvSlot) {
    bufferViews.push({ buffer: 0, byteOffset: uvSlot.offset, byteLength: uvSlot.length, target: ARRAY_BUFFER });
  }
  if (imageSlot) {
    bufferViews.push({ buffer: 0, byteOffset: imageSlot.offset, byteLength: imageSlot.length });
  }

  const accessors: Record<string, unknown>[] = [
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
  ];
  if (uvSlot) {
    accessors.push({ bufferView: 3, componentType: FLOAT, count: mesh.uvs.length / 2, type: 'VEC2' });
  }

  const pbr: Record<string, unknown> = {
    baseColorFactor: useTexture ? [1, 1, 1, 1] : [color[0], color[1], color[2], 1],
    metallicFactor: useTexture ? 0.05 : 0.25,
    roughnessFactor: useTexture ? 0.75 : 0.45,
  };
  if (imageSlot) pbr['baseColorTexture'] = { index: 0, texCoord: 0 };

  const gltf: Record<string, unknown> = {
    asset: { version: '2.0', generator: 'JARVIS Holodesk' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes, indices: 0, material: 0 }] }],
    materials: [{ name: `${name} surface`, pbrMetallicRoughness: pbr, doubleSided: true }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLength }],
  };
  if (imageSlot) {
    gltf['images'] = [{ name: `${name} photo`, mimeType: 'image/png', bufferView: bufferViews.length - 1 }];
    gltf['samplers'] = [{ magFilter: LINEAR, minFilter: LINEAR, wrapS: REPEAT, wrapT: REPEAT }];
    gltf['textures'] = [{ sampler: 0, source: 0 }];
  }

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
  for (const chunk of chunks) bytes.set(chunk.bytes, binStart + chunk.offset);

  return buffer;
}
