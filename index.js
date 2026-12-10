// index.js — 303-XMD · MULTI-USER ENGINE (ESM / Baileys 7.x)
import "dotenv/config";
import makeWASocket, {
    DisconnectReason,
    Browsers,
    makeCacheableSignalKeyStore,
    fetchLatestWaWebVersion,
    initAuthCreds,
    BufferJSON
} from "@whiskeysockets/baileys";
import pino from "pino";
import express from "express";
import mongoose from "mongoose";
import path from "path";
import { fileURLToPath } from "url";
import { fancy } from "./lib/font.js";
import config from "./config.js";
import { User, Session } from "./database/models.js";
import presenter from "./presenter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const PAIR_KEY = process.env.PAIR_KEY;
const MAX_BOTS = Number(process.env.MAX_BOTS) || 5;

// ── MongoDB Connection ──────────────────────────────────────
const MONGODB_URI = config.mongodbUri || config.mongodb || process.env.MONGODB_URI;
if (!MONGODB_URI) {
    console.error(fancy("❌ MONGODB_URI is not set. Bot cannot start."));
    process.exit(1);
}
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
const pendingPairs = new Map(); // Map<number, timestamp>

// ── WA Web version (fetched once via the CORRECT helper) ────
let WA_VERSION = null;
async function getWaVersion() {
    if (!WA_VERSION) {
        try {
            // CRITICAL: fetchLatestBaileysVersion() is stale and causes
            // "Couldn't link device". Use fetchLatestWaWebVersion().
            const { version } = await fetchLatestWaWebVersion();
            WA_VERSION = version;
            console.log(fancy(`📡 WA Web version: ${version.join(".")}`));
        } catch (e) {
            console.error("fetchLatestWaWebVersion failed:", e.message);
            // Fallback: known-good recent version (update if WhatsApp rotates)
            WA_VERSION = [2, 3000, 1042466098];
        }
    }
    return WA_VERSION;
}

// ── MongoDB Auth State (LID-aware for Baileys 7.x) ──────────
async function useMongoDBAuthState(number) {
    let doc = await Session.findOne({ number }).lean();
    if (!doc) {
        doc = await Session.create({ number, creds: {}, keys: {} });
    }

    let creds = doc?.creds?.creds
        ? JSON.parse(JSON.stringify(doc.creds.creds), BufferJSON.reviver)
        : initAuthCreds();

    if (!doc?.creds?.creds) {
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
                    // Projection: only pull the category we need.
                    // v7 key types include: pre-key, session, sender-key, sender-key-memory,
                    // app-state-sync-key, app-state-sync-version, lid-mapping, device-list, tctoken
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
                    // Atomic dotted-path updates prevent concurrent clobbering
                    // during the pairing handshake (the #1 cause of failed links).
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

// ── Bot Bootstrap ───────────────────────────────────────────
async function startUserBot(number, isNew = false) {
    if (activeBots.has(number)) return { conn: activeBots.get(number) };

    console.log(fancy(`🔄 Starting socket for ${number}${isNew ? " (new pair)" : ""}...`));
    const { state, saveCreds } = await useMongoDBAuthState(number);
    const version = await getWaVersion();

    // Only use cacheable key store for REGISTERED sessions.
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
        // macOS Chrome is a valid desktop identity. Do NOT use ubuntu() for pairing.
        browser: Browsers.macOS("Chrome"),
        syncFullHistory: false,
        generateHighQualityLinkPreview: false
    });

    activeBots.set(number, conn);
    conn.ev.on("creds.update", saveCreds);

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

            // Explicitly unlinked by user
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

            // Pairing never completed — DO NOT loop
            if (!state.creds?.registered) {
                console.log(fancy(`⏹️ ${number} pairing did not complete. Not reconnecting.`));
                try {
                    await Session.deleteOne({ number });
                } catch (e) {
                    console.error("Cleanup after failed pair:", e.message);
                }
                return;
            }

            // Transient disconnect on registered session — reconnect
            console.log(fancy(`🔄 Reconnecting ${number} in 5s (code: ${statusCode || "unknown"})...`));
            setTimeout(() => {
                startUserBot(number).catch(e =>
                    console.error(`Reconnect failed for ${number}:`, e.message)
                );
            }, 5000);
        }
    });

    // ── Messages ──────────────────────────────────────────
    conn.ev.on("messages.upsert", async (m) => {
        if (m.type !== "notify") return;
        const msg = m.messages?.[0];
        if (!msg?.message) return;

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
            // Wait for the socket to be ready before requesting a code.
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
                if (activeBots.has(number)) {
                    setTimeout(() => { clearTimeout(t); resolve(); }, 2500);
                }
            });

            // v7.2.0+: requestPairingCode THROWS if WhatsApp refuses
            // (e.g. rate-overlimit). Catch it — do not return a ghost code.
            const code = await conn.requestPairingCode(number);
            if (!code) throw new Error("requestPairingCode returned empty");

            // Auto-cleanup if pairing doesn't complete in 90s
            pendingPairs.set(number, Date.now());
            setTimeout(async () => {
                if (pendingPairs.has(number) && !activeBots.get(number)?.user) {
                    const started = pendingPairs.get(number);
                    if (started && Date.now() - started >= 90000) {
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

// ── Load registered sessions on startup ─────────────────────
async function loadAllSessions() {
    try {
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

// ── Web APIs ────────────────────────────────────────────────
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

// Rate limiter
const pairAttempts = new Map();
function pairRateLimit(req, res, next) {
    const ip = req.ip || req.connection.remoteAddress || "unknown";
    const now = Date.now();
    const entry = pairAttempts.get(ip) || { count: 0, resetAt: now + 60_000 };
    if (now > entry.resetAt) { entry.count = 0; entry.resetAt = now + 60_000; }
    entry.count++;
    pairAttempts.set(ip, entry);
    if (entry.count > 5) {
        return res.status(429).json({ error: "Too many pairing attempts. Wait 1 minute." });
    }
    next();
}

app.get("/api/pair", pairRateLimit, async (req, res) => {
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
        return res.status(503).json({ error: `Server is at maximum capacity (${MAX_BOTS} bots). Try again later.` });
    }

    try {
        console.log(fancy(`📱 Requesting pairing code for ${cleanNumber}...`));
        const { code } = await startUserBot(cleanNumber, true);
        if (!code) return res.status(500).json({ error: "Failed to generate code. Try again." });

        console.log(fancy(`✅ Code for ${cleanNumber}: ${code}`));
        return res.json({ success: true, code });
    } catch (err) {
        console.error("Pairing error:", err.message);
        return res.status(500).json({ error: "Pairing failed: " + err.message });
    }
});

// ── Server + Graceful Shutdown ──────────────────────────────
const server = app.listen(PORT, () => {
    console.log(fancy(`🌐 Multi-User Dashboard: http://localhost:${PORT}`));
});

async function shutdown(signal) {
    console.log(fancy(`⏹️  Received ${signal}. Shutting down gracefully…`));
    server.close();
    for (const [num, conn] of activeBots) {
        try { await conn.ws.close(); } catch (e) {
            console.error(`Close socket ${num} failed:`, e.message);
        }
    }
    try { await mongoose.connection.close(); } catch {}
    process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));