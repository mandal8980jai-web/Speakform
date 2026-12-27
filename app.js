const { copy, phase2Copy, fieldExplanations, regionalLanding } = window.SpeakFormLocaleCatalog;
const { PrivacyGuardian } = window.SpeakFormPrivacy;
const { generateDraftPdf, inspectPdfBufferAsync, fillOriginalPdf, hasDevanagari } = window.SpeakFormPdfEngine;
const { normalizeSpokenDate, normalizeSpokenNumber, normalizeSpokenPhone } = window.SpeakFormNormalizer;
const {
  BrowserSpeechRecognitionProvider,
  BrowserTextToSpeechProvider,
  LocalQuestionExplanationProvider
} = window.SpeakFormSpeechProviders;

const privacyGuardian = new PrivacyGuardian();
const sttProvider = new BrowserSpeechRecognitionProvider();
const ttsProvider = new BrowserTextToSpeechProvider();
const explanationProvider = new LocalQuestionExplanationProvider();

const forms = [
  {
    id: "pension",
    templateVersion: "1.0-sample",
    sourcePdfStatus: "sample-only",
    fields: ["name", "birth", "phone", "confirmPhone", "address", "income"],
    pdfDestinations: {
      name: "applicant_full_name",
      birth: "applicant_dob",
      phone: "contact_phone",
      confirmPhone: "contact_phone_confirmed",
      address: "residential_address",
      income: "annual_family_income_inr"
    }
  },
  {
    id: "scholarship",
    templateVersion: "1.0-sample",
    sourcePdfStatus: "sample-only",
    fields: ["name", "birth", "phone", "school", "course", "income"],
    pdfDestinations: {
      name: "student_full_name",
      birth: "student_dob",
      phone: "contact_phone",
      school: "institution_name",
      course: "course_or_class",
      income: "annual_family_income_inr"
    }
  },
  {
    id: "aid",
    templateVersion: "1.0-sample",
    sourcePdfStatus: "sample-only",
    fields: ["name", "phone", "address", "reason"],
    pdfDestinations: {
      name: "applicant_full_name",
      phone: "contact_phone",
      address: "residential_address",
      reason: "requested_support_reason"
    }
  }
];

const fieldRules = {
  name: { type: "text", required: true, maxLength: 120, autocomplete: "name" },
  birth: { type: "date", required: true, autocomplete: "bday" },
  phone: { type: "tel", required: true, maxLength: 20, autocomplete: "tel" },
  confirmPhone: { type: "tel", required: true, maxLength: 20, autocomplete: "tel" },
  address: { type: "textarea", required: true, maxLength: 400, autocomplete: "street-address" },
  school: { type: "text", required: true, maxLength: 160 },
  course: { type: "text", required: true, maxLength: 120 },
  income: { type: "number", required: false, min: 0, max: 999999999, step: "any" },
  reason: { type: "textarea", required: true, maxLength: 500 }
};

const $ = (id) => document.getElementById(id);

let locale = "en";
let activeForm = null;
let questionIndex = 0;
let answers = {};
let blindMode = false;
let highContrast = false;
let availableVoices = [];
let pendingConsent = null;
let lastDialogTrigger = null;
let currentPdfUrl = null;
let lastInspection = null;
let uploadedPdfBuffer = null;
let confirmedWarnings = new Set();
let cloudSpeechAudio = null;
let cloudSpeechUrl = null;
let cloudSpeechRequestId = 0;
let activeRecorder = null;
let activeMicStream = null;
let recorderChunks = [];
let cancelRecorderOnStop = false;

const t = (key) =>
  phase2Copy[locale]?.[key] ??
  copy[locale]?.[key] ??
  regionalLanding[locale]?.[key] ??
  phase2Copy.en[key] ??
  copy.en[key] ??
  key;

const formTitleText = (form) =>
  form.isUploaded ? t("uploadedFormTitle") : (copy[locale]?.forms?.[form.id] || regionalLanding[locale]?.forms?.[form.id] || copy.en.forms[form.id])[0];

const fieldRuleFor = (key) => {
  if (activeForm?.customFields?.[key]) {
    return activeForm.customFields[key];
  }
  return fieldRules[key];
};

const fieldCopy = (key) => {
  if (activeForm?.customFields?.[key]) {
    const cf = activeForm.customFields[key];
    return [
      String(cf.question || t("uploadedFieldQuestion").replace("{name}", cf.label || cf.name)),
      String(cf.help || t("uploadedFieldHelp").replace("{type}", cf.type))
    ];
  }
  return phase2Copy[locale]?.[key] ?? copy[locale]?.fields?.[key] ?? copy.en.fields[key];
};

let aiCapabilitiesCache = null;
async function getAiCapabilities() {
  if (aiCapabilitiesCache) return aiCapabilitiesCache;
  try {
    const response = await fetch("/api/capabilities", { cache: "no-store" });
    aiCapabilitiesCache = response.ok ? await response.json() : { aiConfigured: false };
  } catch {
    aiCapabilitiesCache = { aiConfigured: false };
  }
  return aiCapabilitiesCache;
}

async function callSpeakFormAi(route, payload) {
  const response = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store"
  });
  if (!response.ok) throw new Error(`SpeakForm AI request failed (${response.status})`);
  return response.json();
}

const regionalLanguageNames = { bn: "Bengali", ta: "Tamil", te: "Telugu", mr: "Marathi", gu: "Gujarati" };
const translatedCatalogsInFlight = new Map();
async function ensureTranslatedCatalog(targetLocale) {
  if (!regionalLanguageNames[targetLocale] || copy[targetLocale]) return;
  if (translatedCatalogsInFlight.has(targetLocale)) return translatedCatalogsInFlight.get(targetLocale);
  const request = (async () => {
    const capabilities = await getAiCapabilities();
    if (!capabilities.aiConfigured) return;
    try {
      const translated = await callSpeakFormAi("/api/translate-catalog", {
        targetLanguage: regionalLanguageNames[targetLocale],
        catalog: { copy: copy.en, phase2Copy: phase2Copy.en, fieldExplanations: fieldExplanations.en }
      });
      if (!translated.copy || !translated.phase2Copy || !translated.fieldExplanations) return;
      copy[targetLocale] = translated.copy;
      phase2Copy[targetLocale] = translated.phase2Copy;
      fieldExplanations[targetLocale] = translated.fieldExplanations;
    } catch {
      // The landing screen remains available in its bundled regional translation.
    }
  })();
  translatedCatalogsInFlight.set(targetLocale, request);
  await request;
}

let scrollRevealObserver = null;
function observeScrollReveals() {
  const targets = [...document.querySelectorAll("[data-scroll-reveal]")];
  if (scrollRevealObserver) scrollRevealObserver.disconnect();
  targets.forEach((element, index) => element.style.setProperty("--reveal-delay", `${Math.min((index % 5) * 55, 220)}ms`));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) {
    targets.forEach((element) => element.classList.add("is-visible"));
    return;
  }
  targets.forEach((element) => element.classList.remove("is-visible"));
  scrollRevealObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        scrollRevealObserver.unobserve(entry.target);
      }
    }
  }, { threshold: 0.14, rootMargin: "0px 0px -24px 0px" });
  targets.forEach((element) => scrollRevealObserver.observe(element));
}

function updatePageScrollProgress() {
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  const progress = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 0;
  $("scroll-progress-bar").style.transform = `scaleX(${progress})`;
}
window.addEventListener("scroll", updatePageScrollProgress, { passive: true });
window.addEventListener("resize", updatePageScrollProgress);

function revokePdfUrl() {
  if (currentPdfUrl) {
    URL.revokeObjectURL(currentPdfUrl);
    currentPdfUrl = null;
  }
  const frame = $("pdf-preview-frame");
  if (frame) frame.removeAttribute("src");
  const wrap = $("pdf-embed-wrap");
  if (wrap) wrap.classList.add("hidden");
}

function theme(value, save = true) {
  document.documentElement.dataset.theme = value;
  const dark = value === "dark";
  $("theme-label").textContent = dark ? t("light") : t("dark");
  $("theme-toggle").setAttribute("aria-label", dark ? t("light") : t("dark"));
  $("theme-icon").textContent = dark ? "☀" : "◐";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#111a27" : "#f3f6fa";
  if (save) {
    try {
      localStorage.setItem("speakform-theme", value);
    } catch {}
  }
}

