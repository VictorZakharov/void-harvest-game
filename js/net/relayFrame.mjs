// ==================== ONLINE CO-OP: RELAY FRAMES ====================
// The one frame the game's relay (server/relay.mjs) and RelayRooms speak
// over a WebSocket: a u16 header length, the header as JSON (what it is,
// which room, who to), then the message's binary payload, if it has one.
// A snapshot's bytes ride as bytes (no base64), so the relay adds only
// the header's few dozen bytes to each message.
// Shared by the browser build and the Node relay, so it imports nothing.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** One frame: `head` (a plain object) and an optional binary `payload`. */
export function encodeFrame(head, payload) {
    const json = encoder.encode(JSON.stringify(head));
    if (json.length > 0xffff) throw new Error('relay frame header too long');
    const body = payload ? toBytes(payload) : null;
    const out = new Uint8Array(2 + json.length + (body ? body.length : 0));
    out[0] = json.length >> 8;
    out[1] = json.length & 0xff;
    out.set(json, 2);
    if (body) out.set(body, 2 + json.length);
    return out;
}

/** The frame's `head` and `payload` (null when it has none); null for a malformed frame. */
export function decodeFrame(data) {
    const bytes = toBytes(data);
    if (bytes.length < 2) return null;
    const len = (bytes[0] << 8) | bytes[1];
    if (2 + len > bytes.length) return null;
    let head;
    try {
        head = JSON.parse(decoder.decode(bytes.subarray(2, 2 + len)));
    } catch (e) {
        return null;
    }
    if (!head || typeof head !== 'object' || Array.isArray(head)) return null;
    const payload = bytes.length > 2 + len ? bytes.subarray(2 + len) : null;
    return { head, payload };
}

/** A Uint8Array view of an ArrayBuffer, typed array or Node Buffer (no copy). */
export function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return new Uint8Array(data);
}
