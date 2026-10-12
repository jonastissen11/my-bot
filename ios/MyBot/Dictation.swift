import AVFoundation
import Speech

/// Diktieren mit Apples Spracherkennung direkt auf dem iPhone: Der Text erscheint schon beim Sprechen im Eingabefeld.
/// iOS fragt nur beim allerersten Mal nach Mikrofon und Spracherkennung.
@MainActor
final class Dictation: ObservableObject {
    @Published private(set) var isRecording = false
    @Published var error: String?

    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "de-DE"))
    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?

    func toggle(onText: @escaping (String) -> Void) {
        if isRecording { stop() } else { Task { await start(onText: onText) } }
    }

    func start(onText: @escaping (String) -> Void) async {
        error = nil
        guard await Self.speechAllowed(), await AVAudioApplication.requestRecordPermission() else {
            error = "Diktieren braucht Mikrofon und Spracherkennung. Erlaube beides in den iPhone-Einstellungen unter My Bot."
            return
        }
        guard let recognizer, recognizer.isAvailable else {
            error = "Die Spracherkennung ist gerade nicht verfügbar."
            return
        }
        do {
            let audio = AVAudioSession.sharedInstance()
            try audio.setCategory(.record, mode: .measurement, options: .duckOthers)
            try audio.setActive(true, options: .notifyOthersOnDeactivation)

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            request.addsPunctuation = true
            self.request = request

            let input = engine.inputNode
            input.removeTap(onBus: 0)
            input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0), block: Self.tap(request))
            engine.prepare()
            try engine.start()
            isRecording = true

            task = recognizer.recognitionTask(with: request, resultHandler: Self.handler { [weak self] text, finished in
                if let text { onText(text) }
                if finished { self?.stop() }
            })
        } catch {
            self.error = "Mikrofon nicht verfügbar: \(error.localizedDescription)"
            stop()
        }
    }

    func stop() {
        guard isRecording || request != nil else { return }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        request?.endAudio()
        request = nil
        task = nil
        isRecording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // Diese Rückrufe kommen nicht auf dem Haupt-Thread an, deshalb außerhalb der Klasse gebaut.
    private nonisolated static func tap(_ request: SFSpeechAudioBufferRecognitionRequest) -> AVAudioNodeTapBlock {
        { buffer, _ in request.append(buffer) }
    }

    private nonisolated static func handler(_ update: @escaping @MainActor (String?, Bool) -> Void) -> (SFSpeechRecognitionResult?, Error?) -> Void {
        { result, error in
            let text = result?.bestTranscription.formattedString
            let finished = error != nil || result?.isFinal == true
            Task { @MainActor in update(text, finished) }
        }
    }

    private nonisolated static func speechAllowed() async -> Bool {
        await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { status in continuation.resume(returning: status == .authorized) }
        }
    }
}
