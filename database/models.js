// database/models.js — 303-XMD · THE LAST KEY
const mongoose = require("mongoose");

// ── Shared JID validator ─────────────────────────────────────
const jidValidator = {
    validator: v => /@(s\.whatsapp\.net|g\.us|broadcast|newsletter)$/.test(v),
    message: props => `${props.value} is not a valid WhatsApp JID`
};

// ── User ─────────────────────────────────────────────────────
const userSchema = new mongoose.Schema(
    {
        jid: { type: String, required: true, unique: true, validate: jidValidator },
        name: { type: String, default: "Unknown" },
        deviceId: { type: String },
        linkedAt: { type: Date, default: Date.now },
        isActive: { type: Boolean, default: true },
        mustFollowChannel: { type: Boolean, default: false },
        lastActive: { type: Date, default: Date.now },
        lastMessageTime: { type: Number, default: 0 }, // epoch ms — matches presenter.js arithmetic
        messageCount: { type: Number, default: 0 },
        spamCount: { type: Number, default: 0 },
        warnings: { type: Number, default: 0 },
        joinedGroups: [{ type: String }],
        joinedAt: { type: Date, default: Date.now }
    },
    { timestamps: true } // adds createdAt + updatedAt
);

// ── Group ────────────────────────────────────────────────────
const groupSchema = new mongoose.Schema(
    {
        jid: { type: String, required: true, unique: true, validate: jidValidator },
        name: { type: String, default: "" },
        sleeping: { type: Boolean, default: false },
        participants: [{ type: String }]
    },
    { timestamps: true }
);

// ── ChannelSubscriber ────────────────────────────────────────
const channelSubscriberSchema = new mongoose.Schema(
    {
        jid: { type: String, required: true, unique: true, validate: jidValidator },
        name: { type: String, default: "Unknown" },
        subscribedAt: { type: Date, default: Date.now },
        lastActive: { type: Date, default: Date.now },
        isActive: { type: Boolean, default: true },
        autoFollow: { type: Boolean, default: true } // ← was missing; presenter.js sets it
    },
    { timestamps: true }
);

// ── Safe model registration (prevents OverwriteModelError on hot reload) ─
module.exports = {
    User: mongoose.models.User || mongoose.model("User", userSchema),
    Group: mongoose.models.Group || mongoose.model("Group", groupSchema),
    ChannelSubscriber:
        mongoose.models.ChannelSubscriber ||
        mongoose.model("ChannelSubscriber", channelSubscriberSchema)
};