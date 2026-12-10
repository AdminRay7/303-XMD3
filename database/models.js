// database/models.js — ESM
import mongoose from "mongoose";

// ── JID validator ──────────────────────────────────────────
// Supports:
//   - user JID:        254794376595@s.whatsapp.net
//   - device JID:      254794376595:0@s.whatsapp.net   (Baileys 7.x adds :device)
//   - LID JID:         123456789012345@lid             (new in Baileys 7.x)
//   - group JID:       120363041234567890@g.us
//   - broadcast:       status@broadcast
//   - newsletter:      0029VbDUltrC6Zve91V0GW1u@newsletter
const jidValidator = {
    validator: (v) => {
        if (typeof v !== "string" || !v.length) return false;
        if (/^\d+(:\d+)?@s\.whatsapp\.net$/.test(v)) return true;
        if (/^\d+@lid$/.test(v)) return true;
        if (/^\d+@g\.us$/.test(v)) return true;
        if (/^[\w-]+@broadcast$/.test(v)) return true;
        if (/^[A-Za-z0-9]+@newsletter$/.test(v)) return true;
        return false;
    },
    message: (props) => `${props.value} is not a valid WhatsApp JID`
};

// ── User ───────────────────────────────────────────────────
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

// ── Session ────────────────────────────────────────────────
const sessionSchema = new mongoose.Schema({
    number: { type: String, required: true, unique: true },
    // Both creds and keys start empty so a brand-new user can pair.
    creds: { type: Object, default: {} },
    keys:  { type: Object, default: {} },
    updatedAt: { type: Date, default: Date.now }
});

// Auto-expire ONLY incomplete sessions (pairing never finished).
// Registered sessions are kept forever.
sessionSchema.index(
    { updatedAt: 1 },
    {
        expireAfterSeconds: 60 * 60 * 24 * 3, // 3 days
        partialFilterExpression: { "creds.creds.registered": { $ne: true } }
    }
);

// ── Channel Subscriber ─────────────────────────────────────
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

// ── Exports (idempotent — safe across hot reloads) ─────────
export const User =
    mongoose.models.User || mongoose.model("User", userSchema);

export const Session =
    mongoose.models.Session || mongoose.model("Session", sessionSchema);

export const ChannelSubscriber =
    mongoose.models.ChannelSubscriber ||
    mongoose.model("ChannelSubscriber", channelSubscriberSchema);

// ── Ensure indexes are created (call once after mongoose.connect) ──
export async function ensureIndexes() {
    try {
        await Promise.all([
            User.createIndexes(),
            Session.createIndexes(),
            ChannelSubscriber.createIndexes()
        ]);
        console.log("✅ Mongoose indexes ensured.");
    } catch (e) {
        console.error("Failed to create indexes:", e.message);
    }
}