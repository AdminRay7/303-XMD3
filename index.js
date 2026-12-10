// index.js — 303-XMD · THE LAST KEY
// Owner: mr presenter · +254 794 376 595
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    Browsers,
    makeCacheableSignalKeyStore,
    fetchLatestBaileysVersion
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const express = require("express");
const mongoose = require("mongoose");
const path = require("path");
const fs = require("fs-extra");
const { fancy } = require("./lib/font");
const config = require("./config");

const app = express();
const PORT = process.env.PORT || 3000;

// ── Database models ──────────────────────────────────────────
const { User } = require("./database/models");

// ── MongoDB connection (hard guard) ─────────────────────────
const MONGODB_URI =
    config.mongodbUri ||
    config.mongodb ||
    process.env.MONGODB_URI;

if (!MONGODB_URI) {
    console.error(fancy("❌ MONGODB_URI is not set. Bot cannot start."));
    process.exit(1);
}

console.log(fancy("🔄 Connecting to MongoDB Atlas…"));
mongoose
    .connect(MONGODB_URI, {
        serverSelectionTimeoutMS: 30000,
        connectTimeoutMS: 30000
    })
    .then(() => console.log(fancy("✅ Database connected — 303-XMD is eternal.")))
    .catch(err => {
        console.error("❌ DB Connection Error:", err.message);
        // Keep running — the dashboard can still serve, but DB features will fail.
    });

// ── Process safety nets ─────────────────────────────────────
process.on("unhandledRejection", err =>
    console.error(fancy("⚠️ Unhandled rejection:"), err)
);
process.on("uncaughtException", err =>
    console.error(fancy("⚠️ Uncaught exception:"), err)
);

// ── Bot state ───────────────────────────────────────────────
let connectionOpen = false;

// ── Serve dashboard ─────────────────────────────────────────
app.use(express.static(path.join(__dirname, "public")));

app.get("/", (_, res) => {
    const file = path.join(__dirname, "public", "index.html");
    if (fs.existsSync(file)) return res.sendFile(file);
    res.send(`<h1>303-XMD — The Last Key</h1><p>public/index.html missing.</p>`);
});

// ── API: status ─────────────────────────────────────────────
app.get("/api/status", (_, res) => {
    res.json({
        connected: connectionOpen,
        socket: !!global.conn,
        uptime: process.uptime(),
        bot: config.botName,
        version: config.version
    });
});

// ── API: pair ───────────────────────────────────────────────
app.get("/api/pair", async (req, res) => {
    // Optional protection
    const PAIR_KEY = process.env.PAIR_KEY;
    if (PAIR_KEY && req.query.key !== PAIR_KEY) {
        return res.json({ error: "Unauthorized." });
    }

    const num = req.query.num;
    if (!num) return res.json({ error: "Please provide a phone number!" });

    const cleanNumber = String(num).replace(/[^0-9]/g, "");
    if (cleanNumber.length < 10 || cleanNumber.length > 15) {
        return res.json({ error: "Invalid phone number! Must be 10–15 digits." });
    }

    if (!global.conn) {
        return res.json({ error: "Bot is starting. Wait 15 seconds and refresh." });
    }
    if (!connectionOpen) {
        return res.json({
            error: "Socket not open yet. Wait a few seconds, then try again."
        });
    }

    try {
        console.log(fancy(`📱 Pairing code requested for ${cleanNumber}`));
        const code = await global.conn.requestPairingCode(cleanNumber);
        if (!code) return res.json({ error: "Failed to get code. Try again." });

        const formatted = code.match(/.{1,4}/g)?.join("-") || code;
        console.log(fancy(`✅ Pairing code for ${cleanNumber}: ${formatted}`));

        // Non-blocking DB save (represents the bot owner pairing)
        if (mongoose.connection.readyState === 1) {
            User.findOneAndUpdate(
                { jid: cleanNumber + "@s.whatsapp.net" },
                {
                    jid: cleanNumber + "@s.whatsapp.net",
                    name: config.ownerName || "mr presenter",
                    linkedAt: new Date(),
                    isActive: true
                },
                { upsert: true }
            ).catch(e => console.log("DB save skipped:", e.message));
        }

        return res.json({ success: true, code: formatted });
    } catch (err) {
        console.error("Pairing error:", err.message);
        if (/already exists/i.test(err.message))
            return res.json({ error: "Device already connected. Check WhatsApp linked devices." });
        if (/timeout/i.test(err.message))
            return res.json({ error: "Connection timeout. Wait and retry." });
        return res.json({ error: "Pairing failed: " + err.message });
    }
});

