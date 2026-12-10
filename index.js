// index.js — 303-XMD · MULTI-USER ENGINE (FIXED)
require("dotenv").config();
const {
    default: makeWASocket,
    DisconnectReason,
    Browsers,
    makeCacheableSignalKeyStore,
    fetchLatestBaileysVersion,
    initAuthCreds,
    BufferJSON
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const express = require("express");
const mongoose = require("mongoose");
const path = require("path");
const { fancy } = require("./lib/font");
const config = require("./config");

const app = express();
const PORT = process.env.PORT || 3000;
const PAIR_KEY = process.env.PAIR_KEY;
const MAX_BOTS = Number(process.env.MAX_BOTS) || 5;

// Presenter cached once — never re-require per message
const presenter = require("./presenter");

// ── Database Models ─────────────────────────────────────────
const { User, Session } = require("./database/models");

// ── MongoDB Connection ──────────────────────────────────────
const MONGODB_URI = config.mongodbUri || config.mongodb || process.env.MONGODB_URI;
if (!MONGODB_URI) {
    console.error(fancy("❌ MONGODB_URI is not set. Bot cannot start."));
    process.exit(1);
}

// Fail closed if PAIR_KEY missing — protects the pairing endpoint
if (!PAIR_KEY) {
    console.error(fancy("❌ PAIR_KEY is not set. Pairing endpoint would be public. Refusing to start."));
    process.exit(1);
}

console.log(fancy("🔄 Connecting to MongoDB Atlas…"));
mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 30000 })
    .then(() => console.log(fancy("✅ MongoDB Connected. Multi-user engine ready.")))
    .catch(err => console.error("❌ DB Connection Error:", err.message));

// ── Process Safety Nets ─────────────────────────────────────
process.on("unhandledRejection", err => console.error(fancy("⚠️ Unhandled Rejection:"), err));
process.on("uncaughtException", err => console.error(fancy("⚠️ Uncaught Exception:"), err));

// ── Active Bots Store ───────────────────────────────────────
const activeBots = new Map();   // Map<number, socket>
const pendingPairs = new Map(); // Map<number, timestamp> — locks in-flight pair requests

// ── Baileys version (fetched once) ──────────────────────────
let BAILEYS_VERSION = null;
async function getBaileysVersion() {
    if (!BAILEYS_VERSION) {
        try {
            const { version } = await fetchLatestBaileysVersion();
            BAILEYS_VERSION = version;
        } catch (e) {
            console.error("fetchLatestBaileysVersion failed, using fallback:", e.message);
            BAILEYS_VERSION = [2, 3000, 1023223821]; // safe fallback
        }
    }
    return BAILEYS_VERSION;
}

// ── Custom Auth State using MongoDB ─────────────────────────
/**
 * Writes/reads Baileys auth state to MongoDB using ATOMIC dotted-path
 * updates. This prevents concurrent `set()` calls (pre-keys, sessions,
 * app-state-sync-keys, etc.) from clobbering each other during handshake.
 */
