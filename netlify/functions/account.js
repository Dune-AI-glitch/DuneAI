// Netlify serverless function — real account storage using Netlify Blobs.
// Blobs is Netlify's built-in key-value database: free, no extra signup,
// and automatically available inside any Netlify Function at runtime.
//
// Actions (POST body, JSON):
//   { action: "auth", email, passwordHash }          -> logs in, or creates the account if new
//                                                         returns { ok:true, messages: [...] }
//   { action: "getMessages", email }                  -> returns { ok:true, messages: [...] }
//   { action: "saveMessages", email, messages }        -> saves the chat history for that email

const { getStore } = require("@netlify/blobs");

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method not allowed" };
  }

  try {
    const { action, email, passwordHash, messages } = JSON.parse(event.body || "{}");
    if (!email || typeof email !== "string") {
      return { statusCode: 400, body: JSON.stringify({ error: "Email is required." }) };
    }
    const key = email.trim().toLowerCase();

    const accounts = getStore("dune-accounts");
    const chats = getStore("dune-chats");

    if (action === "auth") {
      const existing = await accounts.get(key, { type: "json" });
      if (existing) {
        if (existing.passwordHash !== passwordHash) {
          return { statusCode: 401, body: JSON.stringify({ error: "wrong_password" }) };
        }
      } else {
        await accounts.set(key, JSON.stringify({ passwordHash, created: Date.now() }));
      }
      const chatRecord = await chats.get(key, { type: "json" });
      return { statusCode: 200, body: JSON.stringify({ ok: true, messages: chatRecord || [] }) };
    }

    if (action === "getMessages") {
      const chatRecord = await chats.get(key, { type: "json" });
      return { statusCode: 200, body: JSON.stringify({ ok: true, messages: chatRecord || [] }) };
    }

    if (action === "saveMessages") {
      await chats.set(key, JSON.stringify(messages || []));
      return { statusCode: 200, body: JSON.stringify({ ok: true }) };
    }

    return { statusCode: 400, body: JSON.stringify({ error: "Unknown action." }) };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
