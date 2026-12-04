// Which rooms service online co-op uses, decided at build time:
//  - Cassette build (`npm run build:cassette`): Cassette's own rooms,
//    from the client main.js created after `Cassette.ready`.
//  - Online build (`npm run build:online`, Dokci): RelayRooms, over the
//    game's own relay (server/relay.mjs) at the page's host.
//  - Dev server (`npm run dev`): LocalRooms, which links browser tabs.
//  - Plain production build (Netlify): none, and the Online button stays hidden.
import { LocalRooms } from './LocalRooms.js';
import { RelayRooms } from './RelayRooms.js';

/* global __CASSETTE__, __RELAY_ROOMS__, __LOCAL_ROOMS__ */
export function getRoomsApi() {
    if (__CASSETTE__) {
        const client = window.__cassetteClient;
        return client && client.rooms ? client.rooms : null;
    }
    if (__RELAY_ROOMS__) return RelayRooms.instance();
    if (__LOCAL_ROOMS__) return LocalRooms.instance();
    return null;
}
