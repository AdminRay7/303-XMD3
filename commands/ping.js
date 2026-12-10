// commands/ping.js — 303-XMD
const { fancy } = require("../lib/font");

module.exports = {
    name: "ping",
    description: "Check bot response time",
    category: "general",
    execute: async (conn, msg, args, ctx) => {
        const { from } = ctx;
        const start = Date.now();
        const sent = await conn.sendMessage(from, { text: fancy("🏓 Pinging…") });
        const latency = Date.now() - start;

        await conn.sendMessage(from, {
            text: fancy(`🏓 ᴘᴏɴɢ!\n\n⚡ ʟᴀᴛᴇɴᴄʏ: ${latency} ms`),
            edit: sent.key
        });
    }
};