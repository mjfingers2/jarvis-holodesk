/**
 * 오려 낸 물건 사진 한 장(투명 배경 PNG)을 받아 공개 AI(Hunyuan3D → 안 되면 Stable Fast 3D) 로
 * 도형 끼워맞추기 없이 "물건 원래 모양·색깔 360도 그대로" 진짜 3D 메쉬(.glb)를 복원해 내려준다.
 * - 로컬(Vite)·맥 앱(Electron)·배포(Vercel Serverless) 세 곳 모두에서 같은 핸들러로 동작한다.
 */

const SF3D_HOST = 'https://stabilityai-stable-fast-3d.hf.space';
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 45_000; // SF3D 한 번에 기다릴 시간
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

function authHeaders() {
  const token = process.env.HF_TOKEN;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * 시도해 볼 3D 복원 엔진 순서. 앞 엔진이 안 되면(무료 GPU 한도·서버 오류) 바로 다음으로 넘어간다.
 * - Hunyuan3D 는 텐센트의 공개 모델이라 SF3D 보다 모양이 훨씬 정확하다 (색 입힌 GLB 는 출력 두 번째).
 * - SF3D 는 마지막 보험이다.
 */
const HUNYUAN_INPUT = (fd, textFirst) => [
  textFirst ? '' : null,
  fd,
  null,
  null,
  null,
  null,
  30,
  5.0,
  1234,
  256,
  true,
  8000,
  true,
];
/** 앞·뒤·왼쪽·오른쪽 사진을 슬롯에 맞춰 넣는다 (없는 면은 null). fds[0]=앞면 */
const HUNYUAN_MV_INPUT = (fds) => [
  null,
  null,
  fds[0] ?? null,
  fds[1] ?? null,
  fds[2] ?? null,
  fds[3] ?? null,
  5,
  5.0,
  1234,
  256,
  true,
  8000,
  true,
];
const ENGINES = [
  {
    name: 'hunyuan3d-2mv',
    host: 'https://tencent-hunyuan3d-2mv.hf.space',
    timeoutMs: 120_000,
    multiViewOnly: true,
    steps: (fds) => [{ fn: 8, data: HUNYUAN_MV_INPUT(fds), pick: 1 }],
  },
  {
    name: 'hunyuan3d-2',
    host: 'https://tencent-hunyuan3d-2.hf.space',
    timeoutMs: 100_000,
    steps: ([fd]) => [{ fn: 8, data: HUNYUAN_INPUT(fd, true), pick: 1 }],
  },
  {
    name: 'hunyuan3d-2.1',
    host: 'https://tencent-hunyuan3d-2-1.hf.space',
    timeoutMs: 100_000,
    steps: ([fd]) => [{ fn: 5, data: HUNYUAN_INPUT(fd, false), pick: 1 }],
  },
  {
    name: 'stable-fast-3d',
    host: SF3D_HOST,
    timeoutMs: TIMEOUT_MS,
    steps: ([fd]) => [
      { fn: 4, data: [fd, 0.85] },
      { fn: 5, data: ['Run', fd, null, 0.85, 'None', -1, 1024], pick: 4 },
    ],
  },
];

async function runEngine(engine, pngs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), engine.timeoutMs);
  const { host } = engine;
  try {
    const sessionHash = `jv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`;
    const form = new FormData();
    pngs.forEach((png, i) => {
      form.append('files', new Blob([png], { type: 'image/png' }), `view${i}.png`);
    });

    const upRes = await fetch(`${host}/upload?upload_id=${encodeURIComponent(sessionHash)}`, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
      signal: controller.signal,
    });
    if (!upRes.ok) {
      throw new Error(`이미지 업로드 실패 (${upRes.status})`);
    }
    const uploaded = await upRes.json();
    if (!Array.isArray(uploaded) || uploaded.length !== pngs.length || uploaded.some((p) => typeof p !== 'string' || !p)) {
      throw new Error('업로드 경로를 받지 못했어요');
    }

    const fileDatas = uploaded.map((remotePath, i) => ({
      path: remotePath,
      url: `${host}/file=${remotePath}`,
      orig_name: `view${i}.png`,
      size: pngs[i].length,
      mime_type: 'image/png',
      meta: { _type: 'gradio.FileData' },
    }));

    let outData = null;
    let pick = 0;
    for (const step of engine.steps(fileDatas)) {
      outData = await runGradioQueue(host, sessionHash, step.fn, step.data, controller.signal);
      pick = step.pick ?? 0;
    }

    const glbEntry = outData?.[pick]?.value ?? outData?.[pick];
    const glbUrl =
      typeof glbEntry?.url === 'string'
        ? glbEntry.url
        : typeof glbEntry?.path === 'string'
          ? `${host}/file=${glbEntry.path}`
          : null;
    if (!glbUrl) {
      throw new Error('생성된 GLB 주소를 찾지 못했어요');
    }

    const glbRes = await fetch(glbUrl, { headers: authHeaders(), signal: controller.signal });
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

/**
 * 엔진을 차례로 시도해 처음 성공한 결과를 { glb, engine } 으로 돌려준다.
 * views 는 [앞, 뒤, 왼쪽, 오른쪽] 순서의 PNG 들 (앞면만 있어도 된다). 여러 장이면 다방향 엔진부터 시도한다.
 */
export async function reconstruct3dGlb(views) {
  const errors = [];
  for (const engine of ENGINES) {
    if (engine.multiViewOnly && views.length < 2) continue;
    try {
      const glb = await runEngine(engine, engine.multiViewOnly ? views : [views[0]]);
      return { glb, engine: engine.name };
    } catch (err) {
      errors.push(`${engine.name}: ${err}`);
    }
  }
  throw new Error(errors.join(' | '));
}

/** 요청 본문을 PNG 목록으로 푼다. 사진 한 장(image/png) 또는 { views: [base64...] } JSON 둘 다 받는다. */
function parseViews(body, contentType) {
  if (!String(contentType ?? '').includes('json')) return [body];
  const parsed = JSON.parse(body.toString('utf8'));
  const list = Array.isArray(parsed?.views) ? parsed.views.slice(0, 4) : [];
  return list.map((b64) => Buffer.from(String(b64), 'base64'));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('POST 요청만 받아요');
    return;
  }

  try {
    const views = parseViews(await readRequestBody(req), req.headers?.['content-type']);
    if (views.length === 0 || views.some((png) => png.length < 64)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('이미지 데이터가 비어 있어요');
      return;
    }

    const { glb, engine } = await reconstruct3dGlb(views);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Content-Length', String(glb.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Recon-Engine', engine);
    res.end(glb);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(String(err));
  }
}
