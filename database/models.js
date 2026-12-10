// database/models.js — 303-XMD · THE LAST KEY
const mongoose = require("mongoose");

// ── Shared JID validator ─────────────────────────────────────
const jidValidator = {
    validator: v => /@(s\.whatsapp\.net|g\.us|broadcast|newsletter)$/.test(v),
    message: props => `${props.value} is not a valid WhatsApp JID`
};

// ── User Schema ──────────────────────────────────────────────
// Tracks users who interact with the bot (for spam protection, etc.)
const userSchema = new mongoose.Schema(
    {
        jid: { type: String, required: true, unique: true, validate: jidValidator },
        name: { type: String, default: "Unknown" },
        isActive: { type: Boolean, default: true },
        lastMessageTime: { type: Date }, 
        messageCount: { type: Number, default: 0 },
        spamCount: { type: Number, default: 0 }
    },
    { timestamps: true }
);

// ── Session Schema ───────────────────────────────────────────
// CRITICAL FOR MULTI-USER: Stores Baileys auth credentials so 
// sessions survive Render restarts without needing to re-pair.
const sessionSchema = new mongoose.Schema({
    number: { type: String, required: true, unique: true }, // e.g. "254794376595"
    creds: { type: Object, required: true }, // Baileys auth creds
    keys: { type: Object, required: true },  // Baileys auth keys
    updatedAt: { type: Date, default: Date.now }
});

// ── Channel Subscriber Schema ────────────────────────────────
const channelSubscriberSchema = new mongoose.Schema(
    {
        jid: { type: String, required: true, unique: true, validate: jidValidator },
        name: { type: String, default: "Unknown" },
        subscribedAt: { type: Date, default: Date.now },
        lastActive: { type: Date, default: Date.now },
        isActive: { type: Boolean, default: true },
        autoFollow: { type: Boolean, default: true }
    },
    { timestamps: true }
);

// ── Safe model registration ──────────────────────────────────
module.exports = {
    User: mongoose.models.User || mongoose.model("User", userSchema),
    Session: mongoose.models.Session || mongoose.model("Session", sessionSchema),
    ChannelSubscriber:
        mongoose.models.ChannelSubscriber ||
        mongoose.model("ChannelSubscriber", channelSubscriberSchema)
};