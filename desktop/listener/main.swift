// 맥 자체 마이크·음성 인식으로 한국어와 박수 두 번을 계속 듣고, 한 줄씩 내보낸다.
// - 박수 두 번: 생 마이크 파형에서 즉시 {"clap":true} 내보냄
// - 음성 인식: Apple SFSpeechRecognizer 가 승인되면 그것을 쓰고,
//   권한이 미결(notDetermined)이거나 막혀 있으면 말소리 구간만 16kHz PCM 으로 잘라
//   {"pcm16k":"<base64>"} 로 내보내 Electron 의 로컬 Whisper 가 알아듣게 한다.
import AVFoundation
import Foundation
import Speech

let sessionSeconds = 50.0
let silenceCommitSeconds = 0.95

let engine = AVAudioEngine()
var recognizer: SFSpeechRecognizer?
var request: SFSpeechAudioBufferRecognitionRequest?
var task: SFSpeechRecognitionTask?
var lastPartial = ""
var committedText = ""
var silenceTimer: Timer?
var sessionStartedAt = Date()
var speechArmed = false
/// 음성 인식이 연달아 실패한 횟수 (한 마디도 못 알아들은 채로)
var speechFailures = 0
/// 인식 묶음 번호. 새 묶음을 열면 앞 묶음의 뒤늦은 응답(취소 오류 등)은 버린다 —
/// 안 버리면 "취소 오류 → 다시 켜기 → 또 취소" 고리에 빠져 한 번 알아들은 뒤 영영 먹는다.
var sessionId = 0

// ───────── 생 마이크 파형 기반 박수 두 번 감지 ─────────
var clapFloor: Double? = nil
var clapUp = false
var clapPeak = 0.0
var clapValley: Double? = nil
var clapFirstAt: TimeInterval? = nil
/// 짝이든 아니든 마지막으로 소리가 튄 시각 (앞자락이 조용했는지 따질 때 쓴다)
var clapLastBurstAt: TimeInterval? = nil
/// 지금 솟아 있는 소리가 시작된 시각
var clapUpSince: TimeInterval? = nil
/// 박수 한 번이 이보다 오래 이어지면 박수가 아니다 (말소리 "자-비-스" 는 600ms 이어진다)
let clapMaxBurst = 120.0
var clapMuteUntil: TimeInterval = 0
/// 두 박수 사이 최대 간격
let clapMaxGap = 800.0
/// 첫 박수 앞은 이만큼 조용해야 한다 (clapMaxGap 보다 길어야 반복음이 짝을 못 만든다).
/// 같은 간격으로 계속 울리는 소리(알림음·노래 박자·두드림)는 파형이 박수 두 번과 똑같다.
let clapLead = 900.0

// ───────── 로컬 Whisper 폴백용 말소리 구간 검출기 (16kHz 모노) ─────────
let targetRate = 16000.0
/// 말 시작 직전 첫 음절("자-")이 잘리지 않게 0.28초 분량을 늘 쥐고 있는 고리 버퍼
let preRollLimit = 4500
/// 최소 말 길이 (약 0.25초 — 박수 한 번 0.03초는 여기에 안 걸린다)
let minVoiceFrames = 4000
/// 최대 한 문장 길이 (8초)
let maxUtteranceFrames = 16000 * 8
/// 말 끝난 뒤 이만큼(약 0.62초 = 10000 샘플) 조용하면 문장을 끊어 보낸다
let silenceHangFrames = 10000

var preRoll: [Int16] = []
var utterance: [Int16] = []
var vadActive = false
var vadVoiceFrames = 0
var vadSilenceFrames = 0
var vadFloor = 0.006

// ───────── 애플 음성 인식용 앞자락 보관 ─────────
// 인식 묶음을 새로 열면 그 사이 들어온 소리가 통째로 사라져 "자비스" 가 "비" 로 들린다.
// 최근 1.5초치를 늘 쥐고 있다가 새 묶음에 먼저 부어 넣어 앞자락을 되살린다.
let speechPreRollSeconds = 1.5
var speechPreRoll: [AVAudioPCMBuffer] = []
var speechPreRollFrames = 0
let speechPreRollLock = NSLock()