function contrast(value, persist = true) {
  highContrast = value;
  document.documentElement.dataset.contrast = value ? "high" : "normal";
  if (persist) {
    try {
      localStorage.setItem("speakform-contrast", value ? "high" : "normal");
    } catch {}
  }
  if ($("contrast-toggle")) {
    $("contrast-toggle").setAttribute("aria-pressed", String(value));
  }
}

function homeCopy() {
  $("welcome-kicker").textContent = t("welcome");
  $("home-title").textContent = t("title");
  $("home-intro").textContent = t("intro");
  $("language-select-label").textContent = regionalLanding[locale]?.languageLabel || t("chooseLanguage");
  $("language-select").value = locale;
  $("prepare-note").textContent = t("prepare");
  $("choose-kicker").textContent = t("kicker");
  $("choose-title").textContent = t("choose");
  $("step-start").textContent = t("step");
  $("voice-note").textContent = t("voice");
  $("feature-blind-title").textContent = t("blindTitle");
  $("feature-blind-copy").textContent = t("blindCopy");
  $("feature-verify-title").textContent = t("verifyTitle");
  $("feature-verify-copy").textContent = t("verifyCopy");
  $("feature-privacy-title").textContent = t("privacyTitle");
  $("feature-privacy-copy").textContent = t("privacyCopy");

  $("inspector-kicker").textContent = t("inspectorKicker");
  $("inspector-title").textContent = t("inspectorTitle");
  $("inspector-intro").textContent = t("inspectorIntro");
  $("inspector-button").textContent = t("inspectorButton");
  $("inspector-start-btn").textContent = t("inspectorStartUploaded");
  $("inspector-clear").textContent = t("inspectorClear");
  $("live-preview-title").textContent = t("livePreviewTitle");

  const cards = $("form-cards");
  const localizedForms = copy[locale]?.forms || regionalLanding[locale]?.forms || copy.en.forms;
  cards.replaceChildren();
  forms.forEach((form) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "form-card";
    const cardMark = document.createElement("span");
    cardMark.className = "form-card-icon";
    cardMark.setAttribute("aria-hidden", "true");
    cardMark.textContent = ({ pension: "₹", scholarship: "✦", aid: "+" })[form.id] || "▤";
    button.setAttribute(
      "aria-label",
      `${localizedForms[form.id][0]}. ${localizedForms[form.id][1]} ${form.fields.length} ${t("questions")}.`
    );

    const title = document.createElement("span");
    title.className = "form-card-title";
    title.textContent = localizedForms[form.id][0];

    const description = document.createElement("span");
    description.className = "form-card-description";
    description.textContent = localizedForms[form.id][1];

    const meta = document.createElement("span");
    meta.className = "form-card-meta";
    meta.textContent = `${form.fields.length} ${t("questions")} · ${t("ready")}`;

    button.append(cardMark, title, description, meta);
    button.addEventListener("click", () => start(form));
    cards.append(button);
  });

  document.querySelectorAll("#form-cards .form-card").forEach((button) => {
    button.dataset.scrollReveal = "true";
  });

  cards.setAttribute("aria-label", t("choose"));
  renderInspectionResult();
  observeScrollReveals();
}

function sharedCopy() {
  $("skip-link").textContent = t("skipToMain");
  $("pdf-preview-frame").title = t("pdfPreviewTitle");
  $("document-preview").setAttribute("aria-label", t("pdfPreviewTitle"));
  $("form-kicker").textContent = t("formLabel");
  $("home-link-label").textContent = t("allForms");
  $("repeat-label").textContent = t("repeat");
  $("back-label").textContent = t("back");
  $("answer-label").textContent = t("answer");
  $("complete-kicker").textContent = t("doneKicker");
  $("complete-title").textContent = t("doneTitle");
  $("complete-intro").textContent = t("doneIntro");
  $("change-answer-label").textContent = t("change");
  $("start-over-label").textContent = t("restart");
  $("download-pdf-label").textContent = t("downloadPdf");
  $("print-label").textContent = t("print");
  $("pdf-preview-heading").textContent = t("pdfPreviewTitle");
  $("pdf-ready-copy").textContent = t("pdfReady");
  $("readback-button").textContent = t("readback");
  $("blind-toggle").textContent = `${t("blind")}: ${blindMode ? t("on") : t("off")}`;
  $("contrast-toggle").textContent = `${t("contrast")}${highContrast ? t("on") : t("off")}`;
  $("review-confirm-label").textContent = t("reviewConfirm");
  $("clear-session").textContent = t("clear");
  $("read-question").textContent = t("readQuestion");
  $("pause-speech").textContent = ttsProvider.isPaused() ? t("resumeSpeech") : t("pauseSpeech");
  $("stop-speech").textContent = t("stopSpeech");
  $("explain-question").textContent = t("explainQuestion");
  $("listen-answer").textContent = t("listen");
  $("type-instead").textContent = t("typeInstead");
  $("question-start-over").textContent = t("restart");
  $("stop-listening").textContent = t("stop");
  $("voice-hi-label").textContent = t("voiceHi");
  $("voice-en-label").textContent = t("voiceEn");
  $("speech-rate-label").textContent = t("speechRate");
  $("privacy-button").textContent = t("privacyButton");
  $("privacy-title").textContent = t("privacyTitle");
  $("privacy-copy").textContent = t("privacy");
  $("privacy-close").textContent = t("close");
  $("footer-copy").textContent = t("footer");
  theme(document.documentElement.dataset.theme, false);
}

function populateVoiceSelect(selectId, prefix) {
  const select = $(selectId);
  const selected = select.value;
  select.replaceChildren();
  const automatic = document.createElement("option");
  automatic.value = "";
  automatic.textContent = t("deviceVoice");
  select.append(automatic);
  availableVoices
    .filter((voice) => voice.lang.toLowerCase().startsWith(prefix))
    .forEach((voice) => {
      const option = document.createElement("option");
      option.value = voice.voiceURI;
      option.textContent = `${voice.name} (${voice.lang})`;
      select.append(option);
    });
  if ([...select.options].some((option) => option.value === selected)) {
    select.value = selected;
  }
}

async function loadVoices() {
  if (!ttsProvider.isSupported()) {
    $("voice-hi").disabled = true;
    $("voice-en").disabled = true;
    $("speech-rate").disabled = true;
    await updateVoiceSupportUi();
    return;
  }
  availableVoices = ttsProvider.getVoices();
  populateVoiceSelect("voice-hi", "hi");
  populateVoiceSelect("voice-en", "en");
  updateVoiceSupportUi();
}

async function updateVoiceSupportUi() {
  const capabilities = await getAiCapabilities();
  const remoteSpeechReady = capabilities.speechInputConfigured && Boolean(window.MediaRecorder && navigator.mediaDevices?.getUserMedia);
  const remoteTtsReady = capabilities.ttsConfigured;
  $("listen-answer").disabled = !sttProvider.isSupported() && !remoteSpeechReady;
  $("read-question").disabled = !ttsProvider.isSupported() && !remoteTtsReady;
  $("readback-button").disabled = !ttsProvider.isSupported() && !remoteTtsReady;
  $("speech-rate").disabled = !ttsProvider.isSupported() && !remoteTtsReady;
  const sttLang = remoteSpeechReady
    ? (regionalLanding[locale]?.language || t("off"))
    : (sttProvider.isSupported() ? sttProvider.getActiveLang(locale) : t("off"));
  const ttsLang = remoteTtsReady ? t("geminiVoice") : (ttsProvider.isSupported() ? ttsProvider.getActiveLang(locale, availableVoices) : t("off"));
  let info = t("activeVoiceLang").replace("{stt}", sttLang).replace("{tts}", ttsLang);
  const hasHindiVoice = availableVoices.some((v) => v.lang.toLowerCase().startsWith("hi"));
  if (!remoteTtsReady && ttsProvider.isSupported() && (locale === "hi" || locale === "hi-Latn") && !hasHindiVoice) {
    info += " — " + t("noHindiVoiceNotice");
  }
  if ($("active-voice-lang")) {
    $("active-voice-lang").textContent = info;
  }
}

