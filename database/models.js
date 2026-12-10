// database/models.js — 303-XMD · THE LAST KEY
const mongoose = require("mongoose");

const jidValidator = {
    validator: v => /@(s\.whatsapp\.net|g\.us|broadcast|newsletter)$/.test(v),
    message: props => `${props.value} is not a valid WhatsApp JID`
};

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

// NEW: Session Schema for Multi-User
const sessionSchema = new mongoose.Schema({
    number: { type: String, required: true, unique: true },
    creds: { type: Object, required: true }, // Baileys auth creds
    keys: { type: Object, required: true },  // Baileys auth keys
    updatedAt: { type: Date, default: Date.now }
});

module.exports = {
    User: mongoose.models.User || mongoose.model("User", userSchema),
    Session: mongoose.models.Session || mongoose.model("Session", sessionSchema),
};