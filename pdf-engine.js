(function () {
  const encoder = new TextEncoder();

  // Basic Devanagari-to-Latin transliteration for WinAnsi PDF fallback only.
  // User answers in memory are never modified.
  const DEVANAGARI_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh",
    "ष": "sh", "स": "s", "ह": "h", "ळ": "l",
    "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f"
  };

  const DEVANAGARI_VOWELS = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo",
    "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o"
  };

  const DEVANAGARI_MATRAS = {
    "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo",
    "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o",
    "ं": "n", "ँ": "n", "ः": "h", "्": ""
  };

  const DEVANAGARI_DIGITS = {
    "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
    "५": "5", "६": "6", "७": "7", "८": "8", "९": "9"
  };

  function hasDevanagari(text) {
    return /[\u0900-\u097F]/.test(String(text || ""));
  }

  function transliterateDevanagari(text) {
    const input = String(text || "");
    let out = "";
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      const next = input[i + 1];
      if (DEVANAGARI_DIGITS[ch]) {
        out += DEVANAGARI_DIGITS[ch];
        continue;
      }
      if (DEVANAGARI_VOWELS[ch]) {
        out += DEVANAGARI_VOWELS[ch];
        continue;
      }
      if (ch === "।") {
        out += ".";
        continue;
      }
      if (ch === "॥") {
        out += ".";
        continue;
      }
      // Check nukta combinations (2-char)
      if (next === "़" && DEVANAGARI_CONSONANTS[ch + next]) {
        const base = DEVANAGARI_CONSONANTS[ch + next];
        i++;
        const after = input[i + 1];
        if (after === "्") {
          out += base;
          i++;
        } else if (DEVANAGARI_MATRAS[after] !== undefined) {
          out += base + DEVANAGARI_MATRAS[after];
          i++;
        } else {
          out += base + "a";
        }
        continue;
      }
      if (DEVANAGARI_CONSONANTS[ch]) {
        const base = DEVANAGARI_CONSONANTS[ch];
        if (next === "्") {
          out += base;
          i++;
        } else if (DEVANAGARI_MATRAS[next] !== undefined) {
          out += base + DEVANAGARI_MATRAS[next];
          i++;
        } else {
          out += base + "a";
        }
        continue;
      }
      if (DEVANAGARI_MATRAS[ch] !== undefined) {
        out += DEVANAGARI_MATRAS[ch];
        continue;
      }
      if (ch === "़") continue;
      out += ch;
    }
    return out;
  }

  function toPdfWinAnsi(text) {
    let str = String(text || "");
    const usedTransliteration = hasDevanagari(str);
    if (usedTransliteration) {
      str = transliterateDevanagari(str);
    }
    // Replace common typographic punctuation with ASCII equivalents
    str = str
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\u2026/g, "...")
      .replace(/\u00A0/g, " ");

    const replacedUnsupportedChars = /[^\x20-\x7E\xA1-\xFF]/.test(str);
    // Strip any remaining characters outside printable WinAnsi range
    str = str.replace(/[^\x20-\x7E\xA1-\xFF]/g, "?");
    return { text: str, usedTransliteration, replacedUnsupportedChars };
  }

  function pdfEscape(str) {
    return str.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  }

  function wrapLines(text, maxChars) {
    const paragraphs = String(text || "").split(/\r?\n/);
    const lines = [];
    for (const para of paragraphs) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      if (!words.length) {
        lines.push("");
        continue;
      }
      let current = "";
      for (const word of words) {
        if (!current) {
          if (word.length <= maxChars) {
            current = word;
          } else {
            for (let i = 0; i < word.length; i += maxChars) {
              lines.push(word.slice(i, i + maxChars));
            }
          }
        } else if (current.length + 1 + word.length <= maxChars) {
          current += " " + word;
        } else {
          lines.push(current);
          if (word.length <= maxChars) {
            current = word;
          } else {
            for (let i = 0; i < word.length; i += maxChars) {
              const chunk = word.slice(i, i + maxChars);
              if (i + maxChars >= word.length) current = chunk;
              else lines.push(chunk);
            }
          }
        }
      }
      if (current) lines.push(current);
    }
    return lines;
  }

  /**
   * Generates a real, multi-page A4 PDF 1.4 draft in memory.
   * Returns { blob, usedTransliteration }.
   */
  function generateDraftPdf({ title, notice, rows, footer }) {
    let usedTransliteration = false;
    let replacedUnsupportedChars = false;
    const convert = (val) => {
      const res = toPdfWinAnsi(val);
      if (res.usedTransliteration) usedTransliteration = true;
      if (res.replacedUnsupportedChars) replacedUnsupportedChars = true;
      return res.text;
    };

    const pageWidth = 595;
    const pageHeight = 842;
    const marginX = 50;
    const topY = 785;
    const bottomY = 60;

    const commands = [];
    let currentPageCmds = [];
    let y = topY;

    const startNewPage = () => {
      if (currentPageCmds.length) commands.push(currentPageCmds.join("\n"));
      currentPageCmds = [];
      y = topY;
    };

    const ensureSpace = (neededHeight) => {
      if (y - neededHeight < bottomY) {
        startNewPage();
      }
    };

    const drawTextLine = (font, size, x, lineY, text, gray = 0.08) => {
      const safe = pdfEscape(text);
      currentPageCmds.push(
        `BT /${font} ${size} Tf ${gray.toFixed(2)} g 1 0 0 1 ${x} ${lineY} Tm (${safe}) Tj ET`
      );
    };

    const drawRule = (ruleY) => {
      currentPageCmds.push(`0.82 G 0.7 w ${marginX} ${ruleY} m ${pageWidth - marginX} ${ruleY} l S`);
    };

    // Header / Draft notice
    const noticeLines = wrapLines(convert(notice), 82);
    for (const line of noticeLines) {
      ensureSpace(16);
      drawTextLine("F2", 9.5, marginX, y, line, 0.32);
      y -= 14;
    }
    y -= 6;

    // Title
    const titleLines = wrapLines(convert(title), 46);
    for (const line of titleLines) {
      ensureSpace(24);
      drawTextLine("F2", 18, marginX, y, line, 0.05);
      y -= 23;
    }
    y -= 6;
    drawRule(y);
    y -= 20;

    // Rows
    for (const row of rows) {
      const labelLines = wrapLines(convert(row.label), 78);
      const valueLines = wrapLines(convert(row.value), 72);
      const blockHeight = labelLines.length * 14 + valueLines.length * 16 + 18;
      ensureSpace(blockHeight);

      for (const line of labelLines) {
        drawTextLine("F2", 10.5, marginX, y, line, 0.30);
        y -= 14;
      }
      for (const line of valueLines) {
        drawTextLine("F1", 12, marginX, y, line, 0.06);
        y -= 16;
      }
      y -= 6;
      drawRule(y);
      y -= 14;
    }

    if (footer) {
      const footerLines = wrapLines(convert(footer), 84);
      ensureSpace(footerLines.length * 13 + 12);
      y -= 6;
      for (const line of footerLines) {
        drawTextLine("F1", 9, marginX, y, line, 0.38);
        y -= 13;
      }
    }

    if (currentPageCmds.length) {
      commands.push(currentPageCmds.join("\n"));
    }

    // Build PDF objects
    const objects = [];
    const addObject = (body) => {
      objects.push(body);
      return objects.length;
    };

    const fontRegularId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const fontBoldId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const pagesId = addObject(""); // placeholder
    const pageIds = [];

    for (const streamContent of commands) {
      const streamBytes = encoder.encode(streamContent);
      const contentId = addObject(`<< /Length ${streamBytes.length} >>\nstream\n${streamContent}\nendstream`);
      const pageId = addObject(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }

    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
    const catalogId = addObject(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

    const chunks = [];
    let byteOffset = 0;
    const pushChunk = (str) => {
      const bytes = encoder.encode(str);
      chunks.push(bytes);
      byteOffset += bytes.length;
    };

    pushChunk("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");
    const offsets = [0];
    for (let i = 0; i < objects.length; i++) {
      offsets.push(byteOffset);
      pushChunk(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
    }

    const xrefOffset = byteOffset;
    pushChunk(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
    for (let i = 1; i <= objects.length; i++) {
      pushChunk(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
    }
    pushChunk(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
    const pdfBytes = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of chunks) {
      pdfBytes.set(c, pos);
      pos += c.length;
    }

    return {
      blob: new Blob([pdfBytes], { type: "application/pdf" }),
      usedTransliteration,
      replacedUnsupportedChars
    };
  }

  function parseFieldDescriptors(latin) {
    const fields = [];
    const seen = new Set();
    // Match widget/field dictionaries containing /FT and /T
    const dictRegex = /<<(?:[^<>]|<<[^<>]*>>){0,900}>>/g;
    let dictMatch;
    while ((dictMatch = dictRegex.exec(latin)) !== null && fields.length < 30) {
      const dict = dictMatch[0];
      const ftMatch = dict.match(/\/FT\s*\/(Tx|Btn|Ch|Sig)\b/);
      const tMatch = dict.match(/\/T\s*\(([^()\\]{1,80})\)/);
      if (!ftMatch || !tMatch) continue;

      const name = tMatch[1].trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);

      const ffMatch = dict.match(/\/Ff\s+(\d+)/);
      const flags = ffMatch ? Number(ffMatch[1]) : 0;
      const required = Boolean(flags & 2); // PDF spec bit 2 = Required

      let fieldType = "text";
      if (ftMatch[1] === "Btn") {
        // Bit 16 (32768) = Radio, Bit 17 (65536) = Pushbutton
        if (flags & 65536) continue;
        fieldType = flags & 32768 ? "radio" : "checkbox";
      } else if (ftMatch[1] === "Ch") {
        fieldType = "dropdown";
      } else if (ftMatch[1] === "Sig") {
        fieldType = "text";
      }

      const options = [];
      const optMatch = dict.match(/\/Opt\s*\[([^\]]{1,400})\]/);
      if (optMatch) {
        const optItems = optMatch[1].match(/\(([^()\\]{1,60})\)/g) || [];
        for (const item of optItems) {
          options.push(item.slice(1, -1).trim());
        }
      }

      fields.push({ name, fieldType, required, options });
    }
    return fields;
  }

  function extractFlatTextCoordinates(latin) {
    const samples = [];
    const tmTjRegex = /([-\d.]+)\s+([-\d.]+)\s+Tm[\s\S]{0,120}?\(([^()\\]{2,60})\)\s*Tj/g;
    let m;
    while ((m = tmTjRegex.exec(latin)) !== null && samples.length < 12) {
      const text = m[3].trim();
      if (text) {
        samples.push({
          text,
          x: Math.round(Number(m[1])),
          y: Math.round(Number(m[2]))
        });
      }
    }
    return samples;
  }

  /**
   * Inspects an uploaded PDF in memory to determine whether it is fillable,
   * flat text, scanned/image-only, encrypted, or invalid.
   */
  function inspectPdfBuffer(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 8) {
      return { status: "invalid", pages: 0, fieldCount: 0, fieldNames: [], fields: [], textSamples: [] };
    }
    const bytes = new Uint8Array(arrayBuffer);
    const latin = new TextDecoder("latin1").decode(bytes);
    if (!latin.slice(0, 1024).includes("%PDF-")) {
      return { status: "invalid", pages: 0, fieldCount: 0, fieldNames: [], fields: [], textSamples: [] };
    }
    if (/\/Encrypt\b/.test(latin)) {
      return { status: "encrypted", pages: 0, fieldCount: 0, fieldNames: [], fields: [], textSamples: [] };
    }

    // Count pages (/Type /Page not followed by s)
    const pageMatches = latin.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
    const pages = pageMatches ? pageMatches.length : 1;

    const hasAcroForm = /\/AcroForm\b/.test(latin);
    const hasCompressedObjects = /\/ObjStm\b/.test(latin);
    const fields = parseFieldDescriptors(latin);
    const fieldNames = fields.map((f) => f.name);

    if (hasAcroForm || fields.length > 0) {
      return {
        status: "fillable",
        pages,
        fieldCount: fields.length,
        fieldNames,
        fields,
        hasCompressedObjects,
        textSamples: []
      };
    }

    const hasFonts = /\/Type\s*\/Font\b|\/Font\b/.test(latin);
    const hasTextOps = /\bBT\b[\s\S]{0,400}?\bTj\b|\bTJ\b/.test(latin);
    const hasImages = /\/Subtype\s*\/Image\b/.test(latin);

    if (hasFonts || hasTextOps) {
      const textSamples = extractFlatTextCoordinates(latin);
      return {
        status: "flat",
        pages,
        fieldCount: 0,
        fieldNames: [],
        fields: [],
        hasImages,
        hasCompressedObjects,
        textSamples
      };
    }

    return {
      status: "scanned",
      pages,
      fieldCount: 0,
      fieldNames: [],
      fields: [],
      hasImages,
      hasCompressedObjects,
      textSamples: []
    };
  }

  async function inspectPdfBufferAsync(arrayBuffer) {
    const lib = typeof window !== "undefined" ? window.PDFLib : null;
    if (!lib) {
      return inspectPdfBuffer(arrayBuffer);
    }
    if (!arrayBuffer || arrayBuffer.byteLength < 8) {
      return { status: "invalid", pages: 0, fieldCount: 0, fieldNames: [], fields: [], textSamples: [] };
    }
    const bytes = new Uint8Array(arrayBuffer);
    const latin = new TextDecoder("latin1").decode(bytes);
    if (!latin.slice(0, 1024).includes("%PDF-")) {
      return { status: "invalid", pages: 0, fieldCount: 0, fieldNames: [], fields: [], textSamples: [] };
    }

    try {
      const pdfDoc = await lib.PDFDocument.load(bytes, { ignoreEncryption: false });
      const pages = pdfDoc.getPageCount();
      const form = pdfDoc.getForm();
      const rawFields = form.getFields();

      if (rawFields.length > 0) {
        const fields = rawFields.slice(0, 50).map((f) => {
          const name = f.getName();
          let fieldType = "text";
          let options = [];
          if (f instanceof lib.PDFCheckBox) {
            fieldType = "checkbox";
          } else if (f instanceof lib.PDFRadioGroup) {
            fieldType = "radio";
            options = f.getOptions();
          } else if (f instanceof lib.PDFDropdown || f instanceof lib.PDFOptionList) {
            fieldType = "dropdown";
            options = f.getOptions();
          }
          let required = false;
          try {
            required = Boolean(f.isRequired?.());
          } catch {}
          return { name, fieldType, required, options };
        });

        return {
          status: "fillable",
          pages,
          fieldCount: fields.length,
          fieldNames: fields.map((f) => f.name),
          fields,
          hasCompressedObjects: false,
          textSamples: []
        };
      }

      const hasFonts = /\/Type\s*\/Font\b|\/Font\b/.test(latin);
      const hasTextOps = /\bBT\b[\s\S]{0,400}?\bTj\b|\bTJ\b/.test(latin);
      const hasImages = /\/Subtype\s*\/Image\b/.test(latin);
      if (hasFonts || hasTextOps) {
        return {
          status: "flat",
          pages,
          fieldCount: 0,
          fieldNames: [],
          fields: [],
          hasImages,
          hasCompressedObjects: /\/ObjStm\b/.test(latin),
          textSamples: extractFlatTextCoordinates(latin)
        };
      }
      return {
        status: "scanned",
        pages,
        fieldCount: 0,
        fieldNames: [],
        fields: [],
        hasImages,
        hasCompressedObjects: false,
        textSamples: []
      };
    } catch (err) {
      const msg = String(err?.message || "").toLowerCase();
      if (msg.includes("encrypt")) {
        return { status: "encrypted", pages: 0, fieldCount: 0, fieldNames: [], fields: [], textSamples: [] };
      }
      return inspectPdfBuffer(arrayBuffer);
    }
  }

  async function fillOriginalPdf(arrayBuffer, fieldValues, fieldDescriptors = []) {
    const lib = typeof window !== "undefined" ? window.PDFLib : null;
    if (!lib) {
      throw new Error("PDFLib is not loaded");
    }
    const pdfDoc = await lib.PDFDocument.load(new Uint8Array(arrayBuffer));
    const form = pdfDoc.getForm();
    let usedTransliteration = false;
    let replacedUnsupportedChars = false;
    const unfilledFields = [];

    const convert = (val) => {
      const res = toPdfWinAnsi(val);
      if (res.usedTransliteration) usedTransliteration = true;
      if (res.replacedUnsupportedChars) replacedUnsupportedChars = true;
      return res.text;
    };

    for (const desc of fieldDescriptors) {
      const val = fieldValues[desc.name];
      if (val === undefined || String(val).trim() === "") continue;
      try {
        const field = form.getField(desc.name);
        if (field instanceof lib.PDFCheckBox) {
          if (val === "yes" || val === true) field.check();
          else field.uncheck();
        } else if (field instanceof lib.PDFRadioGroup || field instanceof lib.PDFDropdown || field instanceof lib.PDFOptionList) {
          field.select(String(val));
        } else if (field instanceof lib.PDFTextField) {
          field.setText(convert(String(val)));
        } else {
          unfilledFields.push(desc.name);
        }
      } catch {
        unfilledFields.push(desc.name);
      }
    }

    const outBytes = await pdfDoc.save();
    return {
      blob: new Blob([outBytes], { type: "application/pdf" }),
      usedTransliteration,
      replacedUnsupportedChars,
      unfilledFields
    };
  }

  window.SpeakFormPdfEngine = {
    generateDraftPdf,
    inspectPdfBuffer,
    inspectPdfBufferAsync,
    fillOriginalPdf,
    hasDevanagari
  };
})();
