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

const UNSIGNED_BYTE = 5121;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const FLOAT = 5126;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const LINEAR = 9729;
const REPEAT = 10497;

export interface Texture {
  /** 이미지(PNG 또는 JPEG) 파일 바이트 그대로 */
  readonly png: Uint8Array;
  readonly mimeType?: string;
}

export interface ParsedGLB {
  readonly mesh: Mesh;
  readonly textureBytes: Uint8Array | null;
  readonly textureMime: string | null;
  readonly textureDataUrl: string | null;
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
    gltf['images'] = [
      {
        name: `${name} photo`,
        mimeType: texture?.mimeType ?? 'image/png',
        bufferView: bufferViews.length - 1,
      },
    ];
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

interface GltfAccessor {
  readonly bufferView?: number;
  readonly byteOffset?: number;
  readonly componentType: number;
  readonly count: number;
  readonly type: string;
}

interface GltfBufferView {
  readonly byteOffset?: number;
  readonly byteLength: number;
  readonly byteStride?: number;
}

interface GltfNode {
  readonly mesh?: number;
  readonly children?: readonly number[];
  readonly matrix?: readonly number[];
  readonly rotation?: readonly [number, number, number, number];
  readonly scale?: readonly [number, number, number];
  readonly translation?: readonly [number, number, number];
}

/**
 * AI 3D 복원 서버(SF3D 등)가 만든 .glb 파일을 읽어 홀로데스크용 Mesh 와 텍스처로 바꾼다.
 * - flipFront=true 이면 -Z 를 바라보는 모델을 Y축 180도 돌려 카메라로 찍은 앞면이 정면(+Z)을 보게 맞춘다.
 * - 바닥은 y=0, 수평 중심은 (0, 0) 에 놓아 기존 합치기·단면·치수·블렌더 내보내기와 100% 호환된다.
 */
export function fromGLB(
  buffer: ArrayBuffer,
  options: { readonly flipFront?: boolean } = {},
): ParsedGLB | null {
  if (buffer.byteLength < 28) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC || view.getUint32(4, true) !== VERSION) return null;

  let json: Record<string, unknown> | null = null;
  let binOffset = 0;
  let binLength = 0;

