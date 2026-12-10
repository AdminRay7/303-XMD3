// presenter.js — 303-XMD · THE LAST KEY (ESM)
// Owner: mr presenter · +254 794 376 595
// Commands are read FLAT from ./commands/*.js — no subfolders.

import fs from "fs-extra";
import path from "path";
import axios from "axios";
import { fileURLToPath } from "url";
import config from "./config.js";
import { fancy } from "./lib/font.js";
import { User, ChannelSubscriber } from "./database/models.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── Per-user AI cooldown ────────────────────────────────────
const aiCooldown = new Map();
const AI_COOLDOWN_MS = config.aiCooldownMs || 8000;
const COMMAND_TIMEOUT_MS = 30000;

// ── Helpers ─────────────────────────────────────────────────
function isOwnerNumber(senderJid) {
    const raw = (senderJid || "").split("@")[0].split(":")[0].replace(/\D/g, "");
    const owners = String(config.ownerNumber || "")
        .split(",")
        .map(s => s.trim().replace(/\D/g, ""))
        .filter(Boolean);
    return owners.includes(raw);
}

function getBody(msg) {
    const m = msg.message || {};
    if (m.conversation) return m.conversation;
    if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
    if (m.imageMessage?.caption) return m.imageMessage.caption;
    if (m.videoMessage?.caption) return m.videoMessage.caption;
    if (m.buttonsResponseMessage?.selectedButtonId) return m.buttonsResponseMessage.selectedButtonId;
    return "";
}

// ESM-safe dynamic loader for commands
async function loadCommand(filePath) {
    if (!fs.existsSync(filePath)) return null;
    try {
        // Cache-bust using a query string so hot-reload works in ESM
        const mod = await import(`${filePath}?v=${Date.now()}`);
        return mod.default || mod;
    } catch (e) {
        console.error(`Failed to load ${filePath}:`, e.message);
        return null;
    }
}

