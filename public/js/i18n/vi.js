// Vietnamese dictionary, assembled from parts (one per area of the app).
import a from './vi-a.js';
import b from './vi-b.js';
import c from './vi-c.js';
import d from './vi-d.js';
import e from './vi-e.js';
import f from './vi-f.js';
import g from './vi-g.js';
import server from './vi-server.js';

export default { ...server, ...a, ...b, ...c, ...d, ...e, ...f, ...g };

// Pattern keys ("Client "{name}" created") are matched against server messages only from
// this part, so generic UI keys like "{name} restarted" never half-translate a server message.
export { server };