function requestConsent(kind, action, triggerEl = null, declineAction = null) {
  if (privacyGuardian.hasConsent(kind)) {
    action();
    return;
  }
  pendingConsent = { kind, action, declineAction };
  lastDialogTrigger = triggerEl || document.activeElement;
  let meta = t("consentMeta")?.[kind] ?? t("consentMeta")?.mic;
  if (kind === "mic" && aiCapabilitiesCache?.speechInputConfigured) {
    meta = { ...meta, service: t("configuredSpeechService") };
  }
  const labels = t("consentLabels");
  $("voice-consent-kicker").textContent = meta.kicker;
  $("voice-consent-title").textContent = meta.title;
  $("voice-consent-copy").textContent =
    `${labels.data}: ${meta.data} | ${labels.service}: ${meta.service} | ${labels.purpose}: ${meta.purpose}`;
  $("voice-consent-detail").textContent = meta.detail;
  $("voice-consent-accept").textContent = meta.accept;
  $("voice-consent-decline").textContent = meta.decline;
  $("voice-consent-dialog").showModal();
}

function setSpeechPlaybackUi(active) {
  $("pause-speech").classList.toggle("hidden", !active);
  $("stop-speech").classList.toggle("hidden", !active);
  if (!active) {
    $("pause-speech").textContent = t("pauseSpeech");
  }
}

function stopCloudSpeech() {
  cloudSpeechRequestId += 1;
  if (cloudSpeechAudio) {
    cloudSpeechAudio.pause();
    cloudSpeechAudio.removeAttribute("src");
    cloudSpeechAudio = null;
  }
  if (cloudSpeechUrl) {
    URL.revokeObjectURL(cloudSpeechUrl);
    cloudSpeechUrl = null;
  }
}

async function speakWithGemini(text) {
  stopCloudSpeech();
  const requestId = cloudSpeechRequestId;
  setSpeechPlaybackUi(true);
  try {
    const response = await fetch("/api/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, locale, rate: Number($("speech-rate").value) || 0.9 }),
      cache: "no-store"
    });
    if (!response.ok) throw new Error("Speech service unavailable");
    const result = await response.json();
    if (requestId !== cloudSpeechRequestId) return;
    const binary = atob(result.audio);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    cloudSpeechUrl = URL.createObjectURL(new Blob([bytes], { type: result.mimeType || "audio/wav" }));
    cloudSpeechAudio = new Audio(cloudSpeechUrl);
    cloudSpeechAudio.onended = () => {
      stopCloudSpeech();
      setSpeechPlaybackUi(false);
    };
    cloudSpeechAudio.onerror = () => {
      stopCloudSpeech();
      setSpeechPlaybackUi(false);
      if (ttsProvider.isSupported()) {
        speakWithBrowser(text);
      } else {
        setVoiceStatus(t("ttsUnavailable"));
      }
    };
    await cloudSpeechAudio.play();
    return true;
  } catch {
    if (requestId !== cloudSpeechRequestId) return;
    stopCloudSpeech();
    setSpeechPlaybackUi(false);
    return false;
  }
}

function speakText(text, triggerEl = null) {
  if (!privacyGuardian.hasConsent("tts")) {
    requestConsent("tts", () => speakText(text, triggerEl), triggerEl);
    return;
  }
  getAiCapabilities().then(async (capabilities) => {
    if (capabilities.ttsConfigured) {
      const played = await speakWithGemini(text);
      if (played === false && ttsProvider.isSupported()) speakWithBrowser(text);
    } else if (ttsProvider.isSupported()) {
      speakWithBrowser(text);
    } else {
      setVoiceStatus(t("ttsUnavailable"));
    }
  }).catch(() => {
    if (ttsProvider.isSupported()) speakWithBrowser(text);
    else setVoiceStatus(t("ttsUnavailable"));
  });
}

function speakWithBrowser(text) {
  setVoiceStatus(t("usingDeviceVoice"));
  if (availableVoices.length === 0) {
    availableVoices = ttsProvider.getVoices();
  }
  if (availableVoices.length === 0) {
    setVoiceStatus(t("noVoicesFound"));
  }
  ttsProvider.speak({
    text,
    locale,
    rate: Number($("speech-rate").value) || 0.9,
    voiceIds: {
      hi: $("voice-hi").value,
      en: $("voice-en").value
    },
    onStart: () => setSpeechPlaybackUi(true),
    onEnd: () => setSpeechPlaybackUi(false),
    onError: () => {
      setSpeechPlaybackUi(false);
      setVoiceStatus(t("ttsUnavailable"));
    }
  });
}

function currentQuestionText(includeContext = false) {
  const key = activeForm.fields[questionIndex];
  const field = fieldCopy(key);
  if (!includeContext) {
    return `${field[0]} ${field[1]}`;
  }
  const total = activeForm.fields.length;
  const progress = t("question").replace("{n}", questionIndex + 1).replace("{total}", total);
  const rawVal = answers[key];
  const status =
    rawVal !== undefined && String(rawVal).trim() !== ""
      ? t("blindAnswerStatusSet").replace("{value}", displayValue(key, rawVal))
      : t("blindAnswerStatusEmpty");
  const localizedForm = copy[locale]?.forms?.[activeForm.id] || regionalLanding[locale]?.forms?.[activeForm.id];
  const formDesc = !activeForm.isUploaded && localizedForm?.[1]
    ? `${localizedForm[1]} `
    : "";
  const prefix = questionIndex === 0 ? `${formTitleText(activeForm)}. ${formDesc}${t("prepare")} ` : "";
  const expl = explanationProvider.explain({
    fieldKey: key,
    locale,
    catalog: fieldExplanations,
    fallback: ""
  });
  const helpText = expl.available ? ` ${expl.text}` : "";
  return `${prefix}${progress}. ${field[0]} ${field[1]}${helpText} ${status}`;
}

function readCurrentQuestion(triggerEl = null, includeContext = false) {
  if (activeForm) speakText(currentQuestionText(includeContext), triggerEl);
}

function readAllAnswers(triggerEl = null) {
  if (!activeForm) return;
  const text = activeForm.fields
    .map((key) => `${fieldCopy(key)[0]} ${displayValue(key, answers[key])}`)
    .join(". ");
  speakText(text, triggerEl);
}

function setVoiceStatus(message) {
  $("voice-status").textContent = message;
}

function applySpeechToField(key, transcript, confidence = null) {
  const rule = fieldRuleFor(key);
  const input = $("answer-input");
  if (!input || rule.type === "checkbox" || rule.type === "radio" || rule.type === "dropdown") {
    setVoiceStatus(`${t("speechCaptured")}${transcript}`);
    return;
  }
  input.setAttribute("aria-invalid", "false");
  const lowConfidence = confidence !== null && confidence < 0.45;

  // Never silently alter text/textarea fields (names, addresses, schools, reasons)
  if (rule.type === "text" || rule.type === "textarea") {
    input.value = transcript;
    setVoiceStatus(
      lowConfidence
        ? t("voiceUnclear").replace("{raw}", transcript)
        : `${t("speechCaptured")}${transcript}`
    );
    input.focus();
    return;
  }

  if (rule.type === "date") {
    const iso = normalizeSpokenDate(transcript);
    if (iso) {
      input.value = iso;
      setVoiceStatus(t("speechNormalized").replace("{value}", iso).replace("{raw}", transcript));
    } else {
      setVoiceStatus(t("speechNeedsEdit").replace("{raw}", transcript));
    }
    input.focus();
    return;
  }

  if (rule.type === "number") {
    const num = normalizeSpokenNumber(transcript);
    if (num !== null) {
      input.value = num;
      setVoiceStatus(t("speechNormalized").replace("{value}", num).replace("{raw}", transcript));
    } else {
      setVoiceStatus(t("speechNeedsEdit").replace("{raw}", transcript));
    }
    input.focus();
    return;
  }

  if (rule.type === "tel") {
    const phone = normalizeSpokenPhone(transcript);
    if (phone) {
      input.value = phone;
      setVoiceStatus(t("speechNormalized").replace("{value}", phone).replace("{raw}", transcript));
    } else {
      input.value = transcript;
      setVoiceStatus(
        lowConfidence
          ? t("voiceUnclear").replace("{raw}", transcript)
          : `${t("speechCaptured")}${transcript}`
      );
    }
    input.focus();
  }
}

