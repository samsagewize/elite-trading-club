// Identifies a Pokémon or One Piece card from a photo. Fast path: Gemini
// flash-lite with a short timeout, falling back to flash. (The previous
// default model name hung until the 45s timeout — scan felt stuck.)
const { send, fetchWithTimeout } = require("./_lib");

const SCHEMA = {
  type: "object",
  properties: {
    game: { type: "string", enum: ["pokemon", "onepiece", "other", "unknown"] },
    name: { type: "string", description: "Card name exactly as printed" },
    number: { type: "string", description: "Collector number as printed, e.g. '223/197' or 'OP01-024'. Empty if unreadable." },
    set: { type: "string", description: "Set name or code if visible/confident. Empty if unsure." },
    variant: { type: "string", description: "Full Art, Alternate Art, Reverse Holo, Manga, 1st Edition, Regional Finalist, etc. Empty if none." },
    language: { type: "string" },
    graded: { type: "string", description: "If in a graded slab, e.g. 'PSA 10' or 'CGC 9.5'. Empty if raw." },
    confidence: { type: "number", description: "0 to 1" },
    notes: { type: "string" },
  },
  required: ["game","name","number","set","variant","language","graded","confidence","notes"],
};

const PROMPT = `Identify this trading card photo fast. Only Pokémon TCG and One Piece Card Game.
Read name, collector number (Pokémon "125/197"; One Piece "OP01-024","ST10-005","P-001"), set, variant, and graded slab label (company + grade) if present.
Only report text you can read or are confident about; never guess a number. If not a Pokémon/One Piece card, game="other" or "unknown".`;

const MODELS = (process.env.GEMINI_MODEL
  ? [process.env.GEMINI_MODEL]
  : ["gemini-2.5-flash-lite", "gemini-2.5-flash"]);

module.exports = async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { error: "Use POST" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const image = body && body.image;
  if (typeof image !== "string" || !/^data:image\/(jpeg|png|webp);base64,/.test(image))
    return send(res, 400, { error: "Send a JPEG, PNG or WebP photo." });
  if (image.length > 4_000_000) return send(res, 413, { error: "Photo is too large. Try again." });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return send(res, 200, { card: null, code: "needs_setup",
    error: "Photo recognition isn't switched on yet." });

  const started = Date.now();
  let lastErr = null;
  for (const model of MODELS) {
    try {
      const card = await viaGemini(key, image, model, 14000);
      const queries = buildQueries(card);
      return send(res, 200, { card, query: queries[0] || "", queries,
        model, ms: Date.now() - started });
    } catch (e) {
      lastErr = e;
      console.error("identify", model, String(e.message || e).slice(0, 200));
      if (/API key not valid|invalid api key/i.test(String(e.message))) break;
    }
  }
  const msg = String((lastErr && lastErr.message) || lastErr || "");
  const needsSetup = /API key not valid|invalid api key/i.test(msg);
  return send(res, 200, { card: null, code: needsSetup ? "needs_setup" : "failed",
    ms: Date.now() - started,
    error: needsSetup ? "Photo recognition isn't switched on yet."
      : "Couldn't read the card quickly — type the name/number below." });
};

// All search possibilities for match review: exact, name-only, variant, graded.
function buildQueries(card) {
  const out = [];
  const add = (s) => { s = (s || "").replace(/\s+/g, " ").trim();
    if (s && !out.includes(s)) out.push(s); };
  add([card.name, card.number].filter(Boolean).join(" "));
  add(card.name);
  if (card.variant) add([card.name, card.variant].join(" "));
  if (card.graded) add([card.name, card.number, card.graded].filter(Boolean).join(" "));
  if (card.set) add([card.name, card.set].join(" "));
  return out.slice(0, 5);
}

async function viaGemini(key, image, model, timeoutMs) {
  const m = image.match(/^data:(image\/[a-z]+);base64,(.*)$/);
  const r = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PROMPT }] },
        contents: [{ role: "user", parts: [
          { text: "Identify this card." },
          { inline_data: { mime_type: m[1], data: m[2] } }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 300,
          thinkingConfig: { thinkingBudget: 0 },
          responseMimeType: "application/json", responseSchema: SCHEMA },
      }) },
    timeoutMs);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.error && data.error.message) || `Gemini HTTP ${r.status}`);
  const parts = (data.candidates && data.candidates[0] &&
    data.candidates[0].content && data.candidates[0].content.parts) || [];
  return JSON.parse(parts.map((p) => p.text || "").join(""));
}
