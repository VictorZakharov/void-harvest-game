// Which rooms service online co-op uses, decided at build time:
//  - Cassette build (`npm run build:cassette`): Cassette's own rooms,
//    from the client main.js created after `Cassette.ready`.
//  - Dev server (`npm run dev`): LocalRooms, which links browser tabs.
//  - Plain production build (Netlify): none, and the Online button stays hidden.
import { LocalRooms } from './LocalRooms.js';

/* global __CASSETTE__, __LOCAL_ROOMS__ */
export function getRoomsApi() {
    if (__CASSETTE__) {
        const client = window.__cassetteClient;
        return client && client.rooms ? client.rooms : null;
    }
    if (__LOCAL_ROOMS__) return LocalRooms.instance();
    return null;
}