function handleRecognitionError(code) {
  const map = {
    unsupported: "voiceUnavailable",
    "permission-denied": "voicePermission",
    "no-microphone": "voiceNoMic",
    network: "voiceNetworkError",
    "no-speech": "voiceNoResult"
  };
  setVoiceStatus(t(map[code] || "voiceError"));
}

function processRecognizedTranscript(transcript, confidence = null) {
  if (!transcript) {
    setVoiceStatus(t("voiceNoResult"));
    return;
  }
  if (blindMode && runVoiceCommand(transcript, confidence)) return;
  const key = activeForm?.fields?.[questionIndex];
  if (key) applySpeechToField(key, transcript, confidence);
}

function resetMicControls() {
  $("listen-answer").classList.remove("hidden");
  $("stop-listening").classList.add("hidden");
}

function releaseMicStream() {
  activeMicStream?.getTracks().forEach((track) => track.stop());
  activeMicStream = null;
}

async function startGeminiRecording() {
  try {
    activeMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorderMime = typeof MediaRecorder.isTypeSupported === "function"
      ? ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/ogg"].find((mime) => MediaRecorder.isTypeSupported(mime))
      : "";
    activeRecorder = recorderMime ? new MediaRecorder(activeMicStream, { mimeType: recorderMime }) : new MediaRecorder(activeMicStream);
    recorderChunks = [];
    cancelRecorderOnStop = false;
    const recorder = activeRecorder;
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data?.size) recorderChunks.push(event.data);
    });
    recorder.addEventListener("error", () => {
      releaseMicStream();
      activeRecorder = null;
      resetMicControls();
      setVoiceStatus(t("voiceError"));
    }, { once: true });
    recorder.addEventListener("stop", async () => {
      const cancelled = cancelRecorderOnStop;
      const audio = new Blob(recorderChunks, { type: recorder.mimeType || "audio/webm" });
      recorderChunks = [];
      activeRecorder = null;
      releaseMicStream();
      resetMicControls();
      if (cancelled) return;
      if (!audio.size) {
        setVoiceStatus(t("voiceNoResult"));
        return;
      }
      setVoiceStatus(t("voiceProcessing"));
      try {
        const response = await fetch(`/api/transcribe?lang=${encodeURIComponent(locale)}`, {
          method: "POST",
          headers: { "Content-Type": audio.type || "audio/webm" },
          body: audio,
          cache: "no-store"
        });
        if (!response.ok) throw new Error("Speech service request failed");
        const result = await response.json();
        processRecognizedTranscript(String(result.transcript || "").trim());
      } catch {
        setVoiceStatus(t("voiceNetworkError"));
      }
    }, { once: true });
    recorder.start();
    $("listen-answer").classList.add("hidden");
    $("stop-listening").classList.remove("hidden");
    $("stop-listening").focus();
    setVoiceStatus(t("voiceReady"));
  } catch (error) {
    releaseMicStream();
    resetMicControls();
    if (["NotAllowedError", "SecurityError"].includes(error?.name)) setVoiceStatus(t("voicePermission"));
    else if (["NotFoundError", "DevicesNotFoundError"].includes(error?.name)) setVoiceStatus(t("voiceNoMic"));
    else setVoiceStatus(t("voiceError"));
  }
}

function stopMicrophoneCapture(cancel = false) {
  if (activeRecorder && activeRecorder.state !== "inactive") {
    cancelRecorderOnStop = cancel;
    activeRecorder.stop();
  } else {
    releaseMicStream();
    if (cancel) resetMicControls();
  }
}

async function startListening() {
  const capabilities = await getAiCapabilities();
  const remoteSpeechReady = capabilities.speechInputConfigured &&
    Boolean(window.MediaRecorder && navigator.mediaDevices?.getUserMedia);
  if (remoteSpeechReady) {
    await startGeminiRecording();
    return;
  }
  if (!sttProvider.isSupported()) {
    setVoiceStatus(t("voiceUnavailable"));
    return;
  }
  sttProvider.start({
    lang: sttProvider.getActiveLang(locale),
    onStart: () => {
      $("listen-answer").classList.add("hidden");
      $("stop-listening").classList.remove("hidden");
      $("stop-listening").focus();
      setVoiceStatus(t("voiceReady"));
    },
    onResult: ({ transcript, confidence }) => processRecognizedTranscript(transcript, confidence),
    onError: handleRecognitionError,
    onEnd: resetMicControls
  });
}

async function askForMicConsent(triggerEl = null) {
  const capabilities = await getAiCapabilities();
  const remoteSpeechReady = capabilities.speechInputConfigured &&
    Boolean(window.MediaRecorder && navigator.mediaDevices?.getUserMedia);
  if (!remoteSpeechReady && !sttProvider.isSupported()) {
    setVoiceStatus(t("voiceUnavailable"));
    return;
  }
  requestConsent("mic", startListening, triggerEl);
}

function runVoiceCommand(transcript, confidence = null) {
  const command = transcript.trim().toLowerCase().replace(/[.!?।]/g, "");
  const back = ["back", "go back", "पीछे", "वापस", "peeche", "wapas"];
  const repeat = ["repeat", "repeat question", "फिर से", "दोबारा", "phir se", "dobara"];
  const next = ["next", "continue", "आगे", "आगे बढ़ें", "aage", "aage badhein"];
  const edit = [
    "edit",
    "change answer",
    "change my answer",
    "बदलें",
    "जवाब बदलें",
    "मेरा जवाब बदलें",
    "badlein",
    "jawab badlein",
    "mera jawab badlein",
    "mera jawaab badlein"
  ];
  const isKnown =
    back.includes(command) ||
    repeat.includes(command) ||
    next.includes(command) ||
    edit.includes(command);

  if (isKnown && confidence !== null && confidence < 0.45) {
    setVoiceStatus(t("commandUnclear"));
    announce(t("commandUnclear"));
    return true;
  }

  if (back.includes(command)) {
    $("back-button").click();
    return true;
  }
  if (repeat.includes(command)) {
    readCurrentQuestion($("repeat-button"), true);
    return true;
  }
  if (next.includes(command)) {
    $("answer-form").requestSubmit();
    return true;
  }
  if (edit.includes(command)) {
    $("answer-input")?.focus();
    return true;
  }

  // Catch ambiguous partial command phrases in Blind Mode without treating them as answers
  if (/\b(next|back|repeat|edit|go|change|continue)\b/.test(command) && command.split(/\s+/).length <= 3) {
    setVoiceStatus(t("commandUnclear"));
    announce(t("commandUnclear"));
    return true;
  }
  return false;
}

function calculateAgeYears(isoDate) {
  if (!isoDate) return null;
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3) return null;
  const birth = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age;
}

function collectVerificationIssues() {
  const issues = [];
  if (!activeForm) return issues;

  activeForm.fields.forEach((key, index) => {
    const rule = fieldRuleFor(key);
    const val = String(answers[key] ?? "").trim();
    if (!val && rule.requiredConfidence === "uncertain") {
      const cKey = `uncertain:${key}`;
      if (!confirmedWarnings.has(cKey)) {
        issues.push({
          fieldKey: key,
          fieldIndex: index,
          confirmKey: cKey,
          confirmLabel: t("confirmLeaveBlank"),
          message: t("uncertainRequiredNotice").replace("{field}", fieldCopy(key)[0])
        });
      }
      return;
    }
    const err = validateAnswer(key, val);
    if (err) {
      issues.push({ fieldKey: key, fieldIndex: index, message: `${fieldCopy(key)[0]} — ${err}` });
    }
  });

  if (activeForm.fields.includes("confirmPhone")) {
    const phone = String(answers.phone ?? "").replace(/\D/g, "");
    const confirm = String(answers.confirmPhone ?? "").replace(/\D/g, "");
    if (phone && confirm && phone !== confirm) {
      issues.push({
        fieldKey: "confirmPhone",
        fieldIndex: activeForm.fields.indexOf("confirmPhone"),
        message: t("phoneMismatch")
      });
    }
  }

  if (activeForm.fields.includes("birth") && answers.birth) {
    const age = calculateAgeYears(answers.birth);
    if (age !== null) {
      if (activeForm.id === "pension" && (age < 18 || age > 120)) {
        const cKey = "conflict:pension:birth";
        if (!confirmedWarnings.has(cKey)) {
          issues.push({
            fieldKey: "birth",
            fieldIndex: activeForm.fields.indexOf("birth"),
            confirmKey: cKey,
            confirmLabel: t("keepAnswerConfirm"),
            message: t("pensionAgeConflict")
          });
        }
      }
      if (activeForm.id === "scholarship" && (age < 4 || age > 65)) {
        const cKey = "conflict:scholarship:birth";
        if (!confirmedWarnings.has(cKey)) {
          issues.push({
            fieldKey: "birth",
            fieldIndex: activeForm.fields.indexOf("birth"),
            confirmKey: cKey,
            confirmLabel: t("keepAnswerConfirm"),
            message: t("scholarshipAgeConflict")
          });
        }
      }
    }
  }

  return issues;
}