// ── API: stats ──────────────────────────────────────────────
app.get("/api/stats", async (_, res) => {
    try {
        let userCount = 0;
        if (mongoose.connection.readyState === 1) userCount = await User.countDocuments();
        res.json({
            users: userCount,
            uptime: process.uptime(),
            connected: connectionOpen,
            bot: config.botName,
            version: config.version
        });
    } catch (error) {
        res.json({ error: error.message });
    }
});

// ── Dashboard redirect ──────────────────────────────────────
app.get("/dashboard", (_, res) => res.redirect("/"));

// ── Bot bootstrap ───────────────────────────────────────────
let reconnectAttempt = 0;

async function startBot() {
    // Close any stale socket first
    if (global.conn) {
        try { await global.conn.ws.close(); } catch {}
        global.conn = null;
    }
    connectionOpen = false;

    const sessionName = config.sessionName || "session-303xmd";
    await fs.ensureDir(sessionName);

    const { state, saveCreds } = await useMultiFileAuthState(sessionName);
    const { version } = await fetchLatestBaileysVersion();

    const conn = makeWASocket({
        version,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "silent" }))
        },
        logger: pino({ level: "silent" }),
        browser: Browsers.ubuntu("303-XMD"),
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
        markOnlineOnConnect: config.autoOnline !== false,
        socketConfig: {
            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 60000
        }
    });

    global.conn = conn;

    // ── Connection lifecycle ────────────────────────────────
    conn.ev.on("connection.update", async update => {
        const { connection, lastDisconnect } = update;

        if (connection === "open") {
            connectionOpen = true;
            reconnectAttempt = 0;
            console.log(fancy(`✅ ${config.botName} is online — THE LAST KEY.`));

            try {
                const ownerJid =
                    String(config.ownerNumber).split(",")[0].replace(/\D/g, "") +
                    "@s.whatsapp.net";
                const welcome =
                    `╭─── • 🔑 • ───╮\n   ${fancy(config.botName)} ᴠ${config.version}\n╰─── • 🔑 • ───╯\n\n` +
                    `✅ Bot is online!\n\n${fancy(config.footer || "303-XMD — THE LAST KEY")}`;
                await conn.sendMessage(ownerJid, { text: welcome });
            } catch (e) {
                console.error("Welcome msg error:", e.message);
            }
        }

        if (connection === "close") {
            connectionOpen = false;
            const code = lastDisconnect?.error?.output?.statusCode;
            const loggedOut = code === DisconnectReason.loggedOut;

            if (loggedOut) {
                console.log(fancy("❌ Logged out. Delete the session folder and restart."));
                global.conn = null;
                return;
            }

            reconnectAttempt++;
            const delay = Math.min(5000 * reconnectAttempt, 60000);
            console.log(fancy(`🔄 Reconnecting in ${delay / 1000}s (attempt ${reconnectAttempt})…`));
            setTimeout(startBot, delay);
        }
    });

    conn.ev.on("creds.update", saveCreds);

    // ── Message pipeline ────────────────────────────────────
    conn.ev.on("messages.upsert", async m => {
        // Only handle live incoming messages, never history-sync
        if (m.type !== "notify") return;
        const msg = m.messages?.[0];
        if (!msg?.message) return;

        // Channel / newsletter auto-react
        if (config.newsletterJid && msg.key.remoteJid === config.newsletterJid) {
            if (config.autoReactChannel !== false) {
                try {
                    const emojis = Array.isArray(config.channelEmojis) && config.channelEmojis.length
                        ? config.channelEmojis
                        : ["🔑", "🔥", "⭐", "✨", "💯", "🚀", "👑"];
                    const r = emojis[Math.floor(Math.random() * emojis.length)];
                    await conn.sendMessage(config.newsletterJid, {
                        react: { text: r, key: msg.key }
                    });
                } catch {}
            }
            return;
        }

        // Hand off to presenter.js
        try {
            await require("./presenter")(conn, m);
        } catch (err) {
            console.error("Presenter error:", err.message);
        }
    });

    // ── Anti-call ───────────────────────────────────────────
    conn.ev.on("call", async calls => {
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
            } catch (e) {
                console.error("Anticall error:", e.message);
            }
        }
    });

    return conn;
}

// ── Launch ──────────────────────────────────────────────────
console.log(fancy(`🚀 Starting ${config.botName} — THE LAST KEY…`));
startBot().catch(err => {
    console.error("❌ Bot start failed:", err);
    reconnectAttempt++;
    setTimeout(startBot, Math.min(5000 * reconnectAttempt, 60000));
});

app.listen(PORT, () => {
    console.log(fancy(`🌐 Dashboard: http://localhost:${PORT}`));
    if (process.env.RENDER_EXTERNAL_URL)
        console.log(fancy(`🌍 Public: ${process.env.RENDER_EXTERNAL_URL}`));
});

module.exports = { startBot, startInsidious: startBot };