// commands/owner.js — 303-XMD
const { fancy } = require("../lib/font");

module.exports = {
    name: "owner",
    description: "Show bot owner contact",
    category: "general",
    execute: async (conn, msg, args, ctx) => {
        const { from, config } = ctx;

        const numbers = String(config.ownerNumber)
            .split(",")
            .map(s => s.replace(/\D/g, ""))
            .filter(Boolean);

        const contactLines = numbers
            .map((n, i) => `  ${i + 1}. +${n}`)
            .join("\n");

        const text =
            `╭─── • 🔑 • ───╮\n   ${fancy("ᴏᴡɴᴇʀ")}\n╰─── • 🔑 • ───╯\n\n` +
            `👤 ${config.ownerName || "mr presenter"}\n` +
            `📧 ${config.adminEmail || "ryanobanga243@gmail.com"}\n\n` +
            `${fancy("ᴄᴏɴᴛᴀᴄᴛꜱ:")}\n${contactLines}\n\n` +
            `🔗 ${config.channelLink || "—"}\n\n` +
            `_${config.footer || "303-XMD — THE LAST KEY"}_`;

        await conn.sendMessage(from, { text }, { quoted: msg });

        // Send owner contact card (first owner only)
        if (numbers[0]) {
            const vcard =
                `BEGIN:VCARD\nVERSION:3.0\n` +
                `FN:${config.ownerName || "mr presenter"}\n` +
                `TEL;type=CELL;type=VOICE;waid=${numbers[0]}:+${numbers[0]}\n` +
                `END:VCARD`;
            await conn.sendMessage(from, {
                contacts: {
                    displayName: config.ownerName || "mr presenter",
                    contacts: [{ vcard }]
                }
            });
        }
    }
};