function clearSession() {
  if (!window.confirm(t("sessionClearConfirm"))) return;
  stopMicrophoneCapture(true);
  sttProvider.abort();
  ttsProvider.cancel();
  revokePdfUrl();
  answers = {};
  confirmedWarnings = new Set();
  activeForm = null;
  questionIndex = 0;
  privacyGuardian.reset();
  blindMode = false;
  lastInspection = null;
  uploadedPdfBuffer = null;
  if ($("pdf-file-input")) $("pdf-file-input").value = "";
  $("blind-toggle").setAttribute("aria-pressed", "false");
  sharedCopy();
  homeCopy();
  show("home-screen");
  announce(t("sessionCleared"));
}

function applyLocale() {
  document.documentElement.lang = locale;
  homeCopy();
  sharedCopy();
  updateVoiceSupportUi();
  if (activeForm && !$("question-screen").classList.contains("hidden")) {
    renderQuestion();
  } else if (activeForm && !$("complete-screen").classList.contains("hidden")) {
    summary();
  }
}

function selectLocale(nextLocale) {
  locale = nextLocale;
  try { localStorage.setItem("speakform-locale", locale); } catch {}
  applyLocale();
  if (regionalLanguageNames[locale]) {
    ensureTranslatedCatalog(locale).then(() => {
      if (copy[locale] && $("language-select").value === locale) applyLocale();
    });
  }
}

function show(id) {
  document.querySelectorAll(".screen").forEach((el) => el.classList.add("hidden"));
  $(id).classList.remove("hidden");
  $("main").focus({ preventScroll: true });
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
}

function start(form) {
  revokePdfUrl();
  activeForm = form;
  questionIndex = 0;
  answers = {};
  confirmedWarnings = new Set();
  show("question-screen");
  renderQuestion();
  $("answer-input").focus();
}

function announce(text) {
  $("question-announcer").textContent = "";
  setTimeout(() => {
    $("question-announcer").textContent = text;
  }, 30);
}

function renderLivePreview() {
  const container = $("live-preview-rows");
  if (!container || !activeForm) return;
  container.replaceChildren();
  const currentKey = activeForm.fields[questionIndex];
  activeForm.fields.forEach((key, index) => {
    const rawVal = answers[key];
    const hasVal = rawVal !== undefined && String(rawVal).trim() !== "";
    const label = fieldCopy(key)[0];
    const shownValue = hasVal ? displayValue(key, rawVal) : t("livePreviewEmpty");
    const row = document.createElement("button");
    row.type = "button";
    row.className = `live-preview-row${key === currentKey ? " active" : ""}`;
    if (key === currentKey) row.setAttribute("aria-current", "step");
    row.setAttribute("aria-label", `${label}. ${shownValue}. ${t("edit")}`);

    const marker = document.createElement("span");
    marker.className = `live-preview-number${hasVal ? " complete" : ""}`;
    marker.setAttribute("aria-hidden", "true");
    marker.textContent = hasVal ? "✓" : String(index + 1);

    const content = document.createElement("span");
    content.className = "live-preview-copy";
    const orig = document.createElement("span");
    orig.className = "live-preview-orig";
    orig.textContent = label;
    const valEl = document.createElement("span");
    valEl.className = `live-preview-val${hasVal ? "" : " empty"}`;
    valEl.textContent = shownValue;
    content.append(orig, valEl);
    row.append(marker, content);
    row.addEventListener("click", () => {
      const questionOpen = !$("question-screen").classList.contains("hidden");
      if (questionOpen && key === currentKey) {
        $("answer-input")?.focus();
        return;
      }
      if (questionOpen) {
        answers[currentKey] = readCurrentControlValue(currentKey);
      }
      questionIndex = index;
      show("question-screen");
      renderQuestion();
      $("answer-input")?.focus();
    });
    container.append(row);
  });
}
function readCurrentControlValue(key) {
  const rule = fieldRuleFor(key);
  if (rule.type === "checkbox") {
    const cb = $("answer-input");
    return cb?.checked ? "yes" : "no";
  }
  if (rule.type === "radio") {
    const checked = document.querySelector('input[name="answer"]:checked');
    return checked ? checked.value : "";
  }
  return $("answer-input")?.value?.trim() ?? "";
}

function renderQuestion() {
  const key = activeForm.fields[questionIndex];
  const field = fieldCopy(key);
  const rule = fieldRuleFor(key);
  const total = activeForm.fields.length;
  const percent = Math.round((questionIndex / total) * 100);

  $("form-title").textContent = formTitleText(activeForm);
  $("step-chip").textContent = t("step").replace("1", "2");
  $("question-title").textContent = field[0];
  $("question-help").textContent = field[1];

  const host = $("answer-control");
  host.replaceChildren();

  if (rule.type === "checkbox") {
    const label = document.createElement("label");
    label.className = "checkbox-control";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.id = "answer-input";
    cb.name = "answer";
    cb.checked = answers[key] === "yes";
    cb.addEventListener("change", () => {
      answers[key] = cb.checked ? "yes" : "no";
      renderLivePreview();
    });
    const span = document.createElement("span");
    span.textContent = t("yesOption");
    label.append(cb, span);
    host.append(label);
  } else if (rule.type === "radio" && rule.options?.length) {
    const group = document.createElement("div");
    group.className = "radio-group";
    group.setAttribute("role", "radiogroup");
    rule.options.forEach((opt, idx) => {
      const label = document.createElement("label");
      label.className = "radio-option";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "answer";
      if (idx === 0) radio.id = "answer-input";
      radio.value = opt;
      radio.checked = answers[key] === opt;
      radio.addEventListener("change", () => {
        answers[key] = opt;
        renderLivePreview();
      });
      const span = document.createElement("span");
      span.textContent = opt;
      label.append(radio, span);
      group.append(label);
    });
    host.append(group);
  } else if (rule.type === "dropdown") {
    const select = document.createElement("select");
    select.id = "answer-input";
    select.name = "answer";
    select.required = rule.required;
    select.setAttribute("aria-label", `${t("answer")}: ${field[0]}`);
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = t("selectPlaceholder");
    select.append(blank);
    (rule.options || []).forEach((opt) => {
      const option = document.createElement("option");
      option.value = opt;
      option.textContent = opt;
      select.append(option);
    });
    select.value = answers[key] ?? "";
    select.addEventListener("change", () => {
      answers[key] = select.value;
      renderLivePreview();
    });
    host.append(select);
  } else {
    const control = document.createElement(rule.type === "textarea" ? "textarea" : "input");
    control.id = "answer-input";
    control.name = "answer";
    control.autocomplete = rule.autocomplete ?? "off";
    control.required = rule.required;
    control.maxLength = rule.maxLength ?? 120;
    control.setAttribute("aria-label", `${t("answer")}: ${field[0]}`);
    control.setAttribute("aria-describedby", "question-help");
    if (rule.type !== "textarea") control.type = rule.type;
    if (rule.min !== undefined) control.min = String(rule.min);
    if (rule.max !== undefined) control.max = String(rule.max);
    if (rule.step) control.step = rule.step;
    if (rule.type === "textarea") control.rows = 4;
    control.value = answers[key] ?? "";
    control.addEventListener("input", () => {
      answers[key] = control.value.trim();
      renderLivePreview();
    });
    host.append(control);
  }

  $("input-error").textContent = "";
  $("input-error").classList.add("hidden");
  $("explanation-box").textContent = "";
  $("explanation-box").classList.add("hidden");
  $("voice-status").textContent = "";
  $("progress-label").textContent = t("question").replace("{n}", questionIndex + 1).replace("{total}", total);
  $("progress-percent").textContent = `${percent}%`;
  $("progress-bar").setAttribute("aria-valuemax", total);
  $("progress-bar").setAttribute("aria-valuenow", questionIndex);
  $("progress-value").style.width = `${percent}%`;
  $("back-button").disabled = questionIndex === 0;
  $("continue-label").textContent = questionIndex === total - 1 ? t("review") : t("next");

  renderLivePreview();
  announce(field[0]);
  if (blindMode && privacyGuardian.hasConsent("tts")) readCurrentQuestion(null, true);
}

