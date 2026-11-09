const TELEGRAM_API = "https://api.telegram.org";
const ASENTUM_RPC = "https://testnet.asentum.com";
const MARKETPLACE_ADDRESS = "ase10d2gjp9kyme40ynfsesm9xwpntnjs42m3zzfuk";
const REGISTRY_ADDRESS = "ase1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqty736ey";
const DEFAULT_MARKET_URL = "https://feature-asentum-names-market.aseflipgame.pages.dev/names";
const BOT_USERNAME = "ASEPlayNamesBot";
const MAX_BLOCKS_PER_RUN = 40;
const MAX_NOTIFICATIONS_PER_RUN = 20;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function parseReturnValue(value) {
  let result = value;
  for (let i = 0; i < 2 && typeof result === "string"; i += 1) {
    const trimmed = result.trim();
    if (!trimmed) return null;
    try { result = JSON.parse(trimmed); } catch { break; }
  }
  return result;
}

function weiToAse(value, decimals = 4) {
  try {
    const amount = BigInt(String(value ?? "0"));
    const unit = 10n ** 18n;
    const whole = amount / unit;
    const fraction = String(amount % unit).padStart(18, "0").slice(0, decimals).replace(/0+$/, "");
    return fraction ? `${whole}.${fraction}` : String(whole);
  } catch {
    return "—";
  }
}

function cleanName(input) {
  const name = String(input ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/.test(name) || name.includes("--")) {
    throw new Error("Names must be 3–24 characters using letters, numbers and single hyphens.");
  }
  return name;
}

async function fetchJson(url, init) {
  const response = await fetch(url, {
    ...init,
    headers: { accept: "application/json", ...(init?.headers || {}) },
    signal: AbortSignal.timeout(12000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
  if (!body || body.error || body.ok === false) {
    throw new Error(body?.reason || body?.message || body?.error || "The Asentum RPC returned an invalid response.");
  }
  return body;
}

async function viewContract(contract, method, args = []) {
  const body = await fetchJson(`${ASENTUM_RPC}/view`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contract, method, args, blockTag: "finalized" }),
  });
  return parseReturnValue(body.returnValue);
}

