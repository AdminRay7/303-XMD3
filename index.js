// index.js — 303-XMD · THE LAST KEY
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
const fs = require("fs-extra");
const { fancy } = require("./lib/font");
const config = require("./config");

const app = express();
const PORT = process.env.PORT || 3000;

// ── Database models ──────────────────────────────────────────
const { User } = require("./database/models");

// ── MongoDB connection (hard guard) ──────────────────────────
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
        // Do not exit — allow pairing endpoint to still serve, but log loudly.
    });

// ── Process safety nets ──────────────────────────────────────
process.on("unhandledRejection", err =>
    console.error(fancy("⚠️ Unhandled rejection:"), err)
);
process.on("uncaughtException", err =>
    console.error(fancy("⚠️ Uncaught exception:"), err)
);

// ── Bot state ────────────────────────────────────────────────
let connectionOpen = false;

// ── Landing page (303-XMD branded) ───────────────────────────
app.get("/", (req, res) => {
    res.send(`<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>303-XMD — The Last Key</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
         background:linear-gradient(135deg,#0a0a0a 0%,#1a1a1a 100%);
         min-height:100vh;display:flex;justify-content:center;align-items:center;
         color:#fff;padding:20px}
    .container{background:rgba(0,0,0,.85);backdrop-filter:blur(10px);
         border-radius:28px;padding:40px;max-width:500px;width:100%;text-align:center;
         border:1px solid rgba(255,200,0,.3);box-shadow:0 0 40px rgba(255,200,0,.1)}
    h1{font-size:2.8em;background:linear-gradient(135deg,#ffcc00,#ff8800);
       -webkit-background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:10px}
    .subtitle{color:#888;margin-bottom:30px;font-size:.9em}
    .status{display:inline-block;padding:6px 18px;border-radius:20px;
       font-size:.8em;margin-bottom:20px}
    .status.online{background:#00ff8822;color:#00ff88;border:1px solid #00ff88}
    .status.offline{background:#ff880022;color:#ff8800;border:1px solid #ff8800}
    .pair-box{background:#1a1a1a;padding:30px;border-radius:20px;margin:20px 0}
    .pair-box h3{margin-bottom:15px;color:#ffcc00}
    .pair-box p{color:#888;margin-bottom:20px;font-size:.85em}
    input{width:100%;padding:14px;background:#2a2a2a;border:1px solid #3a3a3a;
       border-radius:12px;color:#fff;font-size:1em;margin-bottom:15px;text-align:center}
    input:focus{outline:none;border-color:#ffcc00}
    button{background:linear-gradient(135deg,#ffcc00,#ff8800);color:#000;
       border:none;padding:14px 30px;border-radius:12px;font-size:1em;
       cursor:pointer;transition:transform .2s;width:100%;font-weight:bold}
    button:hover{transform:translateY(-2px)}
    button:disabled{opacity:.5;cursor:not-allowed;transform:none}
    .result{margin-top:20px;padding:15px;border-radius:12px;display:none;
       font-size:.9em;word-break:break-all}
    .result.success{background:#00ff8822;border:1px solid #00ff88;display:block}
    .result.error{background:#ff880022;border:1px solid #ff8800;display:block}
    .code-display{font-size:1.8em;font-weight:bold;letter-spacing:4px;
       margin:15px 0;font-family:monospace}
    .footer{margin-top:30px;font-size:.7em;color:#555}
  </style>
</head>
<body>
  <div class="container">
    <h1>🔑 303-XMD</h1>
    <div class="subtitle">THE LAST KEY · v${config.version || "2.0.0"}</div>
    <div class="status offline" id="status">● OFFLINE</div>
    <div class="pair-box">
      <h3>🔗 Link the Bot's Number</h3>
      <p>Enter the bot's WhatsApp number (digits only, no + or spaces)</p>
      <input type="tel" id="phoneNumber" placeholder="Example: 2547xxxxxxxx" />
      <button onclick="pairDevice()" id="pairBtn">Get Pairing Code</button>
      <div id="result"></div>
    </div>
    <div class="footer">
      Owner: mr presenter · +254 794 376 595<br/>
      ${config.channelLink ? `<a href="${config.channelLink}" style="color:#ffcc00">Channel</a> · ` : ""}
      Powered by Baileys
    </div>
  </div>
  <script>
    async function pairDevice(){
      const number=document.getElementById('phoneNumber').value;
      if(!number){showResult('Please enter the bot phone number!','error');return;}
      const btn=document.getElementById('pairBtn');
      btn.disabled=true;btn.textContent='⏳ Processing…';
      try{
        const r=await fetch('/api/pair?num='+encodeURIComponent(number));
        const d=await r.json();
        if(d.code){
          showResult('✅ <strong>Pairing code:</strong><br><div class="code-display">'+d.code+'</div><br>📱 WhatsApp → Settings → Linked Devices → Link with phone number<br>🔑 Enter the code within 60 s.','success');
        }else{
          showResult('❌ '+(d.error||'Pairing failed.'),'error');
        }
      }catch(e){showResult('❌ Network error.','error');}
      finally{btn.disabled=false;btn.textContent='Get Pairing Code';}
    }
    function showResult(m,t){
      const r=document.getElementById('result');
      r.innerHTML='<div class="result '+t+'">'+m+'</div>';
    }
    async function checkStatus(){
      try{
        const r=await fetch('/api/status');const d=await r.json();
        const s=document.getElementById('status');
        if(d.connected){s.className='status online';s.innerHTML='● ONLINE';}
        else{s.className='status offline';s.innerHTML='● OFFLINE';}
      }catch(e){}
    }
    setInterval(checkStatus,3000);checkStatus();
  </script>
</body>
</html>`);
});