function showValidation(message) {
  $("input-error").textContent = message;
  $("input-error").classList.remove("hidden");
  $("answer-input")?.setAttribute("aria-invalid", "true");
  $("answer-input")?.setAttribute("aria-describedby", "question-help input-error");
  $("answer-input")?.focus();
  announce(message);
  if (blindMode && privacyGuardian.hasConsent("tts")) speakText(message);
}

function validateAnswer(key, value) {
  const rule = fieldRuleFor(key);
  if (rule.required && !value) return t("required");
  if (key === "phone" || key === "confirmPhone") {
    const digits = value.replace(/\D/g, "");
    if (value && (digits.length < 10 || digits.length > 13)) return t("phoneError");
  }
  if (rule.type === "number" && value && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
    return t("numberError");
  }
  if (rule.type === "date" && value) {
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime()) || date > new Date(new Date().toDateString())) {
      return t("dateError");
    }
  }
  return null;
}

function displayValue(key, value) {
  if (!value) return t("notProvided");
  if (value === "yes") return t("yesOption");
  if (value === "no") return t("noOption");
  if (fieldRuleFor(key).type === "date") {
    const [year, month, day] = value.split("-").map(Number);
    return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(new Date(year, month - 1, day));
  }
  return value;
}

function renderDocument() {
  const root = $("document-preview");
  root.replaceChildren();

  const notice = document.createElement("p");
  notice.className = "document-notice";
  notice.textContent = t("sampleNotice");

  const title = document.createElement("h2");
  title.className = "document-title";
  title.textContent = formTitleText(activeForm);

  const hint = document.createElement("p");
  hint.className = "print-hint";
  hint.textContent = t("printHint");

  const rows = document.createElement("div");
  rows.className = "document-rows";
  activeForm.fields.forEach((key) => {
    const row = document.createElement("section");
    row.className = "document-row";
    const label = document.createElement("h3");
    label.textContent = fieldCopy(key)[0];
    const value = document.createElement("p");
    value.textContent = displayValue(key, answers[key]);
    row.append(label, value);
    rows.append(row);
  });

  root.append(notice, title, hint, rows);
}

async function buildAndPreviewPdf() {
  revokePdfUrl();
  if (!activeForm) return;

  let result;
  if (activeForm.isUploaded && uploadedPdfBuffer && lastInspection?.status === "fillable") {
    const fieldValues = {};
    activeForm.fields.forEach((key) => {
      const dest = activeForm.pdfDestinations[key];
      if (dest) fieldValues[dest] = answers[key] ?? "";
    });
    result = await fillOriginalPdf(uploadedPdfBuffer, fieldValues, lastInspection?.fields || []);
  } else {
    const rows = activeForm.fields.map((key) => ({
      label: `${fieldCopy(key)[0]} [${activeForm.pdfDestinations[key] || key}]`,
      value: displayValue(key, answers[key])
    }));
    result = generateDraftPdf({
      title: formTitleText(activeForm),
      notice: t("sampleNotice"),
      rows,
      footer: `${t("footer")} (Template ${activeForm.templateVersion})`
    });
  }

  const { blob, usedTransliteration, replacedUnsupportedChars, unfilledFields = [] } = result;
  currentPdfUrl = URL.createObjectURL(blob);
  const notices = [];
  if (activeForm.isUploaded) {
    notices.push(t("uploadedExperimentalNotice"));
  }
  if (usedTransliteration || locale === "hi") {
    notices.push(t("pdfScriptNotice"));
  }
  if (replacedUnsupportedChars) {
    notices.push(t("pdfUnsupportedCharsNotice"));
  }
  if (unfilledFields.length > 0) {
    notices.push(t("pdfUnfilledFieldsNotice").replace("{fields}", unfilledFields.join(", ")));
  }
  if (notices.length > 0) {
    $("pdf-script-notice").textContent = notices.join(" ");
    $("pdf-script-notice").classList.remove("hidden");
  } else {
    $("pdf-script-notice").classList.add("hidden");
  }

  $("pdf-preview-frame").src = currentPdfUrl;
  $("pdf-embed-wrap").classList.remove("hidden");
}

function summary() {
  revokePdfUrl();
  const panel = $("answer-summary");
  panel.replaceChildren();

  activeForm.fields.forEach((key, index) => {
    const row = document.createElement("div");
    row.className = "summary-row";
    const label = document.createElement("span");
    label.className = "summary-label";
    label.textContent = fieldCopy(key)[0];

    const content = document.createElement("div");
    content.className = "summary-value";
    const value = document.createElement("span");
    value.textContent = displayValue(key, answers[key]);

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "edit-link";
    edit.textContent = t("edit");
    edit.setAttribute("aria-label", `${t("edit")}: ${label.textContent}`);
    edit.addEventListener("click", () => {
      questionIndex = index;
      show("question-screen");
      renderQuestion();
      $("answer-input").focus();
    });

    content.append(value, edit);
    row.append(label, content);
    panel.append(row);
  });

  renderDocument();

  const issues = collectVerificationIssues();
  const box = $("verification-result");
  box.replaceChildren();

  if (issues.length === 0) {
    box.className = "verification-result good";
    box.textContent = t("verificationGood");
  } else {
    box.className = "verification-result warning";
    const heading = document.createElement("p");
    heading.textContent = t("verificationConflict");
    const list = document.createElement("ul");
    list.className = "conflict-list";
    issues.forEach((issue) => {
      const li = document.createElement("li");
      li.textContent = issue.message + " ";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "edit-link";
      btn.textContent = t("edit");
      btn.addEventListener("click", () => {
        questionIndex = issue.fieldIndex;
        show("question-screen");
        renderQuestion();
        $("answer-input").focus();
      });
      li.append(btn);
      if (issue.confirmKey) {
        const keepBtn = document.createElement("button");
        keepBtn.type = "button";
        keepBtn.className = "edit-link";
        keepBtn.textContent = issue.confirmLabel || t("keepAnswerConfirm");
        keepBtn.addEventListener("click", () => {
          confirmedWarnings.add(issue.confirmKey);
          summary();
        });
        li.append(" ", keepBtn);
      }
      list.append(li);
    });
    box.append(heading, list);
  }

  const verified = issues.length === 0;
  const anyDevanagari =
    locale === "hi" ||
    activeForm.fields.some((k) => hasDevanagari(answers[k]) || hasDevanagari(fieldCopy(k)[0]));
  if (anyDevanagari) {
    $("pdf-script-notice").textContent = t("pdfScriptNotice");
    $("pdf-script-notice").classList.remove("hidden");
  } else {
    $("pdf-script-notice").classList.add("hidden");
  }
  $("review-confirm").checked = false;
  $("review-confirm").disabled = !verified;
  $("download-pdf-button").disabled = true;
  $("print-button").disabled = true;
  show("complete-screen");
  const statusMsg = verified ? t("verificationGood") : t("verificationConflict");
  announce(`${t("doneTitle")} ${statusMsg}`);
  if (blindMode && privacyGuardian.hasConsent("tts")) {
    speakText(`${t("doneTitle")} ${statusMsg}`);
  }
}