async function useMongoDBAuthState(number) {
    // 1. Ensure a session document exists
    let doc = await Session.findOne({ number }).lean();
    if (!doc) {
        doc = await Session.create({ number, creds: {}, keys: {} });
    }

    // 2. Load or init creds
    let creds = doc?.creds?.creds
        ? JSON.parse(JSON.stringify(doc.creds.creds), BufferJSON.reviver)
        : initAuthCreds();

    if (!doc?.creds?.creds) {
        // Persist freshly initialized creds
        await Session.updateOne(
            { number },
            { $set: { "creds.creds": JSON.parse(JSON.stringify(creds, BufferJSON.replacer)) } }
        );
    }

    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {};
                    // Projection: only pull the category we need
                    const currentDoc = await Session.findOne(
                        { number },
                        { [`keys.${type}`]: 1 }
                    ).lean();
                    const stored = currentDoc?.keys?.[type] || {};
                    for (const id of ids) {
                        data[id] = stored[id]
                            ? JSON.parse(JSON.stringify(stored[id]), BufferJSON.reviver)
                            : null;
                    }
                    return data;
                },
                set: async (data) => {
                    const $set = {};
                    const $unset = {};
                    for (const category in data) {
                        for (const id in data[category]) {
                            const val = data[category][id];
                            if (val === null || val === undefined) {
                                $unset[`keys.${category}.${id}`] = "";
                            } else {
                                $set[`keys.${category}.${id}`] =
                                    JSON.parse(JSON.stringify(val, BufferJSON.replacer));
                            }
                        }
                    }
                    const update = {};
                    if (Object.keys($set).length) update.$set = $set;
                    if (Object.keys($unset).length) update.$unset = $unset;
                    if (Object.keys(update).length) {
                        update.$set = { ...(update.$set || {}), updatedAt: new Date() };
                        await Session.updateOne({ number }, update);
                    }
                }
            }
        },
        // Always persist the LIVE in-memory creds object (Baileys mutates it).
        saveCreds: async () => {
            try {
                const value = JSON.parse(JSON.stringify(creds, BufferJSON.replacer));
                await Session.updateOne(
                    { number },
                    { $set: { "creds.creds": value, updatedAt: new Date() } }
                );
            } catch (e) {
                console.error(`saveCreds failed for ${number}:`, e.message);
            }
        }
    };
}

