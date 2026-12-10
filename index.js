// index.js — 303-XMD · MULTI-USER ENGINE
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

// ── Database Models ─────────────────────────────────────────
const { User, Session } = require("./database/models");

// ── MongoDB Connection ──────────────────────────────────────
const MONGODB_URI = config.mongodbUri || config.mongodb || process.env.MONGODB_URI;
if (!MONGODB_URI) {
    console.error(fancy("❌ MONGODB_URI is not set. Bot cannot start."));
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
const activeBots = new Map(); // Map<number, socket>

// ── Custom Auth State using MongoDB ─────────────────────────
async function useMongoDBAuthState(number) {
    // 1. Fetch existing session or create a blank one
    let doc = await Session.findOne({ number });
    if (!doc) {
        doc = await Session.create({
            number,
            creds: {},
            keys: {}
        });
    }

    const writeData = async (data, key) => {
        const value = JSON.parse(JSON.stringify(data, BufferJSON.replacer));
        await Session.updateOne({ number }, { $set: { [`creds.${key}`]: value, updatedAt: new Date() } });
    };

    const readData = async (key) => {
        const currentDoc = await Session.findOne({ number });
        return currentDoc && currentDoc.creds && currentDoc.creds[key] 
            ? JSON.parse(JSON.stringify(currentDoc.creds[key]), BufferJSON.reviver) 
            : null;
    };

    // 2. Initialize creds
    let creds = await readData("creds");
    if (!creds) {
        creds = initAuthCreds();
        await writeData(creds, "creds");
    }

    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {};
                    const currentDoc = await Session.findOne({ number });
                    const storedKeys = currentDoc?.keys?.[type] || {};
                    for (const id of ids) {
                        data[id] = storedKeys[id] 
                            ? JSON.parse(JSON.stringify(storedKeys[id]), BufferJSON.reviver) 
                            : null;
                    }
                    return data;
                },
                set: async (data) => {
                    const currentDoc = await Session.findOne({ number });
                    let storedKeys = currentDoc?.keys || {};
                    
                    for (const category in data) {
                        storedKeys[category] = storedKeys[category] || {};
                        for (const id in data[category]) {
                            if (data[category][id] === null) {
                                delete storedKeys[category][id];
                            } else {
                                storedKeys[category][id] = JSON.parse(JSON.stringify(data[category][id], BufferJSON.replacer));
                            }
                        }
                    }
                    
                    // 🔥 FIX: Save the keys directly to the document, no nested weirdness
                    await Session.updateOne({ number }, { $set: { keys: storedKeys, updatedAt: new Date() } });
                }
            }
        },
        saveCreds: async () => {
            const currentDoc = await Session.findOne({ number });
            if (currentDoc) {
                 await Session.updateOne({ number }, { $set: { "creds.creds": JSON.parse(JSON.stringify(currentDoc.creds.creds || creds, BufferJSON.replacer)) } });
            }
        }
    };
}