export default async function presenter(conn, m) {
    try {
        if (!m?.messages?.[0]) return;
        const msg = m.messages[0];
        if (!msg?.message) return;

        const from = msg.key?.remoteJid;
        if (!from) return; // guard against synthetic messages

        const type = Object.keys(msg.message)[0];
        const sender = msg.key.participant || msg.key.remoteJid;
        const pushname = msg.pushName || "Unknown Soul";

        // ── Button interactions ─────────────────────────────
        if (type === "buttonsResponseMessage") {
            const buttonMsg = msg.message.buttonsResponseMessage;
            const buttonId = buttonMsg?.selectedButtonId;
            const text = buttonMsg?.selectedDisplayText || "";
            console.log(fancy(`[BUTTON] ${sender} pressed: ${buttonId}`));

            const menuPath = path.join(__dirname, "commands", "menu.js");
            const menuModule = await loadCommand(menuPath);
            if (menuModule?.handleButton) {
                try {
                    await menuModule.handleButton(conn, msg, buttonId, { from, sender });
                } catch (e) {
                    console.error("Button handler error:", e.message);
                }
            } else {
                await conn.sendMessage(from, {
                    text: fancy(`🔘 You pressed: ${text}\n\nType .menu to see full menu.`)
                });
            }
            return;
        }

        const body = getBody(msg);
        const isGroup = from.endsWith("@g.us");
        const isOwner = isOwnerNumber(sender) || !!msg.key.fromMe;
        const prefix = config.prefix || ".";
        const isCmd = !!body && body.startsWith(prefix);
        const command = isCmd
            ? body.slice(prefix.length).trim().split(/\s+/)[0].toLowerCase()
            : "";
        const args = isCmd ? body.trim().split(/\s+/).slice(1) : [];

        // Skip our own newsletter channel
        if (config.newsletterJid && from === config.newsletterJid) return;

        // ── Auto read ───────────────────────────────────────
        if (config.autoRead) {
            try { await conn.readMessages([msg.key]); }
            catch (e) { console.error("Auto read error:", e.message); }
        }

        // ── Auto react (DMs only) ───────────────────────────
        if (config.autoReact && !msg.key.fromMe && !isGroup) {
            try {
                const reactions = ["🥀", "❤️", "🔥", "⭐", "✨"];
                const r = reactions[Math.floor(Math.random() * reactions.length)];
                await conn.sendMessage(from, { react: { text: r, key: msg.key } });
            } catch (e) { console.error("Auto react error:", e.message); }
        }

        // ── Ensure user record (atomic, no race) ────────────
        if (!isGroup && !isOwner) {
            try {
                await User.updateOne(
                    { jid: sender },
                    {
                        $set: { name: pushname, lastActive: new Date() },
                        $inc: { messageCount: 1 },
                        $setOnInsert: { spamCount: 0 }
                    },
                    { upsert: true }
                );
                if (config.autoSave) console.log(fancy(`[SAVE] ${pushname} (${sender})`));
            } catch (e) { console.error("Auto save error:", e.message); }
        }

        // ── Work mode ───────────────────────────────────────
        if (config.workMode === "private" && !isOwner) return;

        // ── Channel subscription (non-blocking notice) ──────
        if (!isOwner && !isGroup && config.channelLink && config.autoSubscribeChannel !== false) {
            try {
                const existing = await ChannelSubscriber.findOne({ jid: sender, isActive: true });
                if (!existing) {
                    await ChannelSubscriber.create({
                        jid: sender,
                        name: pushname,
                        subscribedAt: new Date(),
                        isActive: true,
                        autoFollow: true
                    });
                    await conn.sendMessage(from, {
                        text: fancy(
                            `╭── • 🔑 • ──╮\n  ${fancy("ᴄʜᴀɴɴᴇʟ ꜱᴜʙꜱᴄʀɪᴘᴛɪᴏɴ")}\n╰── • 🔑 • ──╯\n\n` +
                            `✅ Auto-subscribed!\n\n🔗 ${config.channelLink}\n\nYou can now use all features.`
                        )
                    });
                    console.log(fancy(`✅ Auto-subscribed ${sender}`));
                } else {
                    existing.lastActive = new Date();
                    await existing.save();
                }
            } catch (e) { console.error("Channel sub error:", e.message); }
        }

        // ── Anti-bug ────────────────────────────────────────
        if (config.antibug && body) {
            const invisible = (body.match(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g) || []).length;
            if (invisible > 0 && invisible >= body.length * 0.4) {
                try {
                    await conn.sendMessage(from, { delete: msg.key });
                    await conn.sendMessage(from, {
                        text: fancy(`🚫 ʙᴜɢ ᴅᴇᴛᴇᴄᴛᴇᴅ\n@${sender.split("@")[0]} sent malicious content`),
                        mentions: [sender]
                    });
                    return;
                } catch (e) { console.error("Antibug error:", e.message); }
            }
        }

        // ── Anti-spam (atomic, no VersionError) ─────────────
        if (config.antispam && !isOwner && !isGroup) {
            try {
                const now = Date.now();
                const doc = await User.findOne({ jid: sender }, { spamCount: 1, lastMessageTime: 1 }).lean();
                const last = doc?.lastMessageTime ? new Date(doc.lastMessageTime).getTime() : 0;
                const diff = now - last;
                const nextSpam = diff < 60000 ? (doc?.spamCount || 0) + 1 : 0;

                if (nextSpam >= 5) {
                    await User.updateOne(
                        { jid: sender },
                        { $set: { spamCount: 0, lastMessageTime: new Date(now) } }
                    );
                    try { await conn.updateBlockStatus(sender, "block"); }
                    catch (e) { console.error("Spam-block error:", e.message); }
                } else {
                    await User.updateOne(
                        { jid: sender },
                        { $set: { spamCount: nextSpam, lastMessageTime: new Date(now) } }
                    );
                }
            } catch (e) { console.error("Antispam error:", e.message); }
        }

        // ── Auto-block by country code ──────────────────────
        if (Array.isArray(config.autoblock) && config.autoblock.length > 0 && !isOwner) {
            const num = (sender.split("@")[0] || "").replace(/\D/g, "");
            const code = num.slice(0, 3);
            if (code && config.autoblock.includes(code)) {
                try { await conn.updateBlockStatus(sender, "block"); }
                catch (e) { console.error("Autoblock error:", e.message); }
                return;
            }
        }

        // ── Group security ──────────────────────────────────
        if (isGroup && !isOwner) {
            if (config.antilink && /https?:\/\//i.test(body)) {
                try {
                    await conn.sendMessage(from, { delete: msg.key });
                    await conn.sendMessage(from, {
                        text: fancy(`⚠️ ᴀɴᴛɪʟɪɴᴋ\n@${sender.split("@")[0]} links not allowed`),
                        mentions: [sender]
                    });
                    return;
                } catch (e) { console.error("Antilink error:", e.message); }
            }

            if (config.antiscam && Array.isArray(config.scamWords) && body) {
                const lower = body.toLowerCase();
                if (config.scamWords.some(w => lower.includes(w))) {
                    try {
                        await conn.sendMessage(from, { delete: msg.key });
                        await conn.sendMessage(from, {
                            text: fancy(`⚠️ ꜱᴄᴀᴍ ᴀʟᴇʀᴛ!\n@${sender.split("@")[0]} sent scam content`),
                            mentions: [sender]
                        });
                        return;
                    } catch (e) { console.error("Antiscam error:", e.message); }
                }
            }

            if (config.antiporn && Array.isArray(config.pornWords) && body) {
                const lower = body.toLowerCase();
                if (config.pornWords.some(w => lower.includes(w))) {
                    try {
                        await conn.sendMessage(from, { delete: msg.key });
                        await conn.sendMessage(from, {
                            text: fancy(`🚫 ᴀɴᴛɪᴘᴏʀɴ\n@${sender.split("@")[0]} content deleted`),
                            mentions: [sender]
                        });
                        return;
                    } catch (e) { console.error("Antiporn error:", e.message); }
                }
            }

            if (config.antimedia && config.antimedia !== "off") {
                const mediaTypes = {
                    imageMessage: "image",
                    videoMessage: "video",
                    stickerMessage: "sticker",
                    documentMessage: "document",
                    audioMessage: "audio"
                };
                if (mediaTypes[type] &&
                    (config.antimedia === "all" || config.antimedia === mediaTypes[type])) {
                    try {
                        await conn.sendMessage(from, { delete: msg.key });
                        await conn.sendMessage(from, {
                            text: fancy(`🚫 ᴀɴᴛɪᴍᴇᴅɪᴀ\n${mediaTypes[type]} not allowed`),
                            mentions: [sender]
                        });
                        return;
                    } catch (e) { console.error("Antimedia error:", e.message); }
                }
            }
        }

        // ── AI chatbot (DMs only) ───────────────────────────
        if (
            config.aiEnabled !== false &&
            !isCmd && !msg.key.fromMe && !isGroup &&
            body && body.trim().length > 1 && config.aiModel
        ) {
            const last = aiCooldown.get(sender) || 0;
            if (Date.now() - last >= AI_COOLDOWN_MS) {
                aiCooldown.set(sender, Date.now());
                if (config.autoTyping) {
                    try { await conn.sendPresenceUpdate("composing", from); } catch {}
                }
                try {
                    const res = await axios.get(
                        `${config.aiModel}${encodeURIComponent(body)}`,
                        { timeout: 15000 }
                    );
                    const aiText = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
                    const response =
                        `╭─── • 🔑 • ───╮\n   ʀ ᴇ ᴘ ʟ ʏ\n╰─── • 🔑 • ───╯\n\n` +
                        `${fancy(aiText)}\n\n_${config.footer || "303-XMD — THE LAST KEY"}_`;
                    await conn.sendMessage(from, { text: response }, { quoted: msg });
                } catch (e) { console.error("AI error:", e.message); }
            }
        }

        // ── Commands (FLAT lookup — commands/*.js) ──────────
        if (isCmd) {
            if (config.autoTyping) {
                try { await conn.sendPresenceUpdate("composing", from); } catch {}
            }

            const cmdRoot = path.join(__dirname, "commands");
            if (!fs.existsSync(cmdRoot)) return;

            const cmdFile = path.join(cmdRoot, `${command}.js`);
            const commandModule = await loadCommand(cmdFile);

            if (commandModule && typeof commandModule.execute === "function") {
                const timeout = new Promise((_, rej) =>
                    setTimeout(() => rej(new Error("Command timeout")), COMMAND_TIMEOUT_MS)
                );
                try {
                    await Promise.race([
                        commandModule.execute(conn, msg, args, {
                            from, sender, fancy, isOwner, pushname, config, conn,
                            msg: m   // upsert event, kept for backwards compat
                        }),
                        timeout
                    ]);
                } catch (err) {
                    console.error("Command runtime error:", err.message);
                    try {
                        await conn.sendMessage(from, { text: fancy(`❌ Error: ${err.message}`) });
                    } catch {}
                }
            } else {
                // Always report unknown commands — including missing "menu"
                await conn.sendMessage(from, {
                    text: fancy(
                        `❌ Command "${command}" not found.\n\n📋 Type ${prefix}menu for available commands.`
                    )
                });
            }
        }
    } catch (err) {
        console.error("Handler error:", err);
    }
}