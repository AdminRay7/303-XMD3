// database/models.js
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

const sessionSchema = new mongoose.Schema({
    number: { type: String, required: true, unique: true },
    creds: { type: Object, required: true },
    // 🔥 FIX: Removed required: true so new users can pair
    keys: { type: Object, default: {} }, 
    updatedAt: { type: Date, default: Date.now }
});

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

module.exports = {
    User: mongoose.models.User || mongoose.model("User", userSchema),
    Session: mongoose.models.Session || mongoose.model("Session", sessionSchema),
    ChannelSubscriber:
        mongoose.models.ChannelSubscriber ||
        mongoose.model("ChannelSubscriber", channelSubscriberSchema)
};