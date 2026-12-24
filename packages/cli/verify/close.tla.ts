// `serve`'s close() (../src/serve.ts) while a build runs, with one EventSource. Its stream ends, and it asks for another a
// second later, over the connection it still has or a new one.
let building = true;
let phase: 'serving' | 'closing' | 'closed' = 'serving';
let connection: 'streaming' | 'idle' | 'none' = 'streaming';

/** @fair */
export const close = () => {
  if (phase !== 'serving') return;
  phase = 'closing';
  connection = 'idle';
};
/** @fair */
export const built = () => {
  if (building) building = false;
};
export const dropIdleConnection = () => {
  if (connection === 'idle') connection = 'none';
};
/** @fair */
export const askAgain = () => {
  if (connection === 'idle' || (connection === 'none' && phase === 'serving')) connection = 'streaming';
};
/** @fair */
export const cutConnections = () => {
  if (phase === 'closing' && !building) connection = 'none';
};
/** @fair the server's own `close` calls back once nothing is connected */
export const end = () => {
  if (phase === 'closing' && !building && connection === 'none') phase = 'closed';
};

/** @eventually */
export const closes = () => phase === 'closed';
