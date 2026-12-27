(function () {
  /**
   * Browser Web Speech API recognition adapter.
   * Encapsulates SpeechRecognition / webkitSpeechRecognition behind a replaceable provider interface.
   */
  class BrowserSpeechRecognitionProvider {
    constructor() {
      this._recognition = null;
    }

    isSupported() {
      return Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition);
    }

    getActiveLang(locale) {
      return ({ en: "en-IN", hi: "hi-IN", "hi-Latn": "hi-IN", bn: "bn-IN", ta: "ta-IN", te: "te-IN", mr: "mr-IN", gu: "gu-IN" })[locale] || "en-IN";
    }

    start({ lang, onStart, onResult, onError, onEnd }) {
      const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
      if (!Recognition) {
        onError?.("unsupported");
        return;
      }
      this.abort();

      const instance = new Recognition();
      this._recognition = instance;
      instance.lang = lang || "en-IN";
      instance.continuous = false;
      instance.interimResults = false;
      instance.maxAlternatives = 1;

      instance.onstart = () => onStart?.();

      instance.onresult = (event) => {
        const alt = event.results?.[0]?.[0];
        const transcript = alt?.transcript?.trim() ?? "";
        const confidence = typeof alt?.confidence === "number" ? alt.confidence : null;
        if (!transcript) {
          onError?.("no-speech");
          return;
        }
        onResult?.({ transcript, confidence });
      };

      instance.onerror = (event) => {
        const code = event?.error;
        if (code === "not-allowed" || code === "service-not-allowed") {
          onError?.("permission-denied");
        } else if (code === "audio-capture") {
          onError?.("no-microphone");
        } else if (code === "network") {
          onError?.("network");
        } else if (code === "no-speech") {
          onError?.("no-speech");
        } else {
          onError?.("error");
        }
      };

      instance.onend = () => {
        this._recognition = null;
        onEnd?.();
      };

      try {
        instance.start();
      } catch {
        this._recognition = null;
        onError?.("error");
        onEnd?.();
      }
    }

    stop() {
      this._recognition?.stop();
    }

    abort() {
      if (this._recognition) {
        this._recognition.abort();
        this._recognition = null;
      }
    }
  }

  /**
   * Browser Web Speech Synthesis adapter.
   * Encapsulates speechSynthesis and voice selection behind a replaceable provider interface.
   * Phase 3 will support Hindi-capable cloud/neural speech providers with user consent.
   */
  class BrowserTextToSpeechProvider {
    isSupported() {
      return "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
    }

    getVoices() {
      if (!this.isSupported()) return [];
      return window.speechSynthesis.getVoices() || [];
    }

    onVoicesChanged(callback) {
      if (!this.isSupported()) return;
      window.speechSynthesis.addEventListener?.("voiceschanged", callback);
    }

    _pickVoice(voices, lang, preferredUri) {
      if (!voices.length) return null;
      const lowerLang = lang.toLowerCase();
      return (
        (preferredUri && voices.find((v) => v.voiceURI === preferredUri && v.lang.toLowerCase().startsWith(lowerLang.slice(0, 2)))) ||
        voices.find((v) => v.lang.toLowerCase() === lowerLang) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(lowerLang.slice(0, 2))) ||
        null
      );
    }

    getActiveLang(locale, voices = this.getVoices()) {
      if (["bn", "ta", "te", "mr", "gu"].includes(locale)) return ({ bn: "bn-IN", ta: "ta-IN", te: "te-IN", mr: "mr-IN", gu: "gu-IN" })[locale];
      if (locale === "hi") return "hi-IN";
      if (locale === "en") return "en-IN";
      // Hinglish is displayed in Latin script; an Indian English voice is the best local fallback.
      return "en-IN";
    }

    speak({ text, locale, rate = 0.9, voiceIds = {}, onStart, onEnd, onError }) {
      if (!this.isSupported()) {
        onError?.("unsupported");
        return;
      }
      const input = String(text || "").trim();
      if (!input) return;

      this.cancel();

      const voices = this.getVoices();
      const targetLang = this.getActiveLang(locale, voices);
      const preferredUri = targetLang === "hi-IN" ? voiceIds.hi : voiceIds.en;

      const utterance = new SpeechSynthesisUtterance(input);
      utterance.lang = targetLang;
      utterance.rate = Number(rate) || 0.9;
      utterance.voice = this._pickVoice(voices, targetLang, preferredUri);
      utterance.onstart = () => onStart?.();
      utterance.onend = () => onEnd?.();
      utterance.onerror = () => {
        onError?.("tts-error");
        onEnd?.();
      };

      window.speechSynthesis.speak(utterance);
    }

    pause() {
      if ("speechSynthesis" in window && window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
        window.speechSynthesis.pause();
        return true;
      }
      return false;
    }

    resume() {
      if ("speechSynthesis" in window && window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
        return true;
      }
      return false;
    }

    isPaused() {
      return "speechSynthesis" in window && Boolean(window.speechSynthesis.paused);
    }

    cancel() {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    }
  }

  /**
   * Local plain-language question explanation provider.
   * Can be replaced in later phases with an approved, consented explanation service.
   */
  class LocalQuestionExplanationProvider {
    explain({ fieldKey, locale, catalog, fallback }) {
      const text = catalog?.[locale]?.[fieldKey] ?? catalog?.en?.[fieldKey] ?? null;
      return {
        available: Boolean(text),
        text: text || fallback
      };
    }
  }

  window.SpeakFormSpeechProviders = {
    BrowserSpeechRecognitionProvider,
    BrowserTextToSpeechProvider,
    LocalQuestionExplanationProvider
  };
})();
