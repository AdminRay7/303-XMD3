// utils/helper.js — 303-XMD · THE LAST KEY
const crypto = require("crypto");
const fs = require("fs-extra");

module.exports = {
    // ── ID generation ───────────────────────────────────────
    // Returns a hex string of exactly `length` characters.
    // Clamped to [1, 256] to avoid crypto errors on bad input.
    generateId: (length = 8) => {
        const len = Math.max(1, Math.min(256, Number(length) || 8));
        return crypto.randomBytes(Math.ceil(len / 2)).toString("hex").slice(0, len);
    },

    // Collision-safe UUID v4 — use this if uniqueness is critical.
    generateUUID: () => crypto.randomUUID(),

    // ── Filesystem ─────────────────────────────────────────
    fileExists: async (filePath) => {
        try {
            await fs.access(filePath);
            return true;
        } catch {
            return false;
        }
    },

    ensureDir: async (dirPath) => {
        await fs.ensureDir(dirPath);
    },

    // ── Formatting ─────────────────────────────────────────
    formatBytes: (bytes, decimals = 2) => {
        const n = Number(bytes);
        if (!Number.isFinite(n) || n <= 0) return "0 Bytes";
        const k = 1024;
        const dm = Math.max(0, Number(decimals) || 0);
        const sizes = ["Bytes", "KB", "MB", "GB", "TB", "PB", "EB"];
        const i = Math.min(
            sizes.length - 1,
            Math.floor(Math.log(n) / Math.log(k))
        );
        return `${parseFloat((n / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
    },

    // ── Timing ─────────────────────────────────────────────
    delay: (ms) => {
        const t = Number(ms);
        const safe = Number.isFinite(t) && t > 0 ? Math.min(t, 2 ** 31 - 1) : 0;
        return new Promise(resolve => setTimeout(resolve, safe));
    },

    // ── Text cleaning ──────────────────────────────────────
    // Removes control chars + collapses whitespace, KEEPS Unicode
    // (emoji, Arabic, accented Latin, smallcaps, etc.).
    // preserveNewlines=true keeps line breaks (useful for menus).
    cleanText: (text, { preserveNewlines = false } = {}) => {
        if (text === undefined || text === null) return "";
        let s = String(text)
            // strip C0/C1 control chars except \n \r \t
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
            // strip zero-width / bidi controls that break WhatsApp rendering
            .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");

        if (preserveNewlines) {
            // collapse runs of spaces/tabs, keep \n and \r\n
            s = s.replace(/[ \t]+/g, " ").replace(/\r\n/g, "\n");
        } else {
            // collapse ALL whitespace (including newlines) to single spaces
            s = s.replace(/\s+/g, " ");
        }
        return s.trim();
    }
};