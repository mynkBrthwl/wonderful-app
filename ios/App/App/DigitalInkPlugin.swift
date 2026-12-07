import Foundation
import Capacitor
import MLKitCommon
import MLKitDigitalInkRecognition

/**
 ML Kit Digital Ink bridge for the black-screen input.

 The reference app recognises hand-drawn characters with ML Kit's
 `DigitalInkRecognizer`, and ML Kit ships that API on both Android and iOS.
 This is the iOS half of the same bridge (`DigitalInkPlugin.java` is the
 Android half):

   prepare()   → downloads/loads the en-US model, { ready, language }
   recognize() → { candidates: [{ text }] }

 `strokes` is an array of strokes, each an array of `[x, y, t]` triples.  The
 timestamp is what lets the model tell a fast flick from a slow curve, and it
 is also what the reference implementation records from the touch events.

 Optional `preContext` (the text already written, ≤20 chars) and
 `writingWidth` / `writingHeight` (the size of the writing area) are passed
 as a `DigitalInkRecognitionContext`.  Pre-context is the single biggest
 accuracy win ML Kit describes: it resolves u/n and turns the next word into
 " word" with a leading space.
 */
@objc(DigitalInkPlugin)
public class DigitalInkPlugin: CAPPlugin, CAPBridgedPlugin {

    public let identifier = "DigitalInkPlugin"
    public let jsName = "DigitalInk"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recognize", returnType: CAPPluginReturnPromise)
    ]

    private static let languageTag = "en-US"

    private var model: DigitalInkRecognitionModel?
    private var recognizer: DigitalInkRecognizer?
    private var loading = false
    private var ready = false
    private var lastError: Error?
    private var waiters: [(Error?) -> Void] = []

    // MARK: - Plugin methods

    @objc public func prepare(_ call: CAPPluginCall) {
        ensureModel { error in
            if let error = error {
                call.reject("Digital ink model unavailable: \(error.localizedDescription)")
            } else {
                call.resolve(["ready": true, "language": DigitalInkPlugin.languageTag])
            }
        }
    }

    @objc public func recognize(_ call: CAPPluginCall) {
        guard let rawStrokes = call.getArray("strokes") else {
            call.reject("No strokes")
            return
        }
        let strokes = DigitalInkPlugin.buildStrokes(rawStrokes)
        guard !strokes.isEmpty else {
            call.reject("No strokes")
            return
        }

        let ink = Ink(strokes: strokes)
        let preContext = call.getString("preContext") ?? ""
        let width = call.getDouble("writingWidth") ?? 0
        let height = call.getDouble("writingHeight") ?? 0

        ensureModel { [weak self] error in
            guard let self = self else { return }
            if let error = error {
                call.reject("Digital ink unavailable: \(error.localizedDescription)")
                return
            }
            guard let recognizer = self.recognizer else {
                call.reject("Digital ink unavailable")
                return
            }

            let completion: (DigitalInkRecognitionResult?, Error?) -> Void = { result, error in
                if let error = error {
                    call.reject("Recognition failed: \(error.localizedDescription)")
                    return
                }
                let candidates = (result?.candidates ?? []).map { ["text": $0.text] }
                call.resolve(["candidates": candidates])
            }

            if width > 0, height > 0 {
                let area = WritingArea(width: Float(width), height: Float(height))
                let context = DigitalInkRecognitionContext(
                    preContext: preContext, writingArea: area)
                recognizer.recognize(ink: ink, context: context, completion: completion)
            } else {
                recognizer.recognize(ink: ink, completion: completion)
            }
        }
    }

    // MARK: - Model loading

    /// Shared, one-shot model load.  Every caller is answered exactly once.
    private func ensureModel(_ completion: @escaping (Error?) -> Void) {
        if ready, recognizer != nil {
            completion(nil)
            return
        }
        if let lastError = lastError {
            // A failed download is retried on the next call rather than
            // wedging the black screen until the app restarts.
            self.lastError = nil
            self.loading = false
        }
        waiters.append(completion)
        if loading { return }
        loading = true

        let identifier: DigitalInkRecognitionModelIdentifier?
        do {
            identifier = try DigitalInkRecognitionModelIdentifier
                .from(languageTag: DigitalInkPlugin.languageTag)
        } catch {
            finish(error: DigitalInkPlugin.failure(
                "English model unavailable: \((error as NSError).localizedDescription)"))
            return
        }
        guard let identifier = identifier else {
            finish(error: DigitalInkPlugin.failure("English model unavailable"))
            return
        }
        let model = DigitalInkRecognitionModel(modelIdentifier: identifier)
        self.model = model

        let manager = ModelManager.modelManager()
        if manager.isModelDownloaded(model) {
            buildRecognizer()
            return
        }
        let conditions = ModelDownloadConditions(allowsCellularAccess: true,
                                                allowsBackgroundDownloading: false)
        manager.download(model, conditions: conditions)
        pollDownload(manager: manager, model: model, attempts: 0)
    }

    /// The iOS API reports download completion through a notification; a
    /// short poll is simpler, cannot miss the event, and needs no observer
    /// teardown.
    private func pollDownload(manager: ModelManager,
                              model: DigitalInkRecognitionModel,
                              attempts: Int) {
        if manager.isModelDownloaded(model) {
            buildRecognizer()
            return
        }
        guard attempts < 240 else {   // 240 × 0.5 s = 2 minutes
            finish(error: DigitalInkPlugin.failure("Model download timed out"))
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self = self, self.loading else { return }
            self.pollDownload(manager: manager, model: model, attempts: attempts + 1)
        }
    }

    private func buildRecognizer() {
        guard let model = model else {
            finish(error: DigitalInkPlugin.failure("Model unavailable"))
            return
        }
        let options = DigitalInkRecognizerOptions(model: model)
        recognizer = DigitalInkRecognizer.digitalInkRecognizer(options: options)
        finish(error: nil)
    }

    private func finish(error: Error?) {
        loading = false
        ready = error == nil && recognizer != nil
        lastError = error
        let pending = waiters
        waiters.removeAll()
        DispatchQueue.main.async {
            for waiter in pending { waiter(error) }
        }
    }

    private static func failure(_ message: String) -> Error {
        NSError(domain: "DigitalInk", code: 1,
                userInfo: [NSLocalizedDescriptionKey: message])
    }

    // MARK: - Ink building

    private static func buildStrokes(_ raw: JSArray) -> [Stroke] {
        var strokes: [Stroke] = []
        for item in raw {
            guard let points = item as? [Any] else { continue }
            var strokePoints: [StrokePoint] = []
            for point in points {
                guard let triple = point as? [Any], triple.count >= 2,
                      let x = number(triple[0]), let y = number(triple[1]) else { continue }
                let t = triple.count > 2 ? (number(triple[2]) ?? 0) : 0
                strokePoints.append(StrokePoint(x: Float(x), y: Float(y), t: Int(t)))
            }
            if !strokePoints.isEmpty {
                strokes.append(Stroke(points: strokePoints))
            }
        }
        return strokes
    }

    private static func number(_ value: Any) -> Double? {
        if let n = value as? NSNumber { return n.doubleValue }
        if let d = value as? Double { return d }
        if let i = value as? Int { return Double(i) }
        if let s = value as? String { return Double(s) }
        return nil
    }
}
