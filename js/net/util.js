// Small helpers shared by the online co-op modules.

/** Escapes text for innerHTML (player names come from other people). */
export function escapeHtml(text) {
    return String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Seat colors: one per possible online player, readable on dark ground
export const SEAT_COLORS = ['#00ffff', '#ffaa44', '#ff55dd', '#88ff55'];
