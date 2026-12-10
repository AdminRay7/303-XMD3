// lib/font.js — 303-XMD · THE LAST KEY (ESM)
// Smallcaps + a few extra style helpers + safe runtime formatter.

const SMALL = {
    s: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    f:
        "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ" + // lowercase
        "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ" + // uppercase → same smallcaps (intentional)
        "₀₁₂₃₄₅₆₇₈₉"                       // digits
};

const BOLD = {
    s: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    f:
        "𝐚𝐛𝐜𝐝𝐞𝐟𝐠𝐡𝐢𝐣𝐤𝐥𝐦𝐧𝐨𝐩𝐪𝐫𝐬𝐭𝐮𝐯𝐰𝐱𝐲𝐳" +
        "𝐀𝐁𝐂𝐃𝐄𝐅𝐆𝐇𝐈𝐉𝐊𝐋𝐌𝐍𝐎𝐏𝐐𝐑𝐒𝐓𝐔𝐕𝐖𝐗𝐘𝐙" +
        "𝟎𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖𝟗"
};

const MONO = {
    s: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    f:
        "𝚊𝚋𝚌𝚍𝚎𝚏𝚐𝚑𝚒𝚓𝚔𝚕𝚖𝚗𝚘𝚙𝚚𝚛𝚜𝚝𝚞𝚟𝚠𝚡𝚢𝚣" +
        "𝙰𝙱𝙲𝙳𝙴𝙵𝙶𝙷𝙸𝙹𝙺𝙻𝙼𝙽𝙾𝙿𝚀𝚁𝚂𝚃𝚄𝚅𝚆𝚇𝚈𝚉" +
        "𝟶𝟷𝟸𝟹𝟺𝟻𝟼𝟽𝟾𝟿"
};

// ── Build a Map once per style for O(1) lookups ────────────
// CRITICAL: iterate by CODEPOINT (not code unit) so astral-plane
// characters like 𝐚 (U+1D41A) map correctly. A naive `f[i]` on
// a surrogate pair would break BOLD and MONO output.
function buildMap({ s, f }) {
    const m = new Map();
    const srcChars = [...s];   // split by codepoint
    const dstChars = [...f];   // split by codepoint
    for (let i = 0; i < srcChars.length; i++) {
        m.set(srcChars[i], dstChars[i] ?? srcChars[i]);
    }
    return m;
}

const SMALL_MAP = buildMap(SMALL);
const BOLD_MAP  = buildMap(BOLD);
const MONO_MAP  = buildMap(MONO);

// ── Internal: apply a map to a string, safely ───────────────
function apply(map, input) {
    if (input === undefined || input === null) return "";
    const str = String(input);
    const out = [];
    for (const ch of str) out.push(map.get(ch) ?? ch);
    return out.join("");
}

// ── Public helpers ──────────────────────────────────────────
export function fancy(input) {
    return apply(SMALL_MAP, input);
}

export function bold(input) {
    return apply(BOLD_MAP, input);
}

export function mono(input) {
    return apply(MONO_MAP, input);
}

// ── Runtime formatter ──────────────────────────────────────
export function runtime(seconds) {
    let s = Number(seconds);
    if (!Number.isFinite(s) || s < 0) s = 0;
    s = Math.floor(s);

    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;

    return `${d}ᴅ ${h}ʜ ${m}ᴍ ${sec}ꜱ`;
}

// Optional: default export for `import font from "./lib/font.js"`
export default { fancy, bold, mono, runtime };