/// 탭이 건네준 버퍼는 콜백이 끝나면 못 쓴다 — 복사해서 들고 있는다.
func copyBuffer(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    guard let copy = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength),
          let src = buffer.floatChannelData, let dst = copy.floatChannelData else { return nil }
    copy.frameLength = buffer.frameLength
    let channels = Int(buffer.format.channelCount)
    for c in 0..<channels {
        dst[c].update(from: src[c], count: Int(buffer.frameLength))
    }
    return copy
}

func rememberPreRoll(_ buffer: AVAudioPCMBuffer, sampleRate: Double) {
    guard let copy = copyBuffer(buffer) else { return }
    let limit = Int(sampleRate * speechPreRollSeconds)
    speechPreRollLock.lock()
    speechPreRoll.append(copy)
    speechPreRollFrames += Int(copy.frameLength)
    while speechPreRollFrames > limit, let first = speechPreRoll.first {
        speechPreRollFrames -= Int(first.frameLength)
        speechPreRoll.removeFirst()
    }
    speechPreRollLock.unlock()
}

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
}

func feedVad16k(_ buffer: AVAudioPCMBuffer, sampleRate: Double) {
    // Apple SFSpeechRecognizer 가 이미 켜져 있으면 중복으로 녹음 조각을 보내지 않는다.
    if speechArmed { return }
    guard let channel = buffer.floatChannelData?[0] else { return }
    let count = Int(buffer.frameLength)
    if count == 0 || sampleRate <= 0 { return }

    // 16kHz 로 선형 리샘플링하면서 에너지(RMS)를 잰다.
    let step = sampleRate / targetRate
    let outCount = max(1, Int(Double(count) / step))
    var chunk = [Int16](repeating: 0, count: outCount)
    var sumSq = 0.0
    for i in 0..<outCount {
        let pos = Double(i) * step
        let idx = min(count - 1, Int(pos))
        let s = max(-1.0, min(1.0, Double(channel[idx])))
        sumSq += s * s
        chunk[i] = Int16(s * 32767.0)
    }
    let rms = sqrt(sumSq / Double(outCount))

    if !vadActive {
        let rate = rms > vadFloor ? 0.02 : 0.2
        vadFloor = vadFloor + (rms - vadFloor) * rate
    }
    let threshold = max(0.012, vadFloor * 2.6 + 0.006)
    let speakingNow = rms > threshold

    if !vadActive {
        preRoll.append(contentsOf: chunk)
        if preRoll.count > preRollLimit {
            preRoll.removeFirst(preRoll.count - preRollLimit)
        }
        if speakingNow {
            vadActive = true
            vadVoiceFrames = outCount
            vadSilenceFrames = 0
            utterance = preRoll
            utterance.append(contentsOf: chunk)
            preRoll.removeAll(keepingCapacity: true)
            DispatchQueue.main.async {
                emit(["vad": "start"])
            }
        }
    } else {
        utterance.append(contentsOf: chunk)
        if speakingNow {
            vadVoiceFrames += outCount
            vadSilenceFrames = 0
        } else {
            vadSilenceFrames += outCount
        }

        if vadSilenceFrames >= silenceHangFrames || utterance.count >= maxUtteranceFrames {
            let captured = utterance
            let voiced = vadVoiceFrames
            utterance.removeAll(keepingCapacity: true)
            vadActive = false
            vadVoiceFrames = 0
            vadSilenceFrames = 0

            // 박수처럼 아주 짧게 튀고 끝난 소리는 음성 인식에 넘기지 않는다.
            if voiced >= minVoiceFrames {
                var le = captured.map { $0.littleEndian }
                let data = le.withUnsafeMutableBytes { Data($0) }
                let b64 = data.base64EncodedString()
                DispatchQueue.main.async {
                    emit(["pcm16k": b64])
                }
            }
        }
    }
}

