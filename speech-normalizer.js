(function () {
  const DEV_DIGITS = {
    "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
    "५": "5", "६": "6", "७": "7", "८": "8", "९": "9"
  };

  function convertDevanagariDigits(text) {
    return String(text || "").replace(/[०-९]/g, (d) => DEV_DIGITS[d] || d);
  }

  const MONTHS = {
    january: 1, jan: 1, "जनवरी": 1, janvari: 1, janwari: 1,
    february: 2, feb: 2, "फ़रवरी": 2, "फरवरी": 2, farvari: 2, farwari: 2,
    march: 3, mar: 3, "मार्च": 3,
    april: 4, apr: 4, "अप्रैल": 4, aprail: 4,
    may: 5, "मई": 5, mai: 5,
    june: 6, jun: 6, "जून": 6, joon: 6,
    july: 7, jul: 7, "जुलाई": 7, julaai: 7,
    august: 8, aug: 8, "अगस्त": 8, agast: 8,
    september: 9, sep: 9, sept: 9, "सितंबर": 9, "सितम्बर": 9, sitambar: 9,
    october: 10, oct: 10, "अक्टूबर": 10, aktoobar: 10, actuber: 10,
    november: 11, nov: 11, "नवंबर": 11, "नवम्बर": 11, navambar: 11,
    december: 12, dec: 12, "दिसंबर": 12, "दिसम्बर": 12, disambar: 12
  };

  const DIGIT_WORDS = {
    zero: "0", oh: "0", "शून्य": "0", shunya: "0", sifar: "0",
    one: "1", "एक": "1", ek: "1",
    two: "2", "दो": "2", do: "2",
    three: "3", "तीन": "3", teen: "3",
    four: "4", "चार": "4", chaar: "4", char: "4",
    five: "5", "पाँच": "5", "पांच": "5", paanch: "5", panch: "5",
    six: "6", "छह": "6", "छः": "6", chhah: "6", chhe: "6",
    seven: "7", "सात": "7", saat: "7", sat: "7",
    eight: "8", "आठ": "8", aath: "8", ath: "8",
    nine: "9", "नौ": "9", nau: "9"
  };

  const NUMBER_WORDS = {
    zero: 0, "शून्य": 0, shunya: 0,
    one: 1, "एक": 1, ek: 1,
    two: 2, "दो": 2, do: 2,
    three: 3, "तीन": 3, teen: 3,
    four: 4, "चार": 4, chaar: 4, char: 4,
    five: 5, "पाँच": 5, "पांच": 5, paanch: 5, panch: 5,
    six: 6, "छह": 6, chhah: 6, chhe: 6,
    seven: 7, "सात": 7, saat: 7,
    eight: 8, "आठ": 8, aath: 8,
    nine: 9, "नौ": 9, nau: 9,
    ten: 10, "दस": 10, das: 10,
    eleven: 11, "ग्यारह": 11, gyaarah: 11, gyarah: 11,
    twelve: 12, "बारह": 12, baarah: 12, barah: 12,
    thirteen: 13, "तेरह": 13, terah: 13,
    fourteen: 14, "चौदह": 14, chaudah: 14,
    fifteen: 15, "पंद्रह": 15, pandrah: 15,
    sixteen: 16, "सोलह": 16, solah: 16,
    seventeen: 17, "सत्रह": 17, satrah: 17,
    eighteen: 18, "अठारह": 18, atharah: 18,
    nineteen: 19, "उन्नीस": 19, unnees: 19,
    twenty: 20, "बीस": 20, bees: 20,
    "इक्कीस": 21, ikkees: 21,
    "बाईस": 22, baais: 22,
    "तेईस": 23, teeis: 23,
    "चौबीस": 24, chaubees: 24,
    twentyfive: 25, "पच्चीस": 25, pachchees: 25,
    thirty: 30, "तीस": 30, tees: 30,
    "पैंतीस": 35, paintees: 35,
    forty: 40, "चालीस": 40, chaalis: 40,
    "पैंतालीस": 45, paintaalis: 45,
    fifty: 50, "पचास": 50, pachaas: 50, pachas: 50,
    "पचपन": 55, pachpan: 55,
    sixty: 60, "साठ": 60, saath: 60,
    "पैंसठ": 65, painsath: 65,
    seventy: 70, "सत्तर": 70, sattar: 70,
    "पचहत्तर": 75, pachhattar: 75,
    eighty: 80, "अस्सी": 80, assi: 80,
    "पचासी": 85, pachaasi: 85,
    ninety: 90, "नब्बे": 90, nabbe: 90,
    "पचानवे": 95, pachaanve: 95,
    dedh: 1.5, "डेढ़": 1.5,
    dhai: 2.5, "ढाई": 2.5,
    first: 1, second: 2, third: 3, fourth: 4, fifth: 5,
    sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10
  };

  const SCALES = {
    hundred: 100, "सौ": 100, sau: 100,
    thousand: 1000, "हज़ार": 1000, "हजार": 1000, hazaar: 1000, hazar: 1000,
    lakh: 100000, lac: 100000, "लाख": 100000,
    crore: 10000000, "करोड़": 10000000, karod: 10000000
  };

  function isValidDateParts(year, month, day) {
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return false;
    }
    const d = new Date(year, month - 1, day);
    return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
  }

  function formatIsoDate(year, month, day) {
    if (!isValidDateParts(year, month, day)) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function normalizeSpokenDate(transcript) {
    const clean = convertDevanagariDigits(transcript).trim();
    if (!clean) return null;

    // 1. ISO YYYY-MM-DD
    let m = clean.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) return formatIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));

    // 2. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
    m = clean.match(/^(\d{1,2})[-/.\s]+(\d{1,2})[-/.\s]+(\d{4})$/);
    if (m) return formatIsoDate(Number(m[3]), Number(m[2]), Number(m[1]));

    // 3. Tokenize for month names (e.g., "14 August 1960", "14 अगस्त 1960", "August 14, 1960")
    const tokens = clean
      .replace(/[,।]/g, " ")
      .replace(/(\d+)(st|nd|rd|th)\b/gi, "$1")
      .split(/\s+/)
      .filter(Boolean);

    if (tokens.length >= 3) {
      let month = null;
      const nums = [];
      for (const tok of tokens) {
        const lower = tok.toLowerCase();
        if (MONTHS[lower] && month === null) {
          month = MONTHS[lower];
        } else if (/^\d+$/.test(tok)) {
          nums.push(Number(tok));
        } else if (NUMBER_WORDS[lower] !== undefined) {
          nums.push(NUMBER_WORDS[lower]);
        }
      }
      if (month !== null && nums.length >= 2) {
        const year = nums.find((n) => n >= 1900 && n <= 2100);
        const day = nums.find((n) => n >= 1 && n <= 31 && n !== year);
        if (year && day) return formatIsoDate(year, month, day);
      }
    }

    return null;
  }

  function normalizeSpokenNumber(transcript) {
    const clean = convertDevanagariDigits(transcript).trim();
    if (!clean) return null;

    // Direct numeric string (with optional commas/spaces/rupee words)
    const stripped = clean
      .replace(/^(rs\.?|inr|rupees|रुपये|रुपए)\s*/i, "")
      .replace(/\s*(rs\.?|inr|rupees|रुपये|रुपए)$/i, "")
      .replace(/,/g, "")
      .trim();

    if (/^\d+(\.\d+)?$/.test(stripped)) {
      return stripped;
    }

    const tokens = stripped.toLowerCase().replace(/-/g, " ").split(/\s+/).filter(Boolean);
    let total = 0;
    let current = 0;
    let matchedAny = false;

    for (const tok of tokens) {
      if (tok === "and" || tok === "और" || tok === "aur") continue;
      if (/^\d+(\.\d+)?$/.test(tok)) {
        current += Number(tok);
        matchedAny = true;
      } else if (NUMBER_WORDS[tok] !== undefined) {
        current += NUMBER_WORDS[tok];
        matchedAny = true;
      } else if (SCALES[tok] !== undefined) {
        const scale = SCALES[tok];
        if (current === 0) current = 1;
        if (scale === 100) {
          current *= scale;
        } else {
          total += Math.round(current * scale);
          current = 0;
        }
        matchedAny = true;
      } else {
        return null;
      }
    }

    if (!matchedAny) return null;
    return String(Math.round(total + current));
  }

  function normalizeSpokenPhone(transcript) {
    const clean = convertDevanagariDigits(transcript).trim();
    if (!clean) return null;

    const tokens = clean.split(/[\s-]+/).filter(Boolean);
    let digits = "";
    for (const tok of tokens) {
      const lower = tok.toLowerCase();
      if (/^\+?\d+$/.test(tok)) {
        digits += tok.replace(/\+/g, "");
      } else if (DIGIT_WORDS[lower] !== undefined) {
        digits += DIGIT_WORDS[lower];
      } else {
        return null;
      }
    }
    return digits.length >= 6 ? digits : null;
  }

  window.SpeakFormNormalizer = {
    convertDevanagariDigits,
    normalizeSpokenDate,
    normalizeSpokenNumber,
    normalizeSpokenPhone
  };
})();
