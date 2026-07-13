// Netlify serverless function — proxies chat requests to Google Gemini (primary),
// with automatic fallback to Groq (secondary) if Gemini's free tier is overloaded.
// Both are genuine no-credit-card free tiers. Keys stay here on the server.
//
// Gemini key:  https://aistudio.google.com/app/apikey       -> env var GEMINI_API_KEY
// Groq key:    https://console.groq.com/keys                -> env var GROQ_API_KEY (optional but recommended)

const GEMINI_MODEL = "gemini-3.5-flash";
const GROQ_MODEL = "llama-3.3-70b-versatile";

function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }

async function callGemini(apiKey, system, messages){
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
  const contents = (messages || []).map(m => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  const payload = { systemInstruction: { parts: [{ text: system || "" }] }, contents };
  const maxAttempts = 2;

  for(let attempt = 1; attempt <= maxAttempts; attempt++){
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if(res.ok){
      const text = data.candidates && data.candidates[0] && data.candidates[0].content
        ? data.candidates[0].content.parts.map(p => p.text || "").join("")
        : "";
      return { ok: true, text };
    }
    const message = (data && data.error && data.error.message) || "";
    const overloaded = res.status === 503 || /overloaded|high demand/i.test(message);
    if(overloaded && attempt < maxAttempts){ await sleep(1200); continue; }
    return { ok: false, status: res.status, message: message || "Gemini API error" };
  }
}

async function callGroq(apiKey, system, messages){
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [{ role: "system", content: system || "" }, ...(messages || [])],
    }),
  });
  const data = await res.json();
  if(res.ok && data.choices && data.choices[0]){
    return { ok: true, text: data.choices[0].message.content || "" };
  }
  return { ok: false, status: res.status, message: (data && data.error && data.error.message) || "Groq API error" };
}

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method not allowed" };
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;

  if (!geminiKey && !groqKey) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "Neither GEMINI_API_KEY nor GROQ_API_KEY is set in Netlify environment variables." }),
    };
  }

  try {
    const { messages, system } = JSON.parse(event.body || "{}");
    let text = null;
    const errors = [];

    if (groqKey) {
      const r = await callGroq(groqKey, system, messages);
      if (r.ok) text = r.text;
      else errors.push("Groq: " + r.message);
    }

    if (text === null && geminiKey) {
      const r = await callGemini(geminiKey, system, messages);
      if (r.ok) text = r.text;
      else errors.push("Gemini: " + r.message);
    }

    if (text === null) {
      return { statusCode: 502, body: JSON.stringify({ error: errors.join(" | ") || "All providers failed" }) };
    }

    // Return in the same shape the frontend already expects.
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: [{ type: "text", text }] }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: err.message }),
    };
  }
};