func feedClapBuffer(_ buffer: AVAudioPCMBuffer) {
    guard let channel = buffer.floatChannelData?[0] else { return }
    let count = Int(buffer.frameLength)
    if count == 0 { return }

    var sum: Float = 0
    var peak: Float = 0
    for i in 0..<count {
        let s = channel[i]
        let a = s >= 0 ? s : -s
        if a > peak { peak = a }
        sum += s * s
    }
    let rms = sqrt(sum / Float(count))
    let energy = Double(max(rms, peak * 0.52))
    let level = min(100.0, max(0.0, (20.0 * log10(energy + 1e-6) + 70.0) * 1.4))
    let now = ProcessInfo.processInfo.systemUptime * 1000.0

    guard let prevFloor = clapFloor else {
        clapFloor = level
        return
    }
    let rate = level > prevFloor ? (clapUp ? 0.008 : 0.025) : 0.25
    let floor = prevFloor + (level - prevFloor) * rate
    clapFloor = floor
    // core/clap.ts 의 RISE(16)·LOUD(58) 와 같은 값 — 자판·문 소리에 앱이 꺼지지 않게 한다
    let high = level > floor + 16.0 && level > 58.0

    if now < clapMuteUntil {
        if high && !clapUp { clapLastBurstAt = now }
        clapUpSince = high ? (clapUp ? clapUpSince : now) : nil
        clapUp = high
        clapPeak = high ? level : 0
        clapValley = nil
        clapFirstAt = nil
        return
    }

    var doubled = false
    if !clapUp {
        if level < floor + 7.0 {
            clapValley = nil
        } else if let v = clapValley, level < v {
            clapValley = level
        }
        let rebounded = clapValley == nil || level >= (clapValley ?? 0) + 8.0
        if high && rebounded {
            clapUp = true
            clapPeak = level
            clapValley = nil
            clapUpSince = now
            let gap = clapFirstAt == nil ? -1.0 : now - (clapFirstAt ?? 0)
            if gap >= 85.0 && gap <= clapMaxGap {
                doubled = true
                clapFirstAt = nil
            } else if clapLastBurstAt == nil || now - (clapLastBurstAt ?? 0) > clapLead {
                clapFirstAt = now
            }
            // 앞이 조용하지 않았으면 첫 박수로 세지 않되, 이미 세 둔 첫 박수를 지우지도 않는다
            // (박수 한 번이 두 조각으로 잡혀도 두 번째를 놓치지 않게).
            clapLastBurstAt = now
        }
    } else {
        if level > clapPeak { clapPeak = level }
        if level < floor + 7.0 {
            clapUp = false
            clapPeak = 0
            clapValley = nil
        } else if level <= clapPeak - 14.0 {
            clapUp = false
            clapPeak = 0
            clapValley = level
        }
        if !clapUp {
            // 길게 이어진 소리는 박수가 아니다 — 세어 둔 첫 박수를 지운다
            if let since = clapUpSince, now - since > clapMaxBurst { clapFirstAt = nil }
            clapUpSince = nil
        }
    }

    if !doubled, let first = clapFirstAt, now - first > clapMaxGap {
        clapFirstAt = nil
        clapValley = nil
    }
    if doubled {
        clapMuteUntil = now + 1500.0
        DispatchQueue.main.async {
            emit(["clap": true])
        }
    }
}

func stopSession() {
    silenceTimer?.invalidate()
    silenceTimer = nil
    task?.cancel()
    task = nil
    request?.endAudio()
    request = nil
}

func commitCurrentAndRestart() {
    let text = lastPartial.trimmingCharacters(in: .whitespacesAndNewlines)
    if !text.isEmpty && text != committedText {
        committedText = text
        emit(["text": text, "final": true])
    }
    startSession()
}

func scheduleSilenceCommit() {
    silenceTimer?.invalidate()
    silenceTimer = Timer.scheduledTimer(withTimeInterval: silenceCommitSeconds, repeats: false) { _ in
        commitCurrentAndRestart()
    }
}

