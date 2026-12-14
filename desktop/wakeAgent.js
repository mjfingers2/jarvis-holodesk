// 앱이 꺼져 있을 때도 "자비스"·박수 두 번을 듣고 앱을 띄우는 배경 지킴이를 맥에 등록한다.
// launchd 의 LaunchAgent 로 넣어 두면 로그인할 때마다 알아서 돌고, 죽어도 다시 산다.
// 밖에서 쓰는 것: wakeAgentInstalled, installWakeAgent, removeWakeAgent 세 개.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const LABEL = 'com.mjfingers2.jarvis-wake';

function plistPath() {
  return join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
}

function run(file, args) {
  return new Promise((done) => {
    execFile(file, args, (error, stdout, stderr) => {
      done({ ok: !error, out: String(stdout ?? ''), err: String(stderr ?? error?.message ?? '') });
    });
  });
}

/** 패키징하면 실행 파일·스크립트는 asar 밖으로 빼 둔 자리에 있다. */
function agentScriptPath(appPath) {
  const packed = join(appPath, 'desktop', 'listener', 'wake-agent.sh');
  const unpacked = packed.replace('app.asar', 'app.asar.unpacked');
  if (existsSync(unpacked)) return unpacked;
  if (existsSync(packed)) return packed;
  return null;
}

function plistText(script, appBundle) {
  const log = join(homedir(), 'Library', 'Logs', 'jarvis-wake.log');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>${script}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>JARVIS_APP</key><string>${appBundle}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${log}</string>
  <key>StandardErrorPath</key><string>${log}</string>
</dict>
</plist>
`;
}

export function wakeAgentInstalled() {
  return existsSync(plistPath());
}

/**
 * 지킴이를 등록한다 (이미 있으면 내용만 갱신하고 다시 올린다).
 * @param appPath Electron app.getAppPath()
 * @param appBundle 띄울 앱 번들 경로 (.app)
 */
export async function installWakeAgent(appPath, appBundle) {
  if (process.platform !== 'darwin') return false;
  const script = agentScriptPath(appPath);
  if (!script) return false;

  const target = plistPath();
  const text = plistText(script, appBundle);
  const same = existsSync(target) && readFileSync(target, 'utf8') === text;
  if (!same) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, 'utf8');
  }

  const uid = process.getuid?.() ?? 501;
  const loaded = await run('/bin/launchctl', ['print', `gui/${uid}/${LABEL}`]);
  if (same && loaded.ok) return true;

  await run('/bin/launchctl', ['bootout', `gui/${uid}/${LABEL}`]);
  const up = await run('/bin/launchctl', ['bootstrap', `gui/${uid}`, target]);
  return up.ok;
}

export async function removeWakeAgent() {
  if (process.platform !== 'darwin') return false;
  const uid = process.getuid?.() ?? 501;
  await run('/bin/launchctl', ['bootout', `gui/${uid}/${LABEL}`]);
  const target = plistPath();
  if (existsSync(target)) unlinkSync(target);
  await run('/usr/bin/pkill', ['-f', 'jarvis-listen jarvis-wake-agent']);
  return true;
}
