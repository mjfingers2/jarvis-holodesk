/**
 * 오려 낸 물건 사진 한 장(투명 배경 PNG)을 받아 Stability AI 의 Stable Fast 3D (SF3D) 로
 * 도형 끼워맞추기 없이 "물건 원래 모양·색깔 360도 그대로" 진짜 3D 메쉬(.glb)를 복원해 내려준다.
 * - 로컬(Vite)·맥 앱(Electron)·배포(Vercel Serverless) 세 곳 모두에서 같은 핸들러로 동작한다.
 */

const SF3D_HOST = 'https://stabilityai-stable-fast-3d.hf.space';
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 45_000;
const GLB_MAGIC = 0x46546c67; // "glTF"

function readRequestBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error('이미지 용량이 너무 커요'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function runGradioQueue(host, sessionHash, fnIndex, data, signal) {
  const joinRes = await fetch(`${host}/queue/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data, fn_index: fnIndex, session_hash: sessionHash }),
    signal,
  });
  if (!joinRes.ok) {
    throw new Error(`3D 큐 등록 실패 (${joinRes.status})`);
  }

  const dataRes = await fetch(
    `${host}/queue/data?session_hash=${encodeURIComponent(sessionHash)}`,
    { signal },
  );
  if (!dataRes.ok) {
    throw new Error(`3D 큐 응답 실패 (${dataRes.status})`);
  }

  const text = await dataRes.text();
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    let msg;
    try {
      msg = JSON.parse(line.slice(6));
    } catch {
      continue;
    }
    if (msg.msg === 'process_completed') {
      if (msg.success === false) {
        throw new Error(msg.output?.error || '3D 모델 생성에 실패했어요');
      }
      return msg.output?.data ?? null;
    }
  }
  throw new Error('3D 생성 완료 응답을 받지 못했어요');
}

export async function reconstruct3dGlb(pngBuffer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const sessionHash = `jv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`;
    const form = new FormData();
    form.append('files', new Blob([pngBuffer], { type: 'image/png' }), 'object.png');

    const upRes = await fetch(
      `${SF3D_HOST}/upload?upload_id=${encodeURIComponent(sessionHash)}`,
      {
        method: 'POST',
        body: form,
        signal: controller.signal,
      },
    );
    if (!upRes.ok) {
      throw new Error(`이미지 업로드 실패 (${upRes.status})`);
    }
    const uploaded = await upRes.json();
    const remotePath = Array.isArray(uploaded) ? uploaded[0] : null;
    if (typeof remotePath !== 'string' || !remotePath) {
      throw new Error('업로드 경로를 받지 못했어요');
    }

    const fileData = {
      path: remotePath,
      url: `${SF3D_HOST}/file=${remotePath}`,
      orig_name: 'object.png',
      size: pngBuffer.length,
      mime_type: 'image/png',
      meta: { _type: 'gradio.FileData' },
    };

    // 1단계: 전경 비율 전처리 세션 초기화
    await runGradioQueue(SF3D_HOST, sessionHash, 4, [fileData, 0.85], controller.signal);

    // 2단계: Stable Fast 3D 메쉬 + 1024 UV PBR 텍스처 생성
    const outData = await runGradioQueue(
      SF3D_HOST,
      sessionHash,
      5,
      ['Run', fileData, null, 0.85, 'None', -1, 1024],
      controller.signal,
    );

    const glbEntry = outData?.[4]?.value ?? outData?.[4];
    const glbUrl =
      typeof glbEntry?.url === 'string'
        ? glbEntry.url
        : typeof glbEntry?.path === 'string'
          ? `${SF3D_HOST}/file=${glbEntry.path}`
          : null;
    if (!glbUrl) {
      throw new Error('생성된 GLB 주소를 찾지 못했어요');
    }

    const glbRes = await fetch(glbUrl, { signal: controller.signal });
    if (!glbRes.ok) {
      throw new Error(`GLB 내려받기 실패 (${glbRes.status})`);
    }
    const glbBuffer = Buffer.from(await glbRes.arrayBuffer());
    if (glbBuffer.length < 28 || glbBuffer.readUInt32LE(0) !== GLB_MAGIC) {
      throw new Error('올바른 GLB 파일이 아니에요');
    }
    return glbBuffer;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('POST 요청만 받아요');
    return;
  }

  try {
    const pngBuffer = await readRequestBody(req);
    if (!pngBuffer || pngBuffer.length < 64) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('이미지 데이터가 비어 있어요');
      return;
    }

    const glb = await reconstruct3dGlb(pngBuffer);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Content-Length', String(glb.length));
    res.setHeader('Cache-Control', 'no-store');
    res.end(glb);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(String(err));
  }
}
