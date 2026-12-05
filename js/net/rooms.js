// Which rooms service online co-op uses, decided at build time:
//  - Cassette build (`npm run build:cassette`): Cassette's own rooms,
//    from the client main.js created after `Cassette.ready`.
//  - Online build (`npm run build:online`, Dokci): RelayRooms, over the
//    game's own relay (server/relay.mjs) at the page's host.
//  - Plain production build (Netlify): RelayRooms over Dokci's relay
//    (__RELAY_URL__, see webpack.config.js). Either way the Online button
//    shows only while the relay answers (ui-online.js, RelayRooms.probe).
//  - Dev server (`npm run dev`): LocalRooms, which links browser tabs.
import { LocalRooms } from './LocalRooms.js';
import { RelayRooms } from './RelayRooms.js';

/* global __CASSETTE__, __RELAY_ROOMS__, __RELAY_URL__, __LOCAL_ROOMS__ */
export function getRoomsApi() {
    if (__CASSETTE__) {
        const client = window.__cassetteClient;
        return client && client.rooms ? client.rooms : null;
    }
    if (__RELAY_ROOMS__) return RelayRooms.instance({ url: __RELAY_URL__ });
    if (__LOCAL_ROOMS__) return LocalRooms.instance();
    return null;
}
