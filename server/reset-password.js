'use strict';

// Reset the admin password from the command line:
//   sudo bash /opt/wireguard-ui/install.sh --reset-password
//   WGUI_NEW_PASSWORD=… node server/reset-password.js   (random password if unset)

const config = require('./config');
const auth = require('./auth');
const { openDb } = require('./db');
const { createStore } = require('./store');

process.umask(0o077);

(async () => {
  const store = createStore(openDb(config.dataDir));
  // The new password comes from the environment, never the command line (visible in ps)
  const password = process.env.WGUI_NEW_PASSWORD || auth.randomPassword(16);
  if (password.length < 8) throw new Error('Password must be at least 8 characters');
  const hash = await auth.hashPassword(password);
  const user = store.getUserByName(config.adminUser);
  if (user) store.setUserPassword(user.id, hash);
  else store.createUser(config.adminUser, hash);
  // Whoever has root here may have lost their phone too: two-factor sign-in is turned off
  const had2fa = !!(user && user.totp_enabled);
  if (user) store.setUserTotp(user.id, {});
  store.db.exec('DELETE FROM auth_sessions');
  store.addEvent('auth.password', `Admin password reset from the command line${had2fa ? ' (two-factor sign-in turned off)' : ''}`, { actor: 'cli' });
  console.log(`Username: ${config.adminUser}`);
  console.log(`Password: ${password}`);
  if (had2fa) console.log('Two-factor sign-in was turned off. Turn it on again under Settings → Account & security.');
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