function renderInspectionResult() {
  const box = $("inspector-result");
  const clearBtn = $("inspector-clear");
  const startBtn = $("inspector-start-btn");
  if (!lastInspection) {
    box.classList.add("hidden");
    clearBtn.classList.add("hidden");
    startBtn.classList.add("hidden");
    box.textContent = "";
    return;
  }
  clearBtn.classList.remove("hidden");
  box.classList.remove("hidden");
  startBtn.classList.add("hidden");

  let msg = "";
  let style = "warning";
  if (lastInspection.status === "fillable") {
    style = "good";
    const names = lastInspection.fieldNames.length
      ? lastInspection.fieldNames.join(", ")
      : "(none extracted)";
    msg = t("inspectorResultFillable")
      .replace("{pages}", lastInspection.pages)
      .replace("{count}", lastInspection.fieldCount)
      .replace("{fields}", names);
    if (lastInspection.hasCompressedObjects && lastInspection.fieldCount === 0) {
      msg += " " + t("inspectorCompressedNotice");
    }
    if (lastInspection.fields?.length > 0) {
      startBtn.classList.remove("hidden");
    }
  } else if (lastInspection.status === "flat") {
    msg = t("inspectorResultFlat").replace("{pages}", lastInspection.pages);
    if (lastInspection.textSamples?.length > 0) {
      const sampleStr = lastInspection.textSamples
        .slice(0, 5)
        .map((s) => `"${s.text}" (${s.x}, ${s.y})`)
        .join("; ");
      msg += " " + t("inspectorFlatCoords").replace("{samples}", sampleStr);
    }
    startBtn.classList.remove("hidden");
  } else if (lastInspection.status === "scanned") {
    msg = t("inspectorResultScanned").replace("{pages}", lastInspection.pages);
  } else if (lastInspection.status === "encrypted") {
    msg = t("inspectorResultEncrypted");
  } else {
    msg = t("inspectorResultInvalid");
  }

  if (lastInspection.aiAnalyzed) msg += ` ${t("geminiFieldNote")}`;
  if (lastInspection.analysisNote) msg += ` ${lastInspection.analysisNote}`;
  box.className = `inspector-result ${style}`;
  box.textContent = msg;
}

function startUploadedForm() {
  if (!lastInspection?.fields?.length) return;
  const customFields = {};
  const pdfDestinations = {};
  const fieldKeys = [];
  lastInspection.fields.forEach((f, idx) => {
    const key = `pdf_field_${idx}`;
    fieldKeys.push(key);
    pdfDestinations[key] = f.name;
    customFields[key] = {
      name: f.name,
      label: f.label || f.name,
      question: f.question || "",
      help: f.help || "",
      type: f.fieldType,
      required: f.required,
      requiredConfidence: f.requiredConfidence,
      options: f.options,
      maxLength: 200
    };
  });
  start({
    id: "uploaded-pdf",
    isUploaded: true,
    templateVersion: "1.0-uploaded",
    sourcePdfStatus: "user-uploaded-fillable",
    fields: fieldKeys,
    customFields,
    pdfDestinations
  });
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function analyzeUploadedFormWithGemini() {
  if (!lastInspection || (!lastInspection.fields?.length && lastInspection.status !== "flat")) return;
  const capabilities = await getAiCapabilities();
  if (!(capabilities.pdfAnalysisConfigured ?? capabilities.aiConfigured)) {
    lastInspection.analysisNote = t("aiFallbackNotice");
    renderInspectionResult();
    if (lastInspection.fields?.length) startUploadedForm();
    return;
  }
  requestConsent("aiFormAnalysis", async () => {
    if (!lastInspection || (!lastInspection.fields?.length && lastInspection.status !== "flat")) return;
    lastInspection.analysisNote = t("aiWorking");
    renderInspectionResult();
    try {
      const isFlatPdf = lastInspection.status === "flat" && !lastInspection.fields?.length;
      let result;
      if (isFlatPdf) {
        if (!uploadedPdfBuffer) throw new Error("The uploaded PDF is no longer available.");
        result = await callSpeakFormAi("/api/analyze-form", {
          locale,
          pdfBase64: arrayBufferToBase64(uploadedPdfBuffer),
          mimeType: "application/pdf"
        });
        lastInspection.fields = (result.fields || []).map((field) => ({
          name: field.name,
          label: field.label || field.name,
          question: field.question || "",
          help: field.help || "",
          fieldType: field.type || "text",
          required: field.required === true,
          requiredConfidence: field.requiredConfidence || "uncertain",
          options: field.options || []
        }));
        if (!lastInspection.fields.length) throw new Error("No fields were detected in this PDF.");
      } else {
        const text = lastInspection.fields.map((field) =>
          `Field name: ${field.name}; type: ${field.fieldType}; options: ${(field.options || []).join(", ")}; required marker: ${field.required ? "present" : "not detected"}`
        ).join("\n");
        result = await callSpeakFormAi("/api/analyze-form", { text, locale });
        const byName = new Map((result.fields || []).map((field) => [String(field.name).trim().toLowerCase(), field]));
        let matched = 0;
        lastInspection.fields = lastInspection.fields.map((field) => {
          const analyzed = byName.get(String(field.name).trim().toLowerCase());
          if (!analyzed) return field;
          matched += 1;
          return {
            ...field,
            label: analyzed.label || field.name,
            question: analyzed.question || "",
            help: analyzed.help || "",
            fieldType: analyzed.type || field.fieldType,
            required: analyzed.required === true,
            requiredConfidence: analyzed.requiredConfidence || "uncertain",
            options: analyzed.options?.length ? analyzed.options : field.options
          };
        });
        if (!matched) throw new Error("No uploaded field names matched the Gemini analysis.");
      }
      lastInspection.fieldNames = lastInspection.fields.map((field) => field.label || field.name);
      lastInspection.aiAnalyzed = true;
      lastInspection.analysisNote = "";
    } catch {
      lastInspection.analysisNote = lastInspection.status === "flat"
        ? t("flatPdfAnalysisFailed")
        : t("aiFallbackNotice");
    }
    renderInspectionResult();
    if (lastInspection.fields?.length) startUploadedForm();
  }, $("inspector-start-btn"), () => {
    if (lastInspection) lastInspection.analysisNote = t("consentDeclinedNotice");
    renderInspectionResult();
    startUploadedForm();
  });
}

$("inspector-start-btn").addEventListener("click", analyzeUploadedFormWithGemini);

$("pdf-file-input").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const box = $("inspector-result");
  box.className = "inspector-result";
  box.textContent = t("loadingPdf");
  box.classList.remove("hidden");
  try {
    const buffer = await file.arrayBuffer();
    uploadedPdfBuffer = buffer;
    lastInspection = await inspectPdfBufferAsync(buffer);
  } catch {
    uploadedPdfBuffer = null;
    lastInspection = { status: "invalid", pages: 0, fieldCount: 0, fieldNames: [] };
  }
  renderInspectionResult();
});

$("inspector-clear").addEventListener("click", () => {
  lastInspection = null;
  uploadedPdfBuffer = null;
  $("pdf-file-input").value = "";
  renderInspectionResult();
});

$("language-select").addEventListener("change", (event) => selectLocale(event.target.value));

$("theme-toggle").addEventListener("click", () =>
  theme(document.documentElement.dataset.theme === "dark" ? "light" : "dark")
);

$("blind-toggle").addEventListener("click", () => {
  blindMode = !blindMode;
  $("blind-toggle").setAttribute("aria-pressed", String(blindMode));
  sharedCopy();
  if (blindMode) {
    setVoiceStatus(t("blindHelp"));
    announce(t("blindHelp"));
    if (activeForm && !$("question-screen").classList.contains("hidden")) {
      readCurrentQuestion($("blind-toggle"), true);
    }
  }
});

$("contrast-toggle").addEventListener("click", () => {
  contrast(!highContrast);
  sharedCopy();
});

$("clear-session").addEventListener("click", clearSession);

$("answer-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const key = activeForm.fields[questionIndex];
  const value = readCurrentControlValue(key);
  const problem = validateAnswer(key, value);
  if (problem) {
    showValidation(problem);
    return;
  }
  answers[key] = value;
  if (questionIndex < activeForm.fields.length - 1) {
    questionIndex++;
    renderQuestion();
    $("answer-input")?.focus();
    return;
  }
  summary();
});

