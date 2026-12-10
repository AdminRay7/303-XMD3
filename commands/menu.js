// commands/menu.js — 303-XMD
const fs = require("fs-extra");
const path = require("path");
const { fancy, bold } = require("../lib/font");

const COMMANDS_DIR = path.join(__dirname); // commands/ (same folder as this file)

// ── Discover all commands ──────────────────────────────────
function discoverCommands() {
    const list = [];
    let items = [];
    try { items = fs.readdirSync(COMMANDS_DIR); } catch { return list; }

    for (const file of items) {
        if (!file.endsWith(".js")) continue;
        if (file === "menu.js") continue; // don't list menu itself (or DO — see below)
        const full = path.join(COMMANDS_DIR, file);
        try {
            const stat = fs.statSync(full);
            if (!stat.isFile()) continue;
            delete require.cache[require.resolve(full)];
            const mod = require(full);
            if (!mod || typeof mod.execute !== "function") continue;
            list.push({
                name: mod.name || file.replace(/\.js$/, ""),
                description: mod.description || "(no description)",
                category: (mod.category || "general").toLowerCase()
            });
        } catch (e) {
            // skip broken command silently, log once
            console.error(`[menu] failed to load ${file}:`, e.message);
        }
    }
    return list;
}

// ── Build menu text ────────────────────────────────────────
function buildMenu(config) {
    const cmds = discoverCommands();

    // Group by category
    const byCat = {};
    for (const c of cmds) {
        (byCat[c.category] = byCat[c.category] || []).push(c);
    }
    // Sort commands inside each category
    for (const cat of Object.keys(byCat)) {
        byCat[cat].sort((a, b) => a.name.localeCompare(b.name));
    }

    const prefix = config.prefix || ".";
    const uptime = process.uptime();
    const d = Math.floor(uptime / 86400);
    const h = Math.floor((uptime % 86400) / 3600);
    const m = Math.floor((uptime % 3600) / 60);

    let text =
        `╭─── • 🔑 • ───╮\n` +
        `   ${fancy(config.botName || "303-XMD")} ᴍᴇɴᴜ\n` +
        `╰─── • 🔑 • ───╯\n\n` +
        `👤 ${fancy("ᴏᴡɴᴇʀ:")} ${config.ownerName || "mr presenter"}\n` +
        `🔖 ${fancy("ᴠᴇʀꜱɪᴏɴ:")} ${config.version}\n` +
        `⚙️ ${fancy("ᴘʀᴇꜰɪx:")} ${prefix}\n` +
        `⏱️ ${fancy("ᴜᴘᴛɪᴍᴇ:")} ${d}ᴅ ${h}ʜ ${m}ᴍ\n` +
        `📦 ${fancy("ᴄᴏᴍᴍᴀɴᴅꜱ:")} ${cmds.length}\n\n`;

    // Emoji per category (optional nicety)
    const catEmoji = {
        general: "📌",
        admin: "🛡️",
        owner: "👑",
        media: "🎬",
        tools: "🧰",
        fun: "🎉",
        ai: "🤖",
        group: "👥"
    };

    for (const cat of Object.keys(byCat).sort()) {
        text += `╭── ${catEmoji[cat] || "▸"} ${fancy(cat.toUpperCase())} ──╮\n`;
        for (const c of byCat[cat]) {
            text += `│ ${prefix}${c.name}\n│   ${fancy(c.description)}\n`;
        }
        text += `╰──────────────────╯\n\n`;
    }

    text += `_${config.footer || "303-XMD — THE LAST KEY"}_`;
    return text;
}

// ── Execute ────────────────────────────────────────────────
module.exports = {
    name: "menu",
    description: "Show all available commands",
    category: "general",

    execute: async (conn, msg, args, ctx) => {
        const { from, config } = ctx;
        const text = buildMenu(config);

        if (config.menuImage && /^https?:\/\//i.test(config.menuImage)) {
            try {
                await conn.sendMessage(
                    from,
                    { image: { url: config.menuImage }, caption: text },
                    { quoted: msg }
                );
                return;
            } catch (e) {
                console.error("[menu] image failed, falling back to text:", e.message);
            }
        }

        await conn.sendMessage(from, { text }, { quoted: msg });
    },

    // ── Optional: button handler (used by presenter.js) ───
    handleButton: async (conn, msg, buttonId, { from }) => {
        const config = require("../config");
        // Simple behaviour — dump the same menu
        const text = buildMenu(config);
        await conn.sendMessage(from, { text });
    }
};