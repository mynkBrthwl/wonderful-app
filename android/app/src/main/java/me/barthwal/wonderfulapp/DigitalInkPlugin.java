package me.barthwal.wonderfulapp;

import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.vision.digitalink.DigitalInkRecognition;
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModel;
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModelIdentifier;
import com.google.mlkit.vision.digitalink.DigitalInkRecognizer;
import com.google.mlkit.vision.digitalink.DigitalInkRecognizerOptions;
import com.google.mlkit.vision.digitalink.Ink;
import com.google.mlkit.vision.digitalink.RecognitionCandidate;
import com.google.mlkit.vision.digitalink.RecognitionContext;
import com.google.mlkit.vision.digitalink.RecognitionResult;
import com.google.mlkit.vision.digitalink.WritingArea;

import java.util.ArrayList;
import java.util.List;

import org.json.JSONArray;

/**
 * ML Kit Digital Ink bridge for the black-screen input.
 *
 * The reference app recognises hand-drawn characters with ML Kit's
 * `DigitalInkRecognizer`, not a hand-written template matcher.  The web build
 * cannot ship the ML Kit runtime, so this plugin exposes the same recogniser
 * to the Capacitor/Android shell:
 *
 *   prepare()              → downloads/loads the en-US model, { ready }
 *   recognize({ strokes }) → { candidates: [{ text }] }
 *
 * `strokes` is an array of strokes, each an array of [x, y, t] triples in CSS
 * pixels and milliseconds.  Timing is required by ML Kit: it is what lets the
 * model separate a fast flick from a slow curve.
 *
 * The JS layer (`src/js/digital-ink.js`) falls back to the template matcher
 * whenever the plugin is missing, the model cannot be downloaded, or the
 * bridge is running on the web/iOS build.
 */
@CapacitorPlugin(name = "DigitalInk")
public class DigitalInkPlugin extends Plugin {

    private static final String TAG = "DigitalInk";
    private static final String LANGUAGE_TAG = "en-US";

    private DigitalInkRecognitionModel model;
    private DigitalInkRecognizer recognizer;
    private boolean loading;
    private final List<Runnable> waiting = new ArrayList<>();
    private final List<Runnable> failures = new ArrayList<>();
    private String lastError;

    @PluginMethod
    public void prepare(PluginCall call) {
        ensureModel(call, false);
    }

    @PluginMethod
    public void recognize(PluginCall call) {
        ensureModel(call, true);
    }

    /**
     * Loads the recogniser once.  Subsequent calls share the same download.
     * When `recognize` triggers the load, the call is queued until the model
     * is ready instead of failing the first character the user draws.
     */
    private void ensureModel(final PluginCall call, final boolean thenRecognize) {
        if (recognizer != null) {
            if (thenRecognize) recognizeNow(call);
            else resolveReady(call);
            return;
        }

        Runnable onReady = () -> {
            if (thenRecognize) recognizeNow(call);
            else resolveReady(call);
        };
        Runnable onFail = () -> reject(call, lastError == null
                ? "Digital ink model unavailable"
                : lastError);

        if (loading) {
            waiting.add(onReady);
            failures.add(onFail);
            return;
        }

        loading = true;
        waiting.add(onReady);
        failures.add(onFail);

        try {
            DigitalInkRecognitionModelIdentifier id =
                    DigitalInkRecognitionModelIdentifier.fromLanguageTag(LANGUAGE_TAG);
            if (id == null) {
                finishFailure("English model unavailable");
                return;
            }
            model = DigitalInkRecognitionModel.builder(id).build();
            RemoteModelManager.getInstance().isModelDownloaded(model)
                    .addOnCompleteListener(task -> {
                        if (task.isSuccessful() && Boolean.TRUE.equals(task.getResult())) {
                            finishModel();
                        } else {
                            downloadModel();
                        }
                    });
        } catch (Exception e) {
            finishFailure("Digital ink unavailable: " + e.getMessage());
        }
    }

    private void downloadModel() {
        try {
            DownloadConditions conditions = new DownloadConditions.Builder().build();
            RemoteModelManager.getInstance().download(model, conditions)
                    .addOnCompleteListener(task -> {
                        if (task.isSuccessful()) finishModel();
                        else finishFailure("Model download failed: "
                                + (task.getException() == null
                                    ? "unknown error"
                                    : task.getException().getMessage()));
                    });
        } catch (Exception e) {
            finishFailure("Model download failed: " + e.getMessage());
        }
    }