// ── Bot Bootstrap (Per User) ────────────────────────────────
async function startUserBot(number, isNew = false) {
    if (activeBots.has(number)) return { conn: activeBots.get(number) };

    console.log(fancy(`🔄 Starting socket for ${number}${isNew ? " (new pair)" : ""}...`));
    const { state, saveCreds } = await useMongoDBAuthState(number);
    const version = await getBaileysVersion();

    // Only use the cacheable key store for REGISTERED sessions.
    // During initial pairing the cache stores `null` reads which break the handshake.
    const isRegistered = !!state.creds?.registered;

    const conn = makeWASocket({
        version,
        auth: {
            creds: state.creds,
            keys: isRegistered
                ? makeCacheableSignalKeyStore(state.keys, pino({ level: "silent" }))
                : state.keys
        },
        logger: pino({ level: "silent" }),
        browser: Browsers.ubuntu("303-XMD"),
        syncFullHistory: false,
        generateHighQualityLinkPreview: false
    });

    activeBots.set(number, conn);
    conn.ev.on("creds.update", saveCreds);

    // Guard so connection.close and pairing failure don't both reconnect
    let closed = false;

    conn.ev.on("connection.update", async (update) => {
        const { connection, lastDisconnect } = update;

        if (connection === "open") {
            console.log(fancy(`✅ ${number} is online!`));
            pendingPairs.delete(number);
            try {
                await User.findOneAndUpdate(
                    { jid: `${number}@s.whatsapp.net` },
                    { isActive: true },
                    { upsert: true }
                );
            } catch (e) {
                console.error("User update (online) failed:", e.message);
            }
        }

        if (connection === "close") {
            if (closed) return;
            closed = true;

            const statusCode = lastDisconnect?.error?.output?.statusCode;
            activeBots.delete(number);
            pendingPairs.delete(number);

            // Case 1: explicitly unlinked by user
            if (statusCode === DisconnectReason.loggedOut) {
                console.log(fancy(`❌ ${number} logged out. Deleting session.`));
                try {
                    await Session.deleteOne({ number });
                    await User.findOneAndUpdate(
                        { jid: `${number}@s.whatsapp.net` },
                        { isActive: false }
                    );
                } catch (e) {
                    console.error("Cleanup after logout failed:", e.message);
                }
                return;
            }

            // Case 2: pairing never completed — do NOT loop
            const stillRegistered = !!state.creds?.registered;
            if (!stillRegistered) {
                console.log(fancy(`⏹️ ${number} pairing did not complete. Not reconnecting.`));
                try {
                    await Session.deleteOne({ number });
                } catch (e) {
                    console.error("Cleanup after failed pair:", e.message);
                }
                return;
            }

            // Case 3: transient disconnect on a registered session → reconnect
            console.log(fancy(`🔄 Reconnecting ${number} in 5s (code: ${statusCode || "unknown"})...`));
            setTimeout(() => {
                startUserBot(number).catch(e =>
                    console.error(`Reconnect failed for ${number}:`, e.message)
                );
            }, 5000);
        }
    });

    // ── Message handling ──────────────────────────────────
    conn.ev.on("messages.upsert", async (m) => {
        if (m.type !== "notify") return;
        const msg = m.messages?.[0];
        if (!msg?.message) return;

        // Channel auto-react
        if (config.newsletterJid && msg.key.remoteJid === config.newsletterJid) {
            if (config.autoReactChannel !== false) {
                try {
                    const emojis = config.channelEmojis || ["🔑", "🔥", "⭐", "✨", "💯", "🚀", "👑"];
                    const r = emojis[Math.floor(Math.random() * emojis.length)];
                    await conn.sendMessage(config.newsletterJid, { react: { text: r, key: msg.key } });
                } catch {}
            }
            return;
        }

        try {
            await presenter(conn, m);
        } catch (err) {
            console.error("Presenter error:", err.message);
        }
    });

    // ── Anti-call ─────────────────────────────────────────
    conn.ev.on("call", async (calls) => {
        if (!config.anticall) return;
        for (const call of calls) {
            if (call.status !== "offer") continue;
            try {
                await conn.rejectCall(call.id, call.from);
                if (!call.isGroup) {
                    await conn.sendMessage(call.from, {
                        text: fancy("🔑 Calls are not allowed on 303-XMD. Text only.")
                    });
                }
            } catch {}
        }
    });

    // ── Pairing code request ──────────────────────────────
    if (isNew) {
        try {
            // Wait until the WS is fully connected before requesting a code
            await new Promise((resolve, reject) => {
                const t = setTimeout(() => reject(new Error("WS handshake timed out")), 25000);
                const handler = (u) => {
                    if (u.connection === "open" || u.qr || u.isNewLogin) {
                        clearTimeout(t);
                        conn.ev.off("connection.update", handler);
                        resolve();
                    }
                };
                conn.ev.on("connection.update", handler);
                // Also allow immediate resolution if already connected
                if (activeBots.has(number)) {
                    setTimeout(() => { clearTimeout(t); resolve(); }, 2500);
                }
            });

            const code = await conn.requestPairingCode(number);
            if (!code) throw new Error("requestPairingCode returned empty");

            // Clean up failed attempt if pairing doesn't complete in 90s
            pendingPairs.set(number, Date.now());
            setTimeout(async () => {
                if (pendingPairs.has(number) && !activeBots.get(number)?.user) {
                    const stillPending = pendingPairs.get(number);
                    if (stillPending && Date.now() - stillPending >= 90000) {
                        pendingPairs.delete(number);
                        try { await conn.ws.close(); } catch {}
                        activeBots.delete(number);
                        await Session.deleteOne({ number }).catch(() => {});
                        console.log(fancy(`⏱️ Pairing timeout for ${number}. Cleaned up.`));
                    }
                }
            }, 95000);

            return { conn, code: code.match(/.{1,4}/g)?.join("-") || code };
        } catch (err) {
            console.error(`Pairing request failed for ${number}:`, err.message);
            try { await conn.ws.close(); } catch {}
            activeBots.delete(number);
            pendingPairs.delete(number);
            await Session.deleteOne({ number }).catch(() => {});
            throw err;
        }
    }

    return { conn };
}

