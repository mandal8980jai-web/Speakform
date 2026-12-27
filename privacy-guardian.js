(function () {
  const CONSENT_PURPOSES = [
    "mic",
    "tts",
    "aiFormAnalysis",
    "aiNormalization",
    "aiExplanation",
    "aiVerification"
  ];

  class PrivacyGuardian {
    constructor() {
      this._consents = new Map();
      this.reset();
    }

    reset() {
      for (const purpose of CONSENT_PURPOSES) {
        this._consents.set(purpose, false);
      }
    }

    hasConsent(purpose) {
      return Boolean(this._consents.get(purpose));
    }

    grant(purpose) {
      if (CONSENT_PURPOSES.includes(purpose)) {
        this._consents.set(purpose, true);
      }
    }

    revoke(purpose) {
      if (CONSENT_PURPOSES.includes(purpose)) {
        this._consents.set(purpose, false);
      }
    }
  }

  window.SpeakFormPrivacy = {
    PrivacyGuardian,
    CONSENT_PURPOSES
  };
})();