async function telegram(env, method, payload) {
  if (!env.BOT_TOKEN) throw new Error("BOT_TOKEN is not configured.");
  const response = await fetch(`${TELEGRAM_API}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) throw new Error(body?.description || `Telegram API request failed (${response.status}).`);
  return body.result;
}

async function sendMessage(env, chatId, text, extra = {}) {
  return telegram(env, "sendMessage", {
    chat_id: String(chatId),
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...extra,
  });
}

async function ensureUser(env, from, chat) {
  const chatId = String(chat.id);
  await env.DB.prepare(`
    INSERT INTO telegram_users (chat_id, telegram_user_id, username, first_name, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
    ON CONFLICT(chat_id) DO UPDATE SET
      telegram_user_id = excluded.telegram_user_id,
      username = excluded.username,
      first_name = excluded.first_name,
      last_seen_at = datetime('now')
  `).bind(
    chatId,
    String(from.id),
    from.username || null,
    from.first_name || null,
  ).run();

  await env.DB.prepare(`
    INSERT INTO user_preferences (chat_id) VALUES (?)
    ON CONFLICT(chat_id) DO NOTHING
  `).bind(chatId).run();
  return chatId;
}

function keyboard(marketUrl) {
  return {
    inline_keyboard: [
      [{ text: "✧ Browse Names Marketplace", url: marketUrl }],
      [{ text: "⌘ How to use the bot", callback_data: "help" }],
    ],
  };
}

async function handleCommand(env, message) {
  const chat = message.chat;
  const from = message.from;
  if (!chat || !from) return;
  if (chat.type !== "private") {
    await sendMessage(env, chat.id, "Please use me in a private chat so I can keep your tracked names and alerts private.");
    return;
  }

  const chatId = await ensureUser(env, from, chat);
  const text = String(message.text || "").trim();
  const match = text.match(/^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i);
  if (!match) return;
  const command = match[1].toLowerCase();
  const args = String(match[3] || "").trim();
  const marketUrl = env.MARKETPLACE_URL || DEFAULT_MARKET_URL;

  if (command === "start") {
    const name = from.first_name ? escapeHtml(from.first_name) : "there";
    await sendMessage(env, chatId,
      `<b>ASE-PLAY NAMES</b>\n\nHey ${name}! 👋\n\nYour assistant for native Asentum <b>@Names</b>.\n\nBrowse active listings, track names and receive alerts when a watched name gets an offer or is sold.\n\nUse /help to see commands.`,
      { reply_markup: keyboard(marketUrl) });
    return;
  }

  if (command === "help") {
    await sendMessage(env, chatId,
      "<b>ASE-PLAY NAMES · COMMANDS</b>\n\n/market — Browse active listings\n/watch name — Track a registered name\n/unwatch name — Stop tracking a name\n/my_names — View your tracked names\n/alerts — View or change alert settings\n/offers — Offer alert information\n/help — Show this help\n\n<b>Safety:</b> I never ask for your seed phrase or private key. Trades are approved in your connected wallet.");
    return;
  }

  if (command === "market") {
    try {
      const result = await viewContract(MARKETPLACE_ADDRESS, "getListings");
      const listings = Array.isArray(result) ? result : [];
      if (!listings.length) {
        await sendMessage(env, chatId,
          "<b>NAMES MARKETPLACE</b>\n\nThere are no active listings showing right now. Check again later.",
          { reply_markup: keyboard(marketUrl) });
        return;
      }
      const lines = listings.slice(0, 10).map((item) =>
        `• <b>@${escapeHtml(item.name)}</b> — ${escapeHtml(weiToAse(item.priceWei))} ASE  <i>(#${escapeHtml(item.id)})</i>`
      );
      const remaining = listings.length > 10 ? `\n…and ${listings.length - 10} more.` : "";
      await sendMessage(env, chatId,
        `<b>ACTIVE NAMES · ${listings.length}</b>\n\n${lines.join("\n")}${remaining}\n\nMarketplace fee: <b>5%</b> on completed sales only.`,
        { reply_markup: keyboard(marketUrl) });
    } catch (error) {
      await sendMessage(env, chatId, `I couldn't load listings from Asentum right now. Please try /market again shortly.\n\n<code>${escapeHtml(error.message)}</code>`);
    }
    return;
  }

  if (command === "watch") {
    let name;
    try { name = cleanName(args); } catch (error) {
      await sendMessage(env, chatId, `Usage: <code>/watch name</code>\n${escapeHtml(error.message)}`);
      return;
    }
    try {
      const record = await viewContract(REGISTRY_ADDRESS, "get", [name]);
      if (!record || typeof record !== "object" || !record.owner) {
        await sendMessage(env, chatId, `I couldn't verify <b>@${escapeHtml(name)}</b> as a registered Asentum name. Check the spelling and try again.`);
        return;
      }
      await env.DB.prepare(`
        INSERT INTO tracked_names (chat_id, name, created_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(chat_id, name) DO NOTHING
      `).bind(chatId, name).run();
      await sendMessage(env, chatId,
        `<b>TRACKING ENABLED</b>\n\nI'll notify you when <b>@${escapeHtml(name)}</b> receives an offer or is sold.\n\nUse /unwatch @${escapeHtml(name)} to stop tracking it.`);
    } catch (error) {
      await sendMessage(env, chatId, `I couldn't verify that name on Asentum just now. No tracking was added. Try again shortly.\n\n<code>${escapeHtml(error.message)}</code>`);
    }
    return;
  }

  if (command === "unwatch") {
    let name;
    try { name = cleanName(args); } catch {
      await sendMessage(env, chatId, "Usage: <code>/unwatch name</code>");
      return;
    }
    const result = await env.DB.prepare("DELETE FROM tracked_names WHERE chat_id = ? AND name = ?").bind(chatId, name).run();
    await sendMessage(env, chatId, result.meta?.changes
      ? `Stopped tracking <b>@${escapeHtml(name)}</b>.`
      : `You weren't tracking <b>@${escapeHtml(name)}</b>.`);
    return;
  }

  if (command === "my_names") {
    const rows = await env.DB.prepare(
      "SELECT name, created_at FROM tracked_names WHERE chat_id = ? ORDER BY name"
    ).bind(chatId).all();
    const names = rows.results || [];
    if (!names.length) {
      await sendMessage(env, chatId, "You aren't tracking any names yet. Start with <code>/watch name</code>.");
    } else {
      await sendMessage(env, chatId,
        `<b>YOUR WATCHLIST · ${names.length}</b>\n\n${names.map((row) => `• @${escapeHtml(row.name)}`).join("\n")}\n\nUse /unwatch name to remove one.`);
    }
    return;
  }

  if (command === "alerts") {
    const [type, setting] = args.toLowerCase().split(/\s+/);
    const columns = { sales: "sales_enabled", offers: "offers_enabled", listings: "listings_enabled" };
    if (type && setting && columns[type] && ["on", "off"].includes(setting)) {
      await env.DB.prepare(`UPDATE user_preferences SET ${columns[type]} = ? WHERE chat_id = ?`)
        .bind(setting === "on" ? 1 : 0, chatId).run();
    }
    const prefs = await env.DB.prepare(
      "SELECT sales_enabled, offers_enabled, listings_enabled FROM user_preferences WHERE chat_id = ?"
    ).bind(chatId).first();
    const state = (value) => value ? "ON ✅" : "OFF";
    await sendMessage(env, chatId,
      `<b>ALERT SETTINGS</b>\n\nSales: <b>${state(prefs?.sales_enabled)}</b>\nOffers: <b>${state(prefs?.offers_enabled)}</b>\nNew listings: <b>${state(prefs?.listings_enabled)}</b>\n\nChange settings with:\n<code>/alerts sales on</code> or <code>/alerts sales off</code>\n<code>/alerts offers on</code> or <code>/alerts offers off</code>\n<code>/alerts listings on</code> or <code>/alerts listings off</code>\n\nSales and offer alerts apply to names in your /my_names watchlist.`);
    return;
  }

  if (command === "offers") {
    await sendMessage(env, chatId,
      "Offer alerts are active for names in your watchlist. Use /watch name to track a registered name, then /alerts offers on to enable offer notifications.");
    return;
  }

  await sendMessage(env, chatId, "I don't recognise that command. Send /help to see what I can do.");
}

