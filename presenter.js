// presenter.js — 303-XMD message handler
const fs = require('fs-extra');
const path = require('path');
const axios = require('axios');
const config = require('./config');
const { fancy } = require('./lib/font');
const { User, ChannelSubscriber } = require('./database/models');

// Per-user AI cooldown (jid -> timestamp)
const aiCooldown = new Map();
const AI_COOLDOWN_MS = 8000;

const COMMAND_TIMEOUT_MS = 30000;

// Normalize owner numbers for safe equality matching
function isOwnerNumber(senderJid) {
    const raw = (senderJid || '').split('@')[0].split(':')[0];
    const ownerList = String(config.ownerNumber || '')
        .split(',')
        .map(s => s.trim().replace(/\D/g, ''))
        .filter(Boolean);
    return ownerList.includes(raw.replace(/\D/g, ''));
}

function getBody(msg) {
    const m = msg.message || {};
    if (m.conversation) return m.conversation;
    if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
    if (m.imageMessage?.caption) return m.imageMessage.caption;
    if (m.videoMessage?.caption) return m.videoMessage.caption;
    if (m.buttonsResponseMessage?.selectedButtonId) return m.buttonsResponseMessage.selectedButtonId;
    return '';
}

module.exports = async (conn, m) => {
    try {
        if (!m?.messages?.[0]) return;
        const msg = m.messages[0];
        if (!msg.message) return;

        const from = msg.key.remoteJid;
        const type = Object.keys(msg.message)[0];
        const sender = msg.key.participant || msg.key.remoteJid;
        const pushname = msg.pushName || 'Unknown Soul';

        // ── Button interactions ─────────────────────────────
        if (type === 'buttonsResponseMessage') {
            const buttonMsg = msg.message.buttonsResponseMessage;
            const buttonId = buttonMsg?.selectedButtonId;
            const text = buttonMsg?.selectedDisplayText || '';

            console.log(fancy(`[BUTTON] ${sender} pressed: ${buttonId}`));

            const menuPath = path.join(__dirname, 'commands', 'main', 'menu.js');
            if (fs.existsSync(menuPath)) {
                try {
                    delete require.cache[require.resolve(menuPath)];
                    const menuModule = require(menuPath);
                    if (menuModule.handleButton) {
                        await menuModule.handleButton(conn, msg, buttonId, { from, sender });
                    } else {
                        await conn.sendMessage(from, {
                            text: fancy(`🔘 You pressed: ${text}\n\nType .menu to see full menu.`)
                        });
                    }
                } catch (e) {
                    console.error('Button handler error:', e);
                }
            }
            return;
        }

        const body = getBody(msg);
        const isGroup = from.endsWith('@g.us');
        const isOwner = isOwnerNumber(sender) || !!msg.key.fromMe;
        const prefix = config.prefix || '.';
        const isCmd = body && body.startsWith(prefix);
        const command = isCmd
            ? body.slice(prefix.length).trim().split(/\s+/)[0].toLowerCase()
            : '';
        const args = body ? body.trim().split(/\s+/).slice(1) : [];

        // Skip our own newsletter channel
        if (config.newsletterJid && from === config.newsletterJid) return;

        // ── Auto read ───────────────────────────────────────
        if (config.autoRead) {
            try { await conn.readMessages([msg.key]); }
            catch (e) { console.error('Auto read error:', e.message); }
        }

        // ── Auto react (DMs only) ───────────────────────────
        if (config.autoReact && !msg.key.fromMe && !isGroup) {
            try {
                const reactions = ['🥀', '❤️', '🔥', '⭐', '✨'];
                const r = reactions[Math.floor(Math.random() * reactions.length)];
                await conn.sendMessage(from, { react: { text: r, key: msg.key } });
            } catch (e) { console.error('Auto react error:', e.message); }
        }

        // ── Ensure user record (needed for both save + spam) ─
        let user = null;
        if (!isGroup && !isOwner) {
            try {
                user = await User.findOne({ jid: sender });
                if (!user) {
                    user = new User({
                        jid: sender,
                        name: pushname,
                        lastActive: new Date(),
                        messageCount: 1,
                        spamCount: 0,
                        lastMessageTime: 0
                    });
                    await user.save();
                } else {
                    user.messageCount = (user.messageCount || 0) + 1;
                    user.lastActive = new Date();
                    await user.save();
                }
                if (config.autoSave) console.log(fancy(`[SAVE] ${pushname} (${sender})`));
            } catch (e) { console.error('Auto save error:', e.message); }
        }

        // ── Work mode ───────────────────────────────────────
        if (config.workMode === 'private' && !isOwner) return;

        // ── Channel subscription (non-blocking notice) ──────
        if (!isOwner && !isGroup && config.channelLink) {
            try {
                let sub = await ChannelSubscriber.findOne({ jid: sender, isActive: true });
                if (!sub) {
                    await ChannelSubscriber.create({
                        jid: sender,
                        name: pushname,
                        subscribedAt: new Date(),
                        isActive: true,
                        autoFollow: true
                    });
                    await conn.sendMessage(from, {
                        text: fancy(
                            `╭── • 🥀 • ──╮\n  ${fancy('ᴄʜᴀɴɴᴇʟ ꜱᴜʙꜱᴄʀɪᴘᴛɪᴏɴ')}\n╰── • 🥀 • ──╯\n\n` +
                            `✅ Auto-subscribed!\n\n🔗 ${config.channelLink}\n\nYou can now use all features.`
                        )
                    });
                    console.log(fancy(`✅ Auto-subscribed ${sender}`));
                } else {
                    sub.lastActive = new Date();
                    await sub.save();
                }
            } catch (e) { console.error('Channel sub error:', e.message); }
        }

        // ── Anti-bug (safer: count invisible chars) ─────────
        if (config.antibug && body) {
            const invisibleCount = (body.match(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g) || []).length;
            // Only act if message is *mostly* invisible junk (avoids false positives on Arabic/Hebrew/emoji ZWJ)
            if (invisibleCount > 0 && invisibleCount >= body.length * 0.4) {
                try {
                    await conn.sendMessage(from, { delete: msg.key });
                    await conn.sendMessage(from, {
                        text: fancy(`🚫 ʙᴜɢ ᴅᴇᴛᴇᴄᴛᴇᴅ\n@${sender.split('@')[0]} sent malicious content`),
                        mentions: [sender]
                    });
                    return;
                } catch (e) { console.error('Antibug error:', e.message); }
            }
        }

        // ── Anti-spam ───────────────────────────────────────
        if (config.antispam && !isOwner && !isGroup && user) {
            try {
                const now = Date.now();
                const diff = now - (user.lastMessageTime || 0);
                if (diff < 60000) {
                    user.spamCount = (user.spamCount || 0) + 1;
                } else {
                    user.spamCount = 0;
                }
                user.lastMessageTime = now;

                if (user.spamCount >= 5) {
                    user.spamCount = 0;  // reset even if action fails
                    await user.save();
                    if (isGroup) {
                        try {
                            await conn.groupParticipantsUpdate(from, [sender], 'remove');
                            await conn.sendMessage(from, {
                                text: fancy(`🚫 ꜱᴘᴀᴍᴍᴇʀ ʀᴇᴍᴏᴠᴇᴅ\n@${sender.split('@')[0]} removed for spamming`),
                                mentions: [sender]
                            });
                        } catch (e) { console.error('Spam-remove error:', e.message); }
                    } else {
                        try { await conn.updateBlockStatus(sender, 'block'); }
                        catch (e) { console.error('Spam-block error:', e.message); }
                    }
                } else {
                    await user.save();
                }
            } catch (e) { console.error('Antispam error:', e.message); }
        }

        // ── Auto-block by country code ──────────────────────
        if (Array.isArray(config.autoblock) && config.autoblock.length > 0 && !isOwner) {
            const num = (sender.split('@')[0] || '').replace(/\D/g, '');
            const code = num.slice(0, 3);
            if (code && config.autoblock.includes(code)) {
                try { await conn.updateBlockStatus(sender, 'block'); }
                catch (e) { console.error('Autoblock error:', e.message); }
                return;
            }
        }

        // ── Group security ──────────────────────────────────
        if (isGroup && !isOwner) {
            if (config.antilink && /https?:\/\//i.test(body)) {
                try {
                    await conn.sendMessage(from, { delete: msg.key });
                    await conn.sendMessage(from, {
                        text: fancy(`⚠️ ᴀɴᴛɪʟɪɴᴋ\n@${sender.split('@')[0]} links not allowed`),
                        mentions: [sender]
                    });
                    return;
                } catch (e) { console.error('Antilink error:', e.message); }
            }

            if (config.antiscam && Array.isArray(config.scamWords) && body) {
                const lower = body.toLowerCase();
                if (config.scamWords.some(w => lower.includes(w))) {
                    try {
                        await conn.sendMessage(from, { delete: msg.key });
                        await conn.sendMessage(from, {
                            text: fancy(`⚠️ ꜱᴄᴀᴍ ᴀʟᴇʀᴛ!\n@${sender.split('@')[0]} sent scam content`),
                            mentions: [sender]
                        });
                        return;
                    } catch (e) { console.error('Antiscam error:', e.message); }
                }
            }

            if (config.antiporn && Array.isArray(config.pornWords) && body) {
                const lower = body.toLowerCase();
                if (config.pornWords.some(w => lower.includes(w))) {
                    try {
                        await conn.sendMessage(from, { delete: msg.key });
                        await conn.sendMessage(from, {
                            text: fancy(`🚫 ᴀɴᴛɪᴘᴏʀɴ\n@${sender.split('@')[0]} content deleted`),
                            mentions: [sender]
                        });
                        return;
                    } catch (e) { console.error('Antiporn error:', e.message); }
                }
            }

            if (config.antimedia && config.antimedia !== 'off') {
                const mediaTypes = {
                    imageMessage: 'photo',
                    videoMessage: 'video',
                    stickerMessage: 'sticker'
                };
                if (mediaTypes[type] &&
                    (config.antimedia === 'all' || config.antimedia === mediaTypes[type])) {
                    try {
                        await conn.sendMessage(from, { delete: msg.key });
                        await conn.sendMessage(from, {
                            text: fancy(`🚫 ᴀɴᴛɪᴍᴇᴅɪᴀ\n${mediaTypes[type]} not allowed`),
                            mentions: [sender]
                        });
                        return;
                    } catch (e) { console.error('Antimedia error:', e.message); }
                }
            }
        }

        // ── AI chatbot (DMs only, with cooldown) ────────────
        if (
            !isCmd && !msg.key.fromMe && !isGroup &&
            body && body.trim().length > 1 && config.aiModel
        ) {
            const last = aiCooldown.get(sender) || 0;
            if (Date.now() - last >= AI_COOLDOWN_MS) {
                aiCooldown.set(sender, Date.now());
                if (config.autoTyping) {
                    try { await conn.sendPresenceUpdate('composing', from); }
                    catch (_) {}
                }
                try {
                    const res = await axios.get(
                        `${config.aiModel}${encodeURIComponent(body)}`,
                        { timeout: 15000 }
                    );
                    const aiText = typeof res.data === 'string'
                        ? res.data
                        : JSON.stringify(res.data);
                    const response =
                        `╭─── • 🥀 • ───╮\n   ʀ ᴇ ᴘ ʟ ʏ\n╰─── • 🥀 • ───╯\n\n` +
                        `${fancy(aiText)}\n\n_ᴅᴇᴠᴇʟᴏᴘᴇʀ: ꜱᴛᴀɴʏᴛᴢ_`;
                    await conn.sendMessage(from, { text: response }, { quoted: msg });
                } catch (e) { console.error('AI error:', e.message); }
            }
        }

        // ── Commands ────────────────────────────────────────
        if (isCmd) {
            if (config.autoTyping) {
                try { await conn.sendPresenceUpdate('composing', from); }
                catch (_) {}
            }

            const cmdRoot = path.join(__dirname, 'commands');
            if (!fs.existsSync(cmdRoot)) return;

            let commandFound = false;
            let commandModule = null;

            const findCommand = (dir) => {
                if (commandFound) return;
                let items;
                try { items = fs.readdirSync(dir); }
                catch { return; }

                for (const item of items) {
                    if (commandFound) return;
                    const itemPath = path.join(dir, item);
                    let stat;
                    try { stat = fs.statSync(itemPath); }
                    catch { continue; }

                    if (stat.isDirectory()) {
                        // Skip hidden and node_modules
                        if (item.startsWith('.') || item === 'node_modules') continue;
                        findCommand(itemPath);
                        if (commandFound) return;
                    } else if (item === `${command}.js`) {
                        commandFound = true;
                        try {
                            delete require.cache[require.resolve(itemPath)];
                            commandModule = require(itemPath);
                        } catch (e) {
                            console.error(`Failed to load ${itemPath}:`, e.message);
                            commandFound = false;
                        }
                        return;
                    }
                }
            };

            findCommand(cmdRoot);

            if (commandModule && typeof commandModule.execute === 'function') {
                const timeout = new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('Command timeout')), COMMAND_TIMEOUT_MS)
                );
                try {
                    await Promise.race([
                        commandModule.execute(conn, msg, args, {
                            from, sender, fancy, isOwner, pushname, config, conn, msg: m
                        }),
                        timeout
                    ]);
                } catch (err) {
                    console.error('Command runtime error:', err.message);
                    await conn.sendMessage(from, {
                        text: fancy(`❌ Error: ${err.message}`)
                    });
                }
            } else if (command !== 'menu') {
                await conn.sendMessage(from, {
                    text: fancy(
                        `❌ Command "${command}" not found.\n\n` +
                        `📋 Type ${prefix}menu for available commands.`
                    )
                });
            }
        }
    } catch (err) {
        console.error('Handler error:', err);
    }
};