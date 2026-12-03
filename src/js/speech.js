/**
 * Speech recognition seam for Voice mode.
 *
 * Native build: @capacitor-community/speech-recognition (SFSpeechRecognizer).
 * Web build:    the Web Speech API, where the browser exposes it.
 *
 * The app has no bundler, so the native plugin is reached through the
 * Capacitor bridge rather than a bare ES import.
 */

/** True when the native speech plugin is registered. */
export function hasNativeSpeech() {
  return typeof window.Capacitor?.Plugins?.SpeechRecognition?.available === 'function';
}

/** True when the browser exposes the Web Speech API. */
export function hasWebSpeech() {
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/** True when any recognizer is usable in this runtime. */
export function hasSpeech() {
  return hasNativeSpeech() || hasWebSpeech();
}

/** Shown when no recognizer is available. */
export const UNSUPPORTED_MESSAGE =
  'Voice input is not available on this device. Use Keyboard, Notes or Swami Mode instead.';

/**
 * Creates a recognizer.
 *
 * @param {object} options
 * @param {string} [options.language] BCP-47 language tag.
 * @param {(text: string) => void} options.onResult Called with the transcript.
 * @param {() => void} [options.onEnd] Called when listening stops.
 * @param {(message: string) => void} [options.onError] Called on failure.
 * @returns {{ start: () => Promise<void>, stop: () => Promise<void>, destroy: () => Promise<void> }}
 */
export function createRecognizer({ language = 'en-US', onResult, onEnd, onError } = {}) {
  if (hasNativeSpeech()) return nativeRecognizer({ language, onResult, onEnd, onError });
  if (hasWebSpeech()) return webRecognizer({ language, onResult, onEnd, onError });
  throw new Error(UNSUPPORTED_MESSAGE);
}

function nativeRecognizer({ language, onResult, onEnd, onError }) {
  const plugin = window.Capacitor.Plugins.SpeechRecognition;
  let resultHandle = null;
  let stateHandle = null;
  let started = false;

  async function attachListeners() {
    if (!resultHandle) {
      resultHandle = await plugin.addListener('partialResults', (data) => {
        const text = (data?.matches || [])[0] || '';
        if (text) onResult?.(text);
      });
    }
    if (!stateHandle) {
      stateHandle = await plugin.addListener('listeningState', (data) => {
        if (data?.status === 'stopped' && started) {
          started = false;
          onEnd?.();
        }
      });
    }
  }

  async function start() {
    const availability = await plugin.available();
    if (!availability?.available) {
      throw new Error('Speech recognition is not available on this device.');
    }

    let permission = await plugin.checkPermissions();
    if (permission?.speechRecognition !== 'granted') {
      permission = await plugin.requestPermissions();
    }
    if (permission?.speechRecognition !== 'granted') {
      throw new Error('Microphone and speech recognition permission are required.');
    }

    await attachListeners();
    // Mark listening before start resolves: the native layer can emit a final
    // result and a 'stopped' state while the start promise is still settling.
    started = true;
    try {
      await plugin.start({ language, partialResults: true, popup: false });
    } catch (err) {
      started = false;
      throw err;
    }
  }

  async function stop() {
    try { await plugin.stop(); } catch (_) {}
    if (started) {
      started = false;
      onEnd?.();
    }
  }

  async function destroy() {
    await stop();
    try { await resultHandle?.remove(); } catch (_) {}
    try { await stateHandle?.remove(); } catch (_) {}
    resultHandle = null;
    stateHandle = null;
  }

  return { start, stop, destroy };
}

function webRecognizer({ language, onResult, onEnd, onError }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;

  async function start() {
    rec = new SR();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = language;
    rec.onresult = (event) => {
      let text = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        text += event.results[i][0].transcript;
      }
      if (text) onResult?.(text);
    };
    rec.onerror = (event) => {
      onError?.(event?.error === 'not-allowed'
        ? 'Microphone permission was denied.'
        : 'Voice input unavailable.');
    };
    rec.onend = () => { rec = null; onEnd?.(); };
    rec.start();
  }

  async function stop() {
    try { rec?.stop(); } catch (_) {}
  }

  async function destroy() {
    try { rec?.abort?.(); } catch (_) {}
    rec = null;
  }

  return { start, stop, destroy };
}
