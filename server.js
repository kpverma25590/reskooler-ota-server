// Run from the app's project folder:  node publish-update.mjs
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const HOST = 'u899590244@YOUR-SERVER-IP'; // change: IP from hPanel > SSH Access
const PORT = 65002; // SSH port shown in hPanel > SSH Access
const SERVER_DIR = '/home/u899590244/ota-data'; // UPDATES_DIR is SERVER_DIR/updates

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });

run('npx expo export');

const config = execSync('npx expo config --type public --json', { encoding: 'utf8' });
const { runtimeVersion } = JSON.parse(config);
if (typeof runtimeVersion !== 'string') throw new Error('runtimeVersion must be a string');
writeFileSync('dist/expoConfig.json', config);

const stamp = Date.now(); // milliseconds: the server uses it as the release date
const incoming = `${SERVER_DIR}/incoming/${stamp}`;
const target = `${SERVER_DIR}/updates/${runtimeVersion}`;

// Upload outside "updates" first, so phones never see a half-uploaded update
run(`ssh -p ${PORT} ${HOST} "mkdir -p ${SERVER_DIR}/incoming ${target}"`);
run(`scp -P ${PORT} -r dist ${HOST}:${incoming}`);
run(`ssh -p ${PORT} ${HOST} "mv ${incoming} ${target}/${stamp}"`);

console.log(`Published ${stamp} for runtime ${runtimeVersion}`);