func startSession() {
    guard speechArmed, let recognizer, recognizer.isAvailable else {
        return
    }
    stopSession()
    lastPartial = ""
    // committedText 는 지우지 않는다 — 앞자락을 다시 들려주므로, 방금 알아들은 말을
    // 새 묶음이 또 알아들어 두 번 보내는 것을 막는다.
    sessionStartedAt = Date()

    let fresh = SFSpeechAudioBufferRecognitionRequest()
    fresh.shouldReportPartialResults = true
    if recognizer.supportsOnDeviceRecognition {
        fresh.requiresOnDeviceRecognition = true
    }
    request = fresh
    // 묶음을 여는 사이 흘러간 소리부터 들려준다 (말 첫머리가 잘리지 않게)
    speechPreRollLock.lock()
    let warm = speechPreRoll
    speechPreRollLock.unlock()
    for buffer in warm { fresh.append(buffer) }
    sessionId += 1
    let myId = sessionId

    task = recognizer.recognitionTask(with: fresh) { result, error in
        DispatchQueue.main.async {
            guard myId == sessionId else { return }
            if let result {
                let said = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                if !said.isEmpty {
                    if said != lastPartial {
                        speechFailures = 0
                        lastPartial = said
                        emit(["text": said, "final": false])
                        scheduleSilenceCommit()
                    }
                    if result.isFinal {
                        silenceTimer?.invalidate()
                        if said != committedText {
                            committedText = said
                            emit(["text": said, "final": true])
                        }
                        startSession()
                        return
                    }
                }
            }
            if let error {
                let leftover = lastPartial.trimmingCharacters(in: .whitespacesAndNewlines)
                if !leftover.isEmpty && leftover != committedText {
                    committedText = leftover
                    emit(["text": leftover, "final": true])
                }
                if leftover.isEmpty {
                    speechFailures += 1
                } else {
                    speechFailures = 0
                }
                // 맥 받아쓰기(Dictation)가 꺼져 있으면 애플 음성 인식은 한 마디도 못 알아듣는다.
                // 그대로 두면 귀가 먹은 채로 돌므로, 로컬 Whisper 로 귀를 넘긴다.
                let ns = error as NSError
                let disabled = ns.domain == "kLSRErrorDomain" && (ns.code == 201 || ns.code == 203)
                if disabled || speechFailures >= 3 {
                    emit(["error": "speech-off:\(ns.domain):\(ns.code)", "fallback": "whisper"])
                    speechArmed = false
                    stopSession()
                    return
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                    startSession()
                }
            }
        }
    }
}

func startEngine() {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    let rate = format.sampleRate
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
        request?.append(buffer)
        rememberPreRoll(buffer, sampleRate: rate)
        feedClapBuffer(buffer)
        feedVad16k(buffer, sampleRate: rate)
    }
    engine.prepare()
    do {
        try engine.start()
        emit(["mic": "ready"])
    } catch {
        emit(["error": "mic:\(error.localizedDescription)"])
        exit(1)
    }
}

Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { _ in
    guard speechArmed else { return }
    // 인식기가 잠깐 없어서 묶음을 못 연 경우엔 바로 다시 켠다 (예전엔 50초를 기다렸다)
    if task == nil {
        startSession()
        return
    }
    if lastPartial.isEmpty && Date().timeIntervalSince(sessionStartedAt) >= sessionSeconds {
        startSession()
    }
}

AVCaptureDevice.requestAccess(for: .audio) { granted in
    DispatchQueue.main.async {
        guard granted else {
            emit(["error": "mic-denied"])
            exit(1)
        }
        startEngine()

        // 이미 Apple 음성 인식이 승인된 상태일 때만 바로 켜고, 미결이면 로컬 Whisper 폴백이 즉시 일한다.
        if SFSpeechRecognizer.authorizationStatus() == .authorized {
            recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR"))
            if recognizer != nil {
                speechArmed = true
                startSession()
                emit(["ready": true])
            }
        } else {
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async {
                    guard status == .authorized else { return }
                    recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR"))
                    guard recognizer != nil else { return }
                    speechArmed = true
                    startSession()
                    emit(["ready": true])
                }
            }
        }
    }
}

RunLoop.main.run()
