import { describe, expect, it } from 'vitest';
import { toGLB } from './glb';
import { revolve } from './mesh';
import type { Profile } from './silhouette';

const profile: Profile = {
  radii: new Float32Array([0.2, 0.5, 0.5, 0.3]),
  centers: new Float32Array(4),
  aspect: 1.5,
};

function readGLB(buffer: ArrayBuffer): { magic: number; version: number; json: Record<string, unknown> } {
  const view = new DataView(buffer);
  const jsonLength = view.getUint32(12, true);
  const text = new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength));
  return {
    magic: view.getUint32(0, true),
    version: view.getUint32(4, true),
    json: JSON.parse(text) as Record<string, unknown>,
  };
}

describe('toGLB', () => {
  it('블렌더가 읽는 glTF 2.0 머리말을 쓴다', () => {
    const mesh = revolve(profile, 24);
    const glb = toGLB(mesh, '딱 3분 컵');
    const { magic, version, json } = readGLB(glb);

    expect(magic).toBe(0x46546c67);
    expect(version).toBe(2);
    expect((json['asset'] as { version: string }).version).toBe('2.0');
    expect((json['nodes'] as { name: string }[])[0]?.name).toBe('딱 3분 컵');
  });

  it('점 개수와 accessor 개수가 맞는다', () => {
    const mesh = revolve(profile, 24);
    const { json } = readGLB(toGLB(mesh, 'test'));
    const accessors = json['accessors'] as { count: number }[];
    expect(accessors[0]?.count).toBe(mesh.indices.length);
    expect(accessors[1]?.count).toBe(mesh.positions.length / 3);
    expect(accessors[2]?.count).toBe(mesh.normals.length / 3);
  });

  it('파일 길이가 4의 배수이고 머리말에 적힌 길이와 같다', () => {
    const glb = toGLB(revolve(profile, 24), 'test');
    expect(glb.byteLength % 4).toBe(0);
    expect(new DataView(glb).getUint32(8, true)).toBe(glb.byteLength);
  });

  it('빈 덩어리도 파일은 만들어진다', () => {
    const empty = {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      indices: new Uint32Array(0),
    };
    expect(toGLB(empty, 'empty').byteLength % 4).toBe(0);
  });
});