// ── Bot Bootstrap (Per User) ────────────────────────────────
async function startUserBot(number, isNew = false) {
    if (activeBots.has(number)) return { conn: activeBots.get(number) };

    console.log(fancy(`🔄 Starting socket for ${number}...`));
    const { state, saveCreds } = await useMongoDBAuthState(number);
    const { version } = await fetchLatestBaileysVersion();

    const conn = makeWASocket({
        version,
        auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "silent" })) },
        logger: pino({ level: "silent" }),
        browser: Browsers.ubuntu("303-XMD"),
        syncFullHistory: false,
        generateHighQualityLinkPreview: false
    });

    activeBots.set(number, conn);
    conn.ev.on("creds.update", saveCreds);

    conn.ev.on("connection.update", async (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === "open") {
            console.log(fancy(`✅ ${number} is online!`));
            await User.findOneAndUpdate({ jid: `${number}@s.whatsapp.net` }, { isActive: true }, { upsert: true });
        }
        if (connection === "close") {
            const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            activeBots.delete(number);
            if (shouldReconnect) {
                console.log(fancy(`🔄 Reconnecting ${number} in 5s...`));
                setTimeout(() => startUserBot(number), 5000);
            } else {
                console.log(fancy(`❌ ${number} logged out. Deleting session.`));
                await Session.deleteOne({ number });
                await User.findOneAndUpdate({ jid: `${number}@s.whatsapp.net` }, { isActive: false });
            }
        }
    });

    // Bind presenter.js to THIS specific connection
    conn.ev.on("messages.upsert", async (m) => {
        if (m.type !== "notify") return;
        const msg = m.messages?.[0];
        if (!msg?.message) return;
        
        // Handle channel auto-react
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
            await require("./presenter")(conn, m);
        } catch (err) {
            console.error("Presenter error:", err.message);
        }
    });

    // Anti-call
    conn.ev.on("call", async (calls) => {
        if (!config.anticall) return;
        for (const call of calls) {
            if (call.status === "offer") {
                try {
                    await conn.rejectCall(call.id, call.from);
                    if (!call.isGroup) {
                        await conn.sendMessage(call.from, { text: fancy("🔑 Calls are not allowed on 303-XMD. Text only.") });
                    }
                } catch {}
            }
        }
    });

    if (isNew) {
        const code = await conn.requestPairingCode(number);
        return { conn, code: code.match(/.{1,4}/g)?.join("-") || code };
    }
    return { conn };
}

// ── Load all existing sessions on startup ───────────────────
async function loadAllSessions() {
    try {
        const sessions = await Session.find({});
        console.log(fancy(`📂 Found ${sessions.length} saved sessions. Booting them up...`));
        for (const s of sessions) {
            startUserBot(s.number).catch(e => console.error(`Failed to start ${s.number}:`, e.message));
        }
    } catch (err) {
        console.error("Failed to load sessions:", err.message);
    }
}
setTimeout(loadAllSessions, 3000); // Wait for DB connection

// ── Web Dashboard & APIs ────────────────────────────────────
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (_, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.get("/api/status", (_, res) => {
    const activeNumbers = Array.from(activeBots.keys());
    res.json({ 
        connected: activeNumbers.length > 0, 
        activeCount: activeNumbers.length, 
        activeNumbers,
        uptime: process.uptime()
    });
});

app.get("/api/pair", async (req, res) => {
    const PAIR_KEY = process.env.PAIR_KEY;
    if (PAIR_KEY && req.query.key !== PAIR_KEY) {
        return res.json({ error: "Unauthorized." });
    }

    const num = req.query.num;
    if (!num) return res.json({ error: "Provide a phone number." });
    
    const cleanNumber = String(num).replace(/[^0-9]/g, "");
    if (cleanNumber.length < 10 || cleanNumber.length > 15) {
        return res.json({ error: "Invalid phone number. Must be 10–15 digits." });
    }

    if (activeBots.has(cleanNumber)) {
        return res.json({ error: "This number is already connected and running." });
    }

    // Safety: Limit active bots to prevent Render OOM crash
    if (activeBots.size >= 5) {
        return res.json({ error: "Server is at maximum capacity (5 bots). Upgrade VPS to add more." });
    }

    try {
        console.log(fancy(`📱 Requesting pairing code for ${cleanNumber}...`));
        const { code } = await startUserBot(cleanNumber, true);
        
        if (!code) {
            return res.json({ error: "Failed to generate code. Try again." });
        }

        console.log(fancy(`✅ Code for ${cleanNumber}: ${code}`));
        return res.json({ success: true, code });
    } catch (err) {
        console.error("Pairing error:", err.message);
        return res.json({ error: "Pairing failed: " + err.message });
    }
});

// Start Express Server
app.listen(PORT, () => {
    console.log(fancy(`🌐 Multi-User Dashboard: http://localhost:${PORT}`));
});