// ── Load all existing sessions on startup ───────────────────
async function loadAllSessions() {
    try {
        // Only boot sessions that actually finished pairing
        const sessions = await Session.find({ "creds.creds.registered": true }).lean();
        console.log(fancy(`📂 Found ${sessions.length} registered sessions. Booting...`));
        for (const s of sessions) {
            startUserBot(s.number).catch(e =>
                console.error(`Failed to start ${s.number}:`, e.message)
            );
        }
    } catch (err) {
        console.error("Failed to load sessions:", err.message);
    }
}
setTimeout(loadAllSessions, 3000);

// ── Web Dashboard & APIs ────────────────────────────────────
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (_, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.get("/api/status", (_, res) => {
    const activeNumbers = Array.from(activeBots.keys());
    res.json({
        connected: activeNumbers.length > 0,
        activeCount: activeNumbers.length,
        activeNumbers,
        pendingPairs: Array.from(pendingPairs.keys()),
        uptime: process.uptime()
    });
});

// Simple per-IP rate limiter for /api/pair
const pairAttempts = new Map(); // ip -> { count, resetAt }
function pairRateLimit(req, res, next) {
    const ip = req.ip || req.connection.remoteAddress || "unknown";
    const now = Date.now();
    const entry = pairAttempts.get(ip) || { count: 0, resetAt: now + 60_000 };
    if (now > entry.resetAt) {
        entry.count = 0;
        entry.resetAt = now + 60_000;
    }
    entry.count++;
    pairAttempts.set(ip, entry);
    if (entry.count > 5) {
        return res.status(429).json({ error: "Too many pairing attempts. Wait 1 minute." });
    }
    next();
}

app.get("/api/pair", pairRateLimit, async (req, res) => {
    // Fail closed
    if (!PAIR_KEY) {
        return res.status(500).json({ error: "PAIR_KEY not configured on server." });
    }
    if (req.query.key !== PAIR_KEY) {
        return res.status(401).json({ error: "Unauthorized." });
    }

    const num = req.query.num;
    if (!num) return res.status(400).json({ error: "Provide a phone number." });

    const cleanNumber = String(num).replace(/[^0-9]/g, "");
    if (cleanNumber.length < 10 || cleanNumber.length > 15) {
        return res.status(400).json({ error: "Invalid phone number. Must be 10–15 digits (with country code, no + or 0)." });
    }

    if (activeBots.has(cleanNumber)) {
        return res.status(409).json({ error: "This number is already connected and running." });
    }
    if (pendingPairs.has(cleanNumber)) {
        return res.status(409).json({ error: "A pairing request for this number is already in progress. Wait ~90s." });
    }
    if (activeBots.size + pendingPairs.size >= MAX_BOTS) {
        return res.status(503).json({
            error: `Server is at maximum capacity (${MAX_BOTS} bots). Try again later.`
        });
    }

    try {
        console.log(fancy(`📱 Requesting pairing code for ${cleanNumber}...`));
        const { code } = await startUserBot(cleanNumber, true);

        if (!code) {
            return res.status(500).json({ error: "Failed to generate code. Try again." });
        }

        console.log(fancy(`✅ Code for ${cleanNumber}: ${code}`));
        return res.json({ success: true, code });
    } catch (err) {
        console.error("Pairing error:", err.message);
        return res.status(500).json({ error: "Pairing failed: " + err.message });
    }
});

// ── Express Server ─────────────────────────────────────────
const server = app.listen(PORT, () => {
    console.log(fancy(`🌐 Multi-User Dashboard: http://localhost:${PORT}`));
});

// ── Graceful Shutdown (Render/Heroku SIGTERM) ──────────────
async function shutdown(signal) {
    console.log(fancy(`⏹️  Received ${signal}. Shutting down gracefully…`));
    server.close();
    for (const [num, conn] of activeBots) {
        try {
            await conn.ws.close();
        } catch (e) {
            console.error(`Close socket ${num} failed:`, e.message);
        }
    }
    try {
        await mongoose.connection.close();
    } catch {}
    process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));