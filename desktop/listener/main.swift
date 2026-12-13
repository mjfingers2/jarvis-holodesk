// 맥 자체 음성 인식으로 한국어를 계속 듣고, 알아들은 말을 한 줄씩 내보낸다.
// 크롬 밖(일렉트론)에서는 웹 음성 인식이 안 돼서 이 작은 프로그램이 대신 듣는다.
// 내보내는 형식: {"text":"...","final":true}
import AVFoundation
import Foundation
import Speech

/// 한 번의 인식 세션이 너무 길면 애플이 끊으므로, 조용할 때 주기적으로 새로 시작한다.
let sessionSeconds = 50.0
/// 말을 멈추고 이 시간(초) 동안 새 글자가 없으면 한 문장이 끝난 것으로 보고 바로 전달한다.
let silenceCommitSeconds = 0.95

let engine = AVAudioEngine()
var recognizer: SFSpeechRecognizer?
var request: SFSpeechAudioBufferRecognitionRequest?
var task: SFSpeechRecognitionTask?
var lastPartial = ""
var committedText = ""
var silenceTimer: Timer?
var sessionStartedAt = Date()

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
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
    guard let recognizer, recognizer.isAvailable else {
        emit(["error": "unavailable"])
        return
    }
    stopSession()
    lastPartial = ""
    committedText = ""
    sessionStartedAt = Date()

    let fresh = SFSpeechAudioBufferRecognitionRequest()
    fresh.shouldReportPartialResults = true
    if recognizer.supportsOnDeviceRecognition {
        fresh.requiresOnDeviceRecognition = true
    }
    request = fresh

    task = recognizer.recognitionTask(with: fresh) { result, error in
        if let result {
            let said = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
            if !said.isEmpty {
                if said != lastPartial {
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
        if error != nil {
            let leftover = lastPartial.trimmingCharacters(in: .whitespacesAndNewlines)
            if !leftover.isEmpty && leftover != committedText {
                committedText = leftover
                emit(["text": leftover, "final": true])
            }
            startSession()
        }
    }
}

func startEngine() {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 2048, format: format) { buffer, _ in
        request?.append(buffer)
    }
    engine.prepare()
    do {
        try engine.start()
    } catch {
        emit(["error": "mic:\(error.localizedDescription)"])
        exit(1)
    }
}

SFSpeechRecognizer.requestAuthorization { status in
    DispatchQueue.main.async {
        guard status == .authorized else {
            emit(["error": "speech-denied"])
            exit(1)
        }
        recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR"))
        guard recognizer != nil else {
            emit(["error": "no-korean"])
            exit(1)
        }
        startEngine()
        startSession()
        emit(["ready": true])

        Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { _ in
            // 말을 하는 도중이 아닐 때만 50초마다 세션을 새로 고친다.
            if lastPartial.isEmpty && Date().timeIntervalSince(sessionStartedAt) >= sessionSeconds {
                startSession()
            }
        }
    }
}

RunLoop.main.run()
