// commands/up.js — 303-XMD
const { fancy, runtime } = require("../lib/font");

module.exports = {
    name: "up",
    description: "Show bot uptime",
    category: "general",
    execute: async (conn, msg, args, ctx) => {
        const { from, config } = ctx;
        const uptime = runtime(process.uptime());
        const mem = process.memoryUsage();
        const memMB = (mem.rss / 1024 / 1024).toFixed(1);

        const text =
            `╭─── • 🔑 • ───╮\n   ${fancy("ᴜᴘᴛɪᴍᴇ")}\n╰─── • 🔑 • ───╯\n\n` +
            `⏱️ ${uptime}\n` +
            `💾 ${memMB} MB\n` +
            `🤖 ${config.botName} v${config.version}\n` +
            `🟢 ${fancy("ᴏɴʟɪɴᴇ")}\n\n` +
            `_${config.footer || "303-XMD — THE LAST KEY"}_`;

        await conn.sendMessage(from, { text }, { quoted: msg });
    }
};