// commands/status.js — 303-XMD
const { fancy } = require("../lib/font");

module.exports = {
    name: "status",
    description: "Show bot status and feature toggles",
    category: "general",
    execute: async (conn, msg, args, ctx) => {
        const { from, config, sender, isOwner } = ctx;

        const flag = v => (v ? "✅" : "❌");
        const uptime = process.uptime();
        const d = Math.floor(uptime / 86400);
        const h = Math.floor((uptime % 86400) / 3600);
        const m = Math.floor((uptime % 3600) / 60);

        const text =
            `╭─── • 🔑 • ───╮\n   ${fancy(config.botName)} ꜱᴛᴀᴛᴜꜱ\n╰─── • 🔑 • ───╯\n\n` +
            `🤖 ᴠᴇʀꜱɪᴏɴ: ${config.version}\n` +
            `🌐 ᴍᴏᴅᴇ: ${config.workMode}\n` +
            `⏱️ ᴜᴘᴛɪᴍᴇ: ${d}ᴅ ${h}ʜ ${m}ᴍ\n\n` +
            `${fancy("ꜰᴇᴀᴛᴜʀᴇꜱ")}\n` +
            `${flag(config.autoRead)} Auto-read\n` +
            `${flag(config.autoReact)} Auto-react\n` +
            `${flag(config.autoSave)} Auto-save\n` +
            `${flag(config.autoTyping)} Auto-typing\n` +
            `${flag(config.anticall)} Anti-call\n` +
            `${flag(config.antibug)} Anti-bug\n` +
            `${flag(config.antispam)} Anti-spam\n` +
            `${flag(config.antilink)} Anti-link\n` +
            `${flag(config.antiscam)} Anti-scam\n` +
            `${flag(config.antiporn)} Anti-porn\n` +
            `${flag(config.antimedia !== "off")} Anti-media\n\n` +
            `${fancy("ꜱᴛᴀᴛᴜꜱ")}\n` +
            `${flag(config.autoStatus?.view)} View\n` +
            `${flag(config.autoStatus?.like)} Like\n` +
            `${flag(config.autoStatus?.reply)} Reply\n\n` +
            `_${config.footer || "303-XMD — THE LAST KEY"}_`;

        await conn.sendMessage(from, { text }, { quoted: msg });
    }
};