async function handleUpdate(env, update) {
  if (!update || !Number.isSafeInteger(update.update_id)) return;
  const claim = await env.DB.prepare(
    "INSERT OR IGNORE INTO processed_updates (update_id, status, received_at) VALUES (?, 'processing', datetime('now'))"
  ).bind(update.update_id).run();

  if (!claim.meta?.changes) {
    const existing = await env.DB.prepare(
      "SELECT status, received_at FROM processed_updates WHERE update_id = ?"
    ).bind(update.update_id).first();
    if (!existing || existing.status === "done") return;
    const retry = await env.DB.prepare(
      "UPDATE processed_updates SET status = 'processing', received_at = datetime('now') WHERE update_id = ? AND received_at < datetime('now', '-2 minutes')"
    ).bind(update.update_id).run();
    if (!retry.meta?.changes) return;
  }

  try {
    if (update.message) {
      await handleCommand(env, update.message);
    } else if (update.callback_query) {
      const query = update.callback_query;
      await telegram(env, "answerCallbackQuery", { callback_query_id: query.id });
      if (query.data === "help" && query.message?.chat?.id) {
        await sendMessage(env, query.message.chat.id,
          "<b>ASE-PLAY NAMES · COMMANDS</b>\\n\\n/market — Browse active listings\\n/watch name — Track a registered name\\n/unwatch name — Stop tracking a name\\n/my_names — View your tracked names\\n/alerts — Manage notifications\\n/help — Show this help");
      }
    }
    await env.DB.prepare(
      "UPDATE processed_updates SET status = 'done', received_at = datetime('now') WHERE update_id = ?"
    ).bind(update.update_id).run();
  } catch (error) {
    await env.DB.prepare("DELETE FROM processed_updates WHERE update_id = ?").bind(update.update_id).run();
    throw error;
  }
}
const BECH32_ALPHABET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function bech32Polymod(values) {
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) checksum ^= generators[i];
  }
  return checksum >>> 0;
}
function convertBits(data, fromBits, toBits) {
  let accumulator = 0;
  let bits = 0;
  const result = [];
  const maxValue = (1 << toBits) - 1;
  for (const value of data) {
    if (value < 0 || value >>> fromBits) throw new Error("Invalid address encoding.");
    accumulator = (accumulator << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      result.push((accumulator >>> bits) & maxValue);
    }
  }
  if (bits >= fromBits || ((accumulator << (toBits - bits)) & maxValue)) throw new Error("Invalid address padding.");
  return result;
}
function addressToHex(address) {
  const value = String(address || "").toLowerCase();
  if (/^0x[0-9a-f]{40}$/.test(value)) return value;
  const separator = value.lastIndexOf("1");
  if (separator < 1 || value.slice(0, separator) !== "ase") throw new Error("Invalid Asentum marketplace address.");
  const words = [...value.slice(separator + 1)].map((char) => BECH32_ALPHABET.indexOf(char));
  if (words.some((word) => word < 0) || words.length < 7) throw new Error("Invalid Asentum marketplace address.");
  const polymod = bech32Polymod([
    ...[...value.slice(0, separator)].map((char) => char.charCodeAt(0) >>> 5),
    0,
    ...[...value.slice(0, separator)].map((char) => char.charCodeAt(0) & 31),
    ...words,
  ]);
  if (polymod !== 1 && polymod !== 0x2bc830a3) throw new Error("Asentum address checksum failed.");
  const bytes = convertBits(words.slice(0, -6), 5, 8);
  if (bytes.length !== 20) throw new Error("Unexpected Asentum address length.");
  return "0x" + bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function eventMessage(event) {
  const supported = new Set(["NameSold", "OfferAccepted", "OfferMade", "NameListed"]);
  if (!supported.has(event?.name)) return null;
  const data = event.data && typeof event.data === "object" ? event.data : parseReturnValue(event.data);
  if (!data || typeof data !== "object" || !data.name) return null;
  let name;
  try { name = cleanName(data.name); } catch { return null; }
  const safeName = escapeHtml(name);
  if (event.name === "NameSold") {
    return {
      name,
      type: "sales",
      text: `<b>✅ NAME SOLD</b>\n\n<b>@${safeName}</b> was purchased for <b>${escapeHtml(weiToAse(data.priceWei))} ASE</b>.\n\nThe sale is finalized on Asentum.`,
    };
  }
  if (event.name === "OfferAccepted") {
    return {
      name,
      type: "sales",
      text: `<b>✅ OFFER ACCEPTED · NAME SOLD</b>\n\nThe offer for <b>@${safeName}</b> was accepted at <b>${escapeHtml(weiToAse(data.amountWei))} ASE</b>.\n\nThe transaction is finalized on Asentum.`,
    };
  }
  if (event.name === "OfferMade") {
    return {
      name,
      type: "offers",
      text: `<b>🔔 NEW NAME OFFER</b>\n\nSomeone made an offer of <b>${escapeHtml(weiToAse(data.amountWei))} ASE</b> for <b>@${safeName}</b>.`,
    };
  }
  if (event.name === "NameListed") {
    return {
      name,
      type: "listings",
      text: `<b>✧ NEW NAME LISTING</b>\n\n<b>@${safeName}</b> is now listed for <b>${escapeHtml(weiToAse(data.priceWei))} ASE</b>.`,
    };
  }
  return null;
}

async function enqueueEvent(env, eventKey, message) {
  let recipients = [];
  if (message.type === "listings") {
    const result = await env.DB.prepare(`
      SELECT u.chat_id FROM user_preferences p
      JOIN telegram_users u ON u.chat_id = p.chat_id
      WHERE p.listings_enabled = 1
    `).all();
    recipients = result.results || [];
  } else {
    const column = message.type === "sales" ? "sales_enabled" : "offers_enabled";
    const result = await env.DB.prepare(`
      SELECT u.chat_id FROM tracked_names t
      JOIN telegram_users u ON u.chat_id = t.chat_id
      JOIN user_preferences p ON p.chat_id = t.chat_id
      WHERE t.name = ? AND p.${column} = 1
    `).bind(message.name).all();
    recipients = result.results || [];
  }

  for (const recipient of recipients) {
    await env.DB.prepare(`
      INSERT OR IGNORE INTO notification_queue
        (event_key, chat_id, message_html, status, attempts, created_at, next_attempt_at)
      VALUES (?, ?, ?, 'pending', 0, datetime('now'), datetime('now'))
    `).bind(eventKey, String(recipient.chat_id), message.text).run();
  }
}

async function scanMarketplace(env) {
  if (!env.DB) throw new Error("D1 binding DB is missing.");
  const heads = await fetchJson(`${ASENTUM_RPC}/v3/heads`);
  const finalized = Number(heads.finalized);
  if (!Number.isSafeInteger(finalized) || finalized < 1) throw new Error("Invalid finalized Asentum block height.");

  const cursorRow = await env.DB.prepare("SELECT value FROM bot_state WHERE key = 'scan_cursor'").first();
  if (!cursorRow) {
    await env.DB.prepare(
      "INSERT INTO bot_state (key, value) VALUES ('scan_cursor', ?) ON CONFLICT(key) DO NOTHING"
    ).bind(String(finalized)).run();
    return { baseline: finalized, scanned: 0 };
  }

  let cursor = Number(cursorRow.value);
  const stopAt = Math.min(finalized, cursor + MAX_BLOCKS_PER_RUN);
  const targetAddress = addressToHex(MARKETPLACE_ADDRESS);

  for (let height = cursor + 1; height <= stopAt; height += 1) {
    const block = await fetchJson(`${ASENTUM_RPC}/block/${height}/receipts`);
    if (block.finalized !== true) break;

    for (const receipt of (Array.isArray(block.receipts) ? block.receipts : [])) {
      if (!receipt.success || String(receipt.recipient || "").toLowerCase() !== targetAddress) continue;
      const events = Array.isArray(receipt.events) ? receipt.events : [];
      for (let index = 0; index < events.length; index += 1) {
        const parsed = eventMessage(events[index]);
        if (!parsed) continue;
        const eventKey = `${receipt.txHash}:${index}`;
        // Queue writes are idempotent by (event_key, chat_id). Queue first so a retry
        // can recover if D1 fails part-way through fan-out to watchers.
        await enqueueEvent(env, eventKey, parsed);
        await env.DB.prepare(
          "INSERT OR IGNORE INTO processed_events (event_key, block_number, created_at) VALUES (?, ?, datetime('now'))"
        ).bind(eventKey, String(height)).run();
      }
    }

    await env.DB.prepare("UPDATE bot_state SET value = ? WHERE key = 'scan_cursor'")
      .bind(String(height)).run();
    cursor = height;
  }

  return { scanned: Math.max(0, cursor - Number(cursorRow.value)), finalized };
}

async function deliverQueue(env) {
  const pending = await env.DB.prepare(`
    SELECT id, chat_id, message_html, attempts
    FROM notification_queue
    WHERE status = 'pending' AND next_attempt_at <= datetime('now')
    ORDER BY id
    LIMIT ?
  `).bind(MAX_NOTIFICATIONS_PER_RUN).all();

  for (const item of (pending.results || [])) {
    try {
      await sendMessage(env, item.chat_id, item.message_html);
      await env.DB.prepare(
        "UPDATE notification_queue SET status = 'sent', sent_at = datetime('now') WHERE id = ?"
      ).bind(item.id).run();
    } catch (error) {
      const attempts = Number(item.attempts || 0) + 1;
      const status = attempts >= 6 ? "failed" : "pending";
      const delaySeconds = Math.min(3600, 30 * (2 ** Math.min(attempts, 7)));
      await env.DB.prepare(`
        UPDATE notification_queue
        SET status = ?, attempts = ?, last_error = ?, next_attempt_at = datetime('now', ?)
        WHERE id = ?
      `).bind(status, attempts, String(error.message || error).slice(0, 300), `+${delaySeconds} seconds`, item.id).run();
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({
        ok: true,
        service: "ASE-PLAY Names Telegram Bot",
        username: `@${BOT_USERNAME}`,
        database: Boolean(env.DB),
        botTokenConfigured: Boolean(env.BOT_TOKEN),
      });
    }

    if (request.method === "POST" && url.pathname === "/admin/set-webhook") {
      const authorization = request.headers.get("authorization") || "";
      const expected = env.BOT_SETUP_SECRET ? `Bearer ${env.BOT_SETUP_SECRET}` : "";
      if (!expected || !safeEqual(authorization, expected)) return json({ error: "Unauthorized" }, 401);
      if (!env.BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET || !env.BOT_SETUP_SECRET) {
        return json({ error: "BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and BOT_SETUP_SECRET must be configured as Worker secrets." }, 503);
      }
      const webhookUrl = `${url.origin}/telegram/webhook`;
      const result = await telegram(env, "setWebhook", {
        url: webhookUrl,
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: false,
      });
      return json({ ok: true, webhookUrl, telegramResult: result });
    }

    if (request.method === "POST" && url.pathname === "/telegram/webhook") {
      const supplied = request.headers.get("x-telegram-bot-api-secret-token") || "";
      if (!env.TELEGRAM_WEBHOOK_SECRET || !safeEqual(supplied, env.TELEGRAM_WEBHOOK_SECRET)) {
        return json({ error: "Unauthorized webhook" }, 401);
      }
      if (!env.DB) return json({ error: "D1 binding DB is missing." }, 503);
      try {
        const update = await request.json();
        await handleUpdate(env, update);
        return json({ ok: true });
      } catch (error) {
        console.error("Telegram update failed:", error);
        return json({ error: "Update processing failed." }, 500);
      }
    }

    return json({ error: "Not found" }, 404);
  },

  async scheduled(_controller, env, context) {
    context.waitUntil((async () => {
      try {
        await scanMarketplace(env);
        await deliverQueue(env);
      } catch (error) {
        console.error("Marketplace monitor failed:", error);
      }
    })());
  },
};
