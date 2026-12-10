// config.js — 303-XMD · THE LAST KEY (ESM)
// Reads from process.env first (Render / .env), then falls back to safe defaults.
// Your actual credentials live in .env — never in this file.

import { createRequire } from "module";
const require = createRequire(import.meta.url);
const pkg = require("./package.json");

// ── Helpers (all defined BEFORE use) ───────────────────────
function bool(v, fallback = false) {
    if (v === undefined || v === null || v === "") return fallback;
    if (typeof v === "boolean") return v;
    return ["1", "true", "yes", "on"].includes(String(v).toLowerCase());
}

function num(v, fallback) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : fallback;
}

function cleanOwner(v) {
    // returns comma-separated digit-only string
    return String(v || "")
        .split(",")
        .map(s => s.replace(/\D/g, ""))
        .filter(Boolean)
        .join(",");
}

function list(v) {
    // lowercase list — use for words/emojis/country codes
    return String(v || "")
        .split(",")
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
}

function listRaw(v) {
    // case-preserving list — use for JIDs / URLs
    return String(v || "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
}

function normalizeMedia(v) {
    if (v === undefined || v === null || v === "" || v === false) return "off";
    const s = String(v).toLowerCase().trim();
    if (s === "false" || s === "off" || s === "0") return "off";
    const allowed = ["all", "image", "photo", "video", "sticker", "document", "audio"];
    if (!allowed.includes(s)) return "off";
    return s === "photo" ? "image" : s;
}

const env = process.env;

// ── Pre-compute arrays so `||` fallbacks behave correctly ──
const _channelEmojis = list(env.CHANNEL_EMOJIS);
const _scamWords     = list(env.SCAM_WORDS);
const _pornWords     = list(env.PORN_WORDS);

const config = {
    // ── Bot identity ────────────────────────────────────────
    botName:      env.BOT_NAME      || "303-XMD",
    tagline:      "The Last Key",
    ownerNumber:  cleanOwner(env.OWNER_NUMBER || "254794376595"),
    ownerName:    env.OWNER_NAME    || "mr presenter",
    adminEmail:   env.ADMIN_EMAIL   || "ryanobanga243@gmail.com",
    version:      env.VERSION       || pkg.version,
    footer:       env.FOOTER        || "303-XMD — THE LAST KEY",
    prefix:       env.PREFIX        || ".",

    // ── Session ─────────────────────────────────────────────
    sessionName:  env.SESSION_NAME  || "session-303xmd",

    // ── Database (from .env only — never hardcode credentials) ─
    mongodbUri:   env.MONGODB_URI   || "",
    mongodb:      env.MONGODB_URI   || "",   // legacy alias
    dbName:       env.DB_NAME       || "xmd303",

    // ── AI (optional) ───────────────────────────────────────
    aiEnabled:    bool(env.AI_ENABLED, true),
    aiModel:      env.AI_MODEL || "https://ai.servietsky1.workers.dev/?message=",
    aiCooldownMs: num(env.AI_COOLDOWN_MS, 8000),

    // ── Channel / newsletter ────────────────────────────────
    newsletterJid: env.NEWSLETTER_JID || "120363430114825309@newsletter",
    channelLink:   env.CHANNEL_LINK   || "https://whatsapp.com/channel/0029VbDUltrC6Zve91V0GW1u",

    // ── Auto behaviour ──────────────────────────────────────
    autoRead:      bool(env.AUTO_READ, true),
    autoReact:     bool(env.AUTO_REACT, true),
    autoSave:      bool(env.AUTO_SAVE, true),
    autoTyping:    bool(env.AUTO_TYPING, false),
    autoBio:       bool(env.AUTO_BIO, false),
    autoOnline:    bool(env.AUTO_ONLINE, true),
    anticall:      bool(env.ANTICALL, true),
    antibug:       bool(env.ANTIBUG, true),
    antispam:      bool(env.ANTISPAM, true),   // ⚠️ blocks permanently on 5 msgs/min
    antilink:      bool(env.ANTILINK, false),
    antidelete:    bool(env.ANTIDELETE, true),
    antimedia:     normalizeMedia(env.ANTIMEDIA),
    antiscam:      bool(env.ANTISCAM, true),
    antiporn:      bool(env.ANTIPORN, true),
    antitag:       bool(env.ANTITAG, false),
    workMode:      (env.WORK_MODE || "public").toLowerCase(),

    // ── Auto status ─────────────────────────────────────────
    autoStatus: {
        view:  bool(env.AUTO_STATUS_VIEW, true),
        like:  bool(env.AUTO_STATUS_LIKE, true),
        reply: bool(env.AUTO_STATUS_REPLY, false)
    },
    statusReplyText: env.STATUS_REPLY_TEXT || "Nice status! ✨",

    // ── Newsletter bot ──────────────────────────────────────
    autoReactChannel:     bool(env.AUTO_REACT_CHANNEL, true),
    autoSubscribeChannel: bool(env.AUTO_SUBSCRIBE_CHANNEL, true),
    logChannelPosts:      bool(env.LOG_CHANNEL_POSTS, true),
    // Fixed: fallback now actually applies when env var is empty
    channelEmojis:        _channelEmojis.length
        ? _channelEmojis
        : ["🔑", "🔥", "⭐", "✨", "💯", "🚀", "👑"],
    forwardChannelTo:     env.FORWARD_CHANNEL_TO || "",
    crossPostWebhook:     env.CROSS_POST_WEBHOOK || "",

    // ── Auto-greet ──────────────────────────────────────────
    autoGreet:      bool(env.AUTO_GREET, false),
    welcomeMessage: bool(env.WELCOME_MESSAGE, true),
    goodbyeMessage: bool(env.GOODBYE_MESSAGE, true),

    // ── Blocking ────────────────────────────────────────────
    autoblock: list(env.AUTOBLOCK),

    // ── Word filters (always lowercase) ─────────────────────
    scamWords: _scamWords.length
        ? _scamWords
        : ["free money", "lottery", "winner", "cash prize"],
    pornWords: _pornWords.length
        ? _pornWords
        : ["porn", "xxx", "adult", "nude", "sex"],

    // ── Optional extras (unused by core — safe to remove) ──
    sleepStart: env.SLEEP_START || "23:00",
    sleepEnd:   env.SLEEP_END   || "06:00",
    groupJid:   env.GROUP_JID   || "",
    menuImage:  env.MENU_IMAGE  || ""
};

export default config;