  let cursor = 12;
  while (cursor + 8 <= buffer.byteLength) {
    const chunkLen = view.getUint32(cursor, true);
    const chunkType = view.getUint32(cursor + 4, true);
    const dataStart = cursor + 8;
    if (dataStart + chunkLen > buffer.byteLength) break;
    if (chunkType === JSON_CHUNK) {
      const text = new TextDecoder().decode(new Uint8Array(buffer, dataStart, chunkLen));
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return null;
      }
    } else if (chunkType === BIN_CHUNK) {
      binOffset = dataStart;
      binLength = chunkLen;
    }
    cursor = dataStart + chunkLen;
  }

  if (!json || binLength === 0) return null;

  const accessors = (json['accessors'] as GltfAccessor[] | undefined) ?? [];
  const bufferViews = (json['bufferViews'] as GltfBufferView[] | undefined) ?? [];
  const meshes =
    (json['meshes'] as {
      primitives?: {
        attributes?: Record<string, number>;
        indices?: number;
        material?: number;
      }[];
    }[] | undefined) ?? [];
  const nodes = (json['nodes'] as GltfNode[] | undefined) ?? [];

  const prim = meshes[0]?.primitives?.[0];
  if (!prim?.attributes) return null;

  const posAcc = accessors[prim.attributes['POSITION'] ?? -1];
  if (!posAcc || posAcc.type !== 'VEC3' || posAcc.componentType !== FLOAT) return null;
  const positions = readFloatAttribute(buffer, binOffset, bufferViews, posAcc, 3);
  if (!positions || positions.length === 0) return null;

  const vertCount = posAcc.count;
  const normAcc =
    prim.attributes['NORMAL'] !== undefined ? accessors[prim.attributes['NORMAL']] : undefined;
  let normals =
    normAcc && normAcc.type === 'VEC3' && normAcc.componentType === FLOAT
      ? readFloatAttribute(buffer, binOffset, bufferViews, normAcc, 3)
      : null;

  const uvAcc =
    prim.attributes['TEXCOORD_0'] !== undefined
      ? accessors[prim.attributes['TEXCOORD_0']]
      : undefined;
  const uvs =
    (uvAcc && uvAcc.type === 'VEC2' && uvAcc.componentType === FLOAT
      ? readFloatAttribute(buffer, binOffset, bufferViews, uvAcc, 2)
      : null) ?? new Float32Array(0);

  let indices: Uint32Array;
  if (prim.indices !== undefined && accessors[prim.indices]) {
    const readIdx = readIndices(buffer, binOffset, bufferViews, accessors[prim.indices]!);
    if (!readIdx) return null;
    indices = readIdx;
  } else {
    indices = new Uint32Array(vertCount);
    for (let i = 0; i < vertCount; i++) indices[i] = i;
  }

  // 메쉬 노드의 월드 변환 행렬 적용
  const worldMat = findMeshWorldMatrix(nodes, 0);
  if (worldMat) {
    applyMatrixToMesh(positions, normals, worldMat);
  }

  // SF3D 출력(-Z 가 앞면)을 정면(+Z)으로 Y축 180도 회전
  if (options.flipFront) {
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = -(positions[i] ?? 0);
      positions[i + 2] = -(positions[i + 2] ?? 0);
    }
    if (normals) {
      for (let i = 0; i < normals.length; i += 3) {
        normals[i] = -(normals[i] ?? 0);
        normals[i + 2] = -(normals[i + 2] ?? 0);
      }
    }
  }

  // 바닥 y=0, 수평 중심 (0, 0), 기준 크기 정규화
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] ?? 0;
    const y = positions[i + 1] ?? 0;
    const z = positions[i + 2] ?? 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const spanZ = maxZ - minZ;
  const normBase = Math.max(spanX, Math.max(spanY, spanZ) * 0.25, 1e-5);
  const invScale = 1 / normBase;
  const midX = (minX + maxX) * 0.5;
  const midZ = (minZ + maxZ) * 0.5;

  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = ((positions[i] ?? 0) - midX) * invScale;
    positions[i + 1] = ((positions[i + 1] ?? 0) - minY) * invScale;
    positions[i + 2] = ((positions[i + 2] ?? 0) - midZ) * invScale;
  }

  if (!normals || normals.length !== positions.length) {
    normals = computeFallbackNormals(positions, indices);
  }

  // baseColorTexture 이미지 추출
  let textureBytes: Uint8Array | null = null;
  let textureMime: string | null = null;
  let textureDataUrl: string | null = null;

  const materials =
    (json['materials'] as {
      pbrMetallicRoughness?: { baseColorTexture?: { index?: number } };
    }[] | undefined) ?? [];
  const textures = (json['textures'] as { source?: number }[] | undefined) ?? [];
  const images =
    (json['images'] as { bufferView?: number; mimeType?: string }[] | undefined) ?? [];

  const mat = materials[prim.material ?? 0];
  const texIdx = mat?.pbrMetallicRoughness?.baseColorTexture?.index;
  const imgIdx = texIdx !== undefined ? textures[texIdx]?.source : 0;
  const img = imgIdx !== undefined ? images[imgIdx] : images[0];
  if (img && img.bufferView !== undefined && bufferViews[img.bufferView]) {
    const bv = bufferViews[img.bufferView]!;
    const start = binOffset + (bv.byteOffset ?? 0);
    if (start + bv.byteLength <= buffer.byteLength) {
      textureBytes = new Uint8Array(buffer.slice(start, start + bv.byteLength));
      textureMime = img.mimeType ?? 'image/png';
      textureDataUrl = `data:${textureMime};base64,${bytesToBase64(textureBytes)}`;
    }
  }

  return {
    mesh: { positions, normals, uvs, indices },
    textureBytes,
    textureMime,
    textureDataUrl,
  };
}

function readFloatAttribute(
  buffer: ArrayBuffer,
  binOffset: number,
  views: readonly GltfBufferView[],
  acc: GltfAccessor,
  components: number,
): Float32Array | null {
  const bv = views[acc.bufferView ?? -1];
  if (!bv) return null;
  const stride = bv.byteStride && bv.byteStride > 0 ? bv.byteStride : components * 4;
  const base = binOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  if (base + (acc.count - 1) * stride + components * 4 > buffer.byteLength) return null;

  const out = new Float32Array(acc.count * components);
  const dv = new DataView(buffer);
  for (let i = 0; i < acc.count; i++) {
    const rowOff = base + i * stride;
    for (let c = 0; c < components; c++) {
      out[i * components + c] = dv.getFloat32(rowOff + c * 4, true);
    }
  }
  return out;
}

function readIndices(
  buffer: ArrayBuffer,
  binOffset: number,
  views: readonly GltfBufferView[],
  acc: GltfAccessor,
): Uint32Array | null {
  const bv = views[acc.bufferView ?? -1];
  if (!bv) return null;
  const elemSize =
    acc.componentType === UNSIGNED_INT
      ? 4
      : acc.componentType === UNSIGNED_SHORT
        ? 2
        : acc.componentType === UNSIGNED_BYTE
          ? 1
          : 0;
  if (elemSize === 0) return null;
  const stride = bv.byteStride && bv.byteStride > 0 ? bv.byteStride : elemSize;
  const base = binOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  if (base + (acc.count - 1) * stride + elemSize > buffer.byteLength) return null;

  const out = new Uint32Array(acc.count);
  const dv = new DataView(buffer);
  for (let i = 0; i < acc.count; i++) {
    const off = base + i * stride;
    out[i] =
      elemSize === 4
        ? dv.getUint32(off, true)
        : elemSize === 2
          ? dv.getUint16(off, true)
          : dv.getUint8(off);
  }
  return out;
}