// ── Status ───────────────────────────────────────────────────
app.get("/api/status", (req, res) => {
    res.json({
        connected: connectionOpen,
        socket: !!global.conn,
        uptime: process.uptime()
    });
});

// ── Pairing ──────────────────────────────────────────────────
// NOTE: single-socket Baileys bot. This pairs THE BOT's own number.
// Protect this route with PAIR_KEY if the dashboard is public.
app.get("/api/pair", async (req, res) => {
    const PAIR_KEY = process.env.PAIR_KEY;
    if (PAIR_KEY && req.query.key !== PAIR_KEY) {
        return res.json({ error: "Unauthorized." });
    }

    let num = req.query.num;
    if (!num) return res.json({ error: "Please provide a phone number!" });

    const cleanNumber = String(num).replace(/[^0-9]/g, "");
    if (cleanNumber.length < 10 || cleanNumber.length > 15) {
        return res.json({ error: "Invalid phone number! Must be 10–15 digits." });
    }

    if (!global.conn) {
        return res.json({ error: "Bot is starting. Wait 15 seconds and refresh." });
    }

    // Baileys requires an open socket before requestPairingCode works.
    if (!connectionOpen) {
        return res.json({
            error: "Socket not open yet. Wait a few seconds, then try again."
        });
    }

    try {
        console.log(fancy(`📱 Pairing code requested for ${cleanNumber}`));
        const code = await global.conn.requestPairingCode(cleanNumber);
        if (!code) return res.json({ error: "Failed to get code. Try again." });

        const formattedCode = code.match(/.{1,4}/g)?.join("-") || code;
        console.log(fancy(`✅ Pairing code for ${cleanNumber}: ${formattedCode}`));

        // Non-blocking user record (represents the bot owner pairing)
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

        return res.json({ success: true, code: formattedCode });
    } catch (err) {
        console.error("Pairing error:", err.message);
        if (/already exists/i.test(err.message))
            return res.json({ error: "Device already connected. Check WhatsApp linked devices." });
        if (/timeout/i.test(err.message))
            return res.json({ error: "Connection timeout. Wait and retry." });
        return res.json({ error: "Pairing failed: " + err.message });
    }
});

// ── Stats ────────────────────────────────────────────────────
app.get("/api/stats", async (req, res) => {
    try {
        let userCount = 0;
        if (mongoose.connection.readyState === 1) userCount = await User.countDocuments();
        res.json({ users: userCount, uptime: process.uptime(), connected: connectionOpen });
    } catch (error) {
        res.json({ error: error.message });
    }
});

app.get("/dashboard", (_, res) => res.redirect("/"));

// ── Bot bootstrap ────────────────────────────────────────────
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
        browser: Browsers.ubuntu("303-XMD"),   // shows as 303-XMD in linked devices
        syncFullHistory: false,                 // avoid replaying history to handler
        generateHighQualityLinkPreview: false,  // deprecated — off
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
            console.log(fancy("✅ 303-XMD — THE LAST KEY is online."));

            try {
                const ownerJid = String(config.ownerNumber).split(",")[0].replace(/\D/g, "") + "@s.whatsapp.net";
                const welcome =
                    `╭─── • 🔑 • ───╮\n   ${fancy("303-ꜱᴍᴅ")} ᴠ${config.version}\n╰─── • 🔑 • ───╯\n\n` +
                    `✅ Bot is online!\n\n${fancy(config.footer || "303-XMD — THE LAST KEY")}`;
                await conn.sendMessage(ownerJid, { text: welcome });
            } catch (e) { console.error("Welcome msg error:", e.message); }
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
        // Ignore history sync / append events — only handle live messages
        if (m.type !== "notify") return;
        const msg = m.messages?.[0];
        if (!msg?.message) return;

        // Channel post auto-react
        if (config.newsletterJid && msg.key.remoteJid === config.newsletterJid) {
            if (config.autoReactChannel !== false) {
                try {
                    const emojis = ["🔑", "🔥", "⭐", "✨", "💯", "🚀", "👑"];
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
            } catch (e) { console.error("Anticall error:", e.message); }
        }
    });

    return conn;
}

// ── Launch ───────────────────────────────────────────────────
console.log(fancy("🚀 Starting 303-XMD — THE LAST KEY…"));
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