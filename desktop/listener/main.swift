// 맥 자체 음성 인식으로 한국어를 계속 듣고, 알아들은 말을 한 줄씩 내보낸다.
// 크롬 밖(일렉트론)에서는 웹 음성 인식이 안 돼서 이 작은 프로그램이 대신 듣는다.
// 내보내는 형식: {"text":"...","final":true}
import AVFoundation
import Foundation
import Speech

/// 한 번의 인식 세션이 너무 길면 애플이 끊으므로, 주기적으로 새로 시작한다.
let sessionSeconds = 50.0

let engine = AVAudioEngine()
var recognizer: SFSpeechRecognizer?
var request: SFSpeechAudioBufferRecognitionRequest?
var task: SFSpeechRecognitionTask?
var lastSent = ""

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
}

func stopSession() {
    task?.cancel()
    task = nil
    request?.endAudio()
    request = nil
}

func startSession() {
    guard let recognizer, recognizer.isAvailable else {
        emit(["error": "unavailable"])
        return
    }
    stopSession()
    lastSent = ""

    let fresh = SFSpeechAudioBufferRecognitionRequest()
    fresh.shouldReportPartialResults = true
    // 인터넷 없이 기기 안에서만 알아듣게 한다 (가능한 기기에서).
    if recognizer.supportsOnDeviceRecognition {
        fresh.requiresOnDeviceRecognition = true
    }
    request = fresh

    task = recognizer.recognitionTask(with: fresh) { result, error in
        if let result {
            let said = result.bestTranscription.formattedString
            if !said.isEmpty && said != lastSent {
                lastSent = said
                emit(["text": said, "final": result.isFinal])
            }
            if result.isFinal { startSession() }
        }
        if error != nil { startSession() }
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

        Timer.scheduledTimer(withTimeInterval: sessionSeconds, repeats: true) { _ in
            startSession()
        }
    }
}

RunLoop.main.run()