function findMeshWorldMatrix(nodes: readonly GltfNode[], targetMesh: number): Float64Array | null {
  if (nodes.length === 0) return null;
  const parent = new Int32Array(nodes.length).fill(-1);
  let found = -1;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (n.mesh === targetMesh && found < 0) found = i;
    for (const ch of n.children ?? []) {
      if (ch >= 0 && ch < nodes.length) parent[ch] = i;
    }
  }
  if (found < 0) return null;
  const chain: number[] = [];
  for (let cur = found; cur >= 0; cur = parent[cur] ?? -1) chain.push(cur);
  chain.reverse();

  let world = identityMat4();
  for (const idx of chain) {
    world = mulMat4(world, nodeLocalMat4(nodes[idx]!));
  }
  return world;
}

function identityMat4(): Float64Array {
  const m = new Float64Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

function nodeLocalMat4(node: GltfNode): Float64Array {
  if (node.matrix && node.matrix.length === 16) {
    return Float64Array.from(node.matrix);
  }
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];

  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;
  const wx = qw * x2;
  const wy = qw * y2;
  const wz = qw * z2;

  const m = new Float64Array(16);
  m[0] = (1 - (yy + zz)) * sx;
  m[1] = (xy + wz) * sx;
  m[2] = (xz - wy) * sx;
  m[4] = (xy - wz) * sy;
  m[5] = (1 - (xx + zz)) * sy;
  m[6] = (yz + wx) * sy;
  m[8] = (xz + wy) * sz;
  m[9] = (yz - wx) * sz;
  m[10] = (1 - (xx + yy)) * sz;
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  m[15] = 1;
  return m;
}

function mulMat4(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        (a[row] ?? 0) * (b[col * 4] ?? 0) +
        (a[4 + row] ?? 0) * (b[col * 4 + 1] ?? 0) +
        (a[8 + row] ?? 0) * (b[col * 4 + 2] ?? 0) +
        (a[12 + row] ?? 0) * (b[col * 4 + 3] ?? 0);
    }
  }
  return out;
}

function applyMatrixToMesh(
  positions: Float32Array,
  normals: Float32Array | null,
  m: Float64Array,
): void {
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] ?? 0;
    const y = positions[i + 1] ?? 0;
    const z = positions[i + 2] ?? 0;
    positions[i] = (m[0] ?? 1) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0);
    positions[i + 1] = (m[1] ?? 0) * x + (m[5] ?? 1) * y + (m[9] ?? 0) * z + (m[13] ?? 0);
    positions[i + 2] = (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 1) * z + (m[14] ?? 0);
  }
  if (normals) {
    for (let i = 0; i < normals.length; i += 3) {
      const x = normals[i] ?? 0;
      const y = normals[i + 1] ?? 0;
      const z = normals[i + 2] ?? 0;
      const nx = (m[0] ?? 1) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z;
      const ny = (m[1] ?? 0) * x + (m[5] ?? 1) * y + (m[9] ?? 0) * z;
      const nz = (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 1) * z;
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[i] = nx / len;
      normals[i + 1] = ny / len;
      normals[i + 2] = nz / len;
    }
  }
}

function computeFallbackNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = (indices[i] ?? 0) * 3;
    const ib = (indices[i + 1] ?? 0) * 3;
    const ic = (indices[i + 2] ?? 0) * 3;
    const ax = positions[ia] ?? 0;
    const ay = positions[ia + 1] ?? 0;
    const az = positions[ia + 2] ?? 0;
    const e1x = (positions[ib] ?? 0) - ax;
    const e1y = (positions[ib + 1] ?? 0) - ay;
    const e1z = (positions[ib + 2] ?? 0) - az;
    const e2x = (positions[ic] ?? 0) - ax;
    const e2y = (positions[ic + 1] ?? 0) - ay;
    const e2z = (positions[ic + 2] ?? 0) - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    for (const base of [ia, ib, ic]) {
      normals[base] = (normals[base] ?? 0) + nx;
      normals[base + 1] = (normals[base + 1] ?? 0) + ny;
      normals[base + 2] = (normals[base + 2] ?? 0) + nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i] ?? 0, normals[i + 1] ?? 0, normals[i + 2] ?? 0) || 1;
    normals[i] = (normals[i] ?? 0) / len;
    normals[i + 1] = (normals[i + 1] ?? 0) / len;
    normals[i + 2] = (normals[i + 2] ?? 0) / len;
  }
  return normals;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