    private void finishModel() {
        try {
            recognizer = DigitalInkRecognition.getClient(
                    DigitalInkRecognizerOptions.builder(model).build());
            loading = false;
            lastError = null;
            List<Runnable> ready = new ArrayList<>(waiting);
            waiting.clear();
            failures.clear();
            for (Runnable r : ready) r.run();
        } catch (Exception e) {
            finishFailure("Recogniser unavailable: " + e.getMessage());
        }
    }

    private void finishFailure(String message) {
        Log.w(TAG, message == null ? "failure" : message);
        loading = false;
        lastError = message;
        List<Runnable> failed = new ArrayList<>(failures);
        waiting.clear();
        failures.clear();
        for (Runnable r : failed) r.run();
    }

    private void resolveReady(PluginCall call) {
        JSObject out = new JSObject();
        out.put("ready", true);
        out.put("language", LANGUAGE_TAG);
        ui(() -> call.resolve(out));
    }

    private void recognizeNow(PluginCall call) {
        Ink ink;
        try {
            ink = buildInk(call.getArray("strokes"));
        } catch (Exception e) {
            ui(() -> call.reject("Bad stroke data: " + e.getMessage()));
            return;
        }
        if (ink == null) {
            ui(() -> call.reject("No strokes"));
            return;
        }

        // Pre-context (text already written) and the writing area are ML
        // Kit's main accuracy levers: they resolve u/n, l/1 and word breaks.
        RecognitionContext context = null;
        try {
            String pre = call.getString("preContext", "");
            Double w = call.getDouble("writingWidth");
            Double h = call.getDouble("writingHeight");
            if ((pre != null && !pre.isEmpty()) ||
                    (w != null && h != null && w > 0 && h > 0)) {
                RecognitionContext.Builder b = RecognitionContext.builder();
                if (pre != null && !pre.isEmpty()) {
                    b.setPreContext(pre.length() > 20
                            ? pre.substring(pre.length() - 20) : pre);
                }
                if (w != null && h != null && w > 0 && h > 0) {
                    b.setWritingArea(new WritingArea(w.floatValue(), h.floatValue()));
                }
                context = b.build();
            }
        } catch (Exception ignored) {
            context = null;
        }

        com.google.android.gms.tasks.Task<RecognitionResult> task = context == null
                ? recognizer.recognize(ink)
                : recognizer.recognize(ink, context);
        task.addOnSuccessListener(result -> onRecognized(result, call))
                .addOnFailureListener(e -> ui(() -> call.reject(
                        "Recognition failed: " + e.getMessage())));
    }

    private Ink buildInk(JSArray strokes) throws Exception {
        if (strokes == null || strokes.length() == 0) return null;
        Ink.Builder ink = new Ink.Builder();
        for (int i = 0; i < strokes.length(); i++) {
            JSONArray stroke = strokes.getJSONArray(i);
            if (stroke == null || stroke.length() == 0) continue;
            Ink.Stroke.Builder sb = Ink.Stroke.builder();
            for (int j = 0; j < stroke.length(); j++) {
                JSONArray point = stroke.getJSONArray(j);
                float x = (float) point.getDouble(0);
                float y = (float) point.getDouble(1);
                long t = point.length() > 2
                        ? (long) point.getDouble(2)
                        : (long) j;
                sb.addPoint(Ink.Point.create(x, y, t));
            }
            ink.addStroke(sb.build());
        }
        return ink.isEmpty() ? null : ink.build();
    }

    private void onRecognized(RecognitionResult result, PluginCall call) {
        JSArray candidates = new JSArray();
        List<RecognitionCandidate> list = result.getCandidates();
        if (list != null) {
            for (RecognitionCandidate candidate : list) {
                if (candidate.getText() == null) continue;
                JSObject o = new JSObject();
                o.put("text", candidate.getText());
                candidates.put(o);
            }
        }
        JSObject out = new JSObject();
        out.put("candidates", candidates);
        ui(() -> call.resolve(out));
    }

    private void ui(Runnable action) {
        if (getActivity() != null) getActivity().runOnUiThread(action);
        else action.run();
    }

    private void reject(PluginCall call, String message) {
        ui(() -> call.reject(message));
    }

    @Override
    protected void handleOnDestroy() {
        try { if (recognizer != null) recognizer.close(); } catch (Exception ignored) {}
        recognizer = null;
        super.handleOnDestroy();
    }
}