$("back-button").addEventListener("click", () => {
  if (questionIndex > 0) {
    const key = activeForm.fields[questionIndex];
    answers[key] = readCurrentControlValue(key);
    questionIndex--;
    renderQuestion();
    $("answer-input")?.focus();
  }
});

$("repeat-button").addEventListener("click", () => readCurrentQuestion($("repeat-button")));
$("read-question").addEventListener("click", () => readCurrentQuestion($("read-question")));
$("pause-speech").addEventListener("click", () => {
  if (cloudSpeechAudio) {
    if (cloudSpeechAudio.paused) {
      cloudSpeechAudio.play().catch(() => setVoiceStatus(t("ttsUnavailable")));
      $("pause-speech").textContent = t("pauseSpeech");
    } else {
      cloudSpeechAudio.pause();
      $("pause-speech").textContent = t("resumeSpeech");
    }
    return;
  }
  if (ttsProvider.isPaused()) {
    ttsProvider.resume();
    $("pause-speech").textContent = t("pauseSpeech");
  } else if (ttsProvider.pause()) {
    $("pause-speech").textContent = t("resumeSpeech");
  }
});
$("stop-speech").addEventListener("click", () => {
  stopCloudSpeech();
  ttsProvider.cancel();
  setSpeechPlaybackUi(false);
});
$("explain-question").addEventListener("click", async () => {
  if (!activeForm) return;
  const key = activeForm.fields[questionIndex];
  const local = explanationProvider.explain({
    fieldKey: key,
    locale,
    catalog: fieldExplanations,
    fallback: t("explanationUnavailable")
  });
  const box = $("explanation-box");
  const showLocal = (notice = "") => {
    box.textContent = [local.text, notice].filter(Boolean).join(" ");
    box.classList.remove("hidden");
    if (blindMode && privacyGuardian.hasConsent("tts")) speakText(box.textContent);
  };
  const capabilities = await getAiCapabilities();
  if (!capabilities.aiConfigured) {
    showLocal();
    return;
  }
  requestConsent("aiExplanation", async () => {
    box.textContent = t("aiWorking");
    box.classList.remove("hidden");
    try {
      const result = await callSpeakFormAi("/api/explain-term", {
        term: fieldCopy(key)[0],
        context: formTitleText(activeForm),
        locale
      });
      box.textContent = result.explanation || local.text;
      if (blindMode && privacyGuardian.hasConsent("tts")) speakText(box.textContent);
    } catch {
      showLocal(t("aiFallbackNotice"));
    }
  }, $("explain-question"), () => showLocal(t("consentDeclinedNotice")));
});
$("listen-answer").addEventListener("click", () => askForMicConsent($("listen-answer")));
$("type-instead").addEventListener("click", () => {
  stopMicrophoneCapture(true);
  sttProvider.abort();
  $("listen-answer").classList.remove("hidden");
  $("stop-listening").classList.add("hidden");
  $("answer-input")?.focus();
});
$("question-start-over").addEventListener("click", () => {
  stopMicrophoneCapture(true);
  sttProvider.abort();
  ttsProvider.cancel();
  activeForm = null;
  answers = {};
  revokePdfUrl();
  show("home-screen");
});
$("stop-listening").addEventListener("click", () => {
  if (activeRecorder) stopMicrophoneCapture(false);
  else sttProvider.stop();
});

$("voice-consent-accept").addEventListener("click", () => {
  if (pendingConsent?.kind) {
    privacyGuardian.grant(pendingConsent.kind);
  }
  $("voice-consent-dialog").close();
  const action = pendingConsent?.action;
  pendingConsent = null;
  action?.();
});

$("voice-consent-decline").addEventListener("click", () => {
  const declineAction = pendingConsent?.declineAction;
  pendingConsent = null;
  $("voice-consent-dialog").close();
  setVoiceStatus(t("consentDeclinedNotice"));
  announce(t("consentDeclinedNotice"));
  if (lastDialogTrigger && typeof lastDialogTrigger.focus === "function") {
    lastDialogTrigger.focus();
  } else {
    $("answer-input")?.focus();
  }
  declineAction?.();
});

$("readback-button").addEventListener("click", () => readAllAnswers($("readback-button")));

$("review-confirm").addEventListener("change", (event) => {
  const ready = event.target.checked && collectVerificationIssues().length === 0;
  $("download-pdf-button").disabled = !ready;
  $("print-button").disabled = !ready;
  if (ready) {
    buildAndPreviewPdf();
    announce(t("reviewConfirmedAnnouncement"));
    if (blindMode && privacyGuardian.hasConsent("tts")) speakText(t("reviewConfirmedAnnouncement"));
  } else {
    revokePdfUrl();
    $("pdf-script-notice").classList.add("hidden");
    announce(t("reviewUnconfirmedAnnouncement"));
    if (blindMode && privacyGuardian.hasConsent("tts")) speakText(t("reviewUnconfirmedAnnouncement"));
  }
});

$("download-pdf-button").addEventListener("click", () => {
  if (!currentPdfUrl || !activeForm) return;
  const link = document.createElement("a");
  link.href = currentPdfUrl;
  link.download = `speakform-${activeForm.id}-draft.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
});

$("speech-rate").addEventListener("input", (event) =>
  event.target.setAttribute("aria-valuetext", `${event.target.value}x`)
);

$("back-home").addEventListener("click", () => {
  stopMicrophoneCapture(true);
  sttProvider.abort();
  ttsProvider.cancel();
  activeForm = null;
  revokePdfUrl();
  show("home-screen");
});

$("brand-home").addEventListener("click", (event) => {
  event.preventDefault();
  stopMicrophoneCapture(true);
  sttProvider.abort();
  ttsProvider.cancel();
  activeForm = null;
  answers = {};
  revokePdfUrl();
  show("home-screen");
});

$("start-over-button").addEventListener("click", () => {
  stopMicrophoneCapture(true);
  sttProvider.abort();
  ttsProvider.cancel();
  activeForm = null;
  answers = {};
  revokePdfUrl();
  show("home-screen");
});

$("change-answer-button").addEventListener("click", () => {
  questionIndex = 0;
  revokePdfUrl();
  show("question-screen");
  renderQuestion();
  $("answer-input").focus();
});

$("print-button").addEventListener("click", () => window.print());

$("privacy-button").addEventListener("click", () => {
  lastDialogTrigger = $("privacy-button");
  $("privacy-dialog").showModal();
});

$("privacy-close").addEventListener("click", () => {
  $("privacy-dialog").close();
  lastDialogTrigger?.focus();
});

$("privacy-dialog").addEventListener("click", (event) => {
  if (event.target === $("privacy-dialog")) {
    $("privacy-dialog").close();
    lastDialogTrigger?.focus();
  }
});

$("voice-consent-dialog").addEventListener("cancel", () => {
  pendingConsent = null;
});

$("voice-consent-dialog").addEventListener("click", (event) => {
  if (event.target === $("voice-consent-dialog")) {
    $("voice-consent-dialog").close();
    pendingConsent = null;
    lastDialogTrigger?.focus();
  }
});

loadVoices();
ttsProvider.onVoicesChanged(loadVoices);
updateVoiceSupportUi();

window.addEventListener("pagehide", () => {
  stopMicrophoneCapture(true);
  sttProvider.abort();
  stopCloudSpeech();
  ttsProvider.cancel();
  revokePdfUrl();
  privacyGuardian.reset();
  uploadedPdfBuffer = null;
  answers = {};
});

try {
  const saved = localStorage.getItem("speakform-theme");
  theme(
    saved === "light" || saved === "dark"
      ? saved
      : matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light",
    false
  );
  contrast(localStorage.getItem("speakform-contrast") === "high", false);
} catch {
  theme("light", false);
  contrast(false, false);
}

try {
  const savedLocale = localStorage.getItem("speakform-locale");
  if (["en", "hi", "hi-Latn", "bn", "ta", "te", "mr", "gu"].includes(savedLocale)) locale = savedLocale;
} catch {}
applyLocale();
updatePageScrollProgress();
if (regionalLanguageNames[locale]) ensureTranslatedCatalog(locale).then(() => {
  if (copy[locale] && $("language-select").value === locale) applyLocale();
});

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((registration) => {
    registration.update().catch(() => {});
  }).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) location.reload();
  }, { once: true });
}
