import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const template = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const keys = ['MYSQL_PASSWORD', 'MYSQL_ROOT_PASSWORD', 'JWT_SECRET', 'INGEST_SERVICE_KEY', 'GO_COLLECTOR_KEY', 'FIREWALL_SERVICE_KEY'];
const env = template.split(/\r?\n/).map(line => {
  if (!keys.some(key => line === key + '=')) return line;
  return line + randomBytes(32).toString('hex');
}).join('\n');
const path = new URL('../.env', import.meta.url);
try {
  writeFileSync(path, env, { flag: 'wx', mode: 0o600 });
  console.log('Created local .env with independent random secrets.');
} catch (e) {
  if (e.code !== 'EEXIST') throw e;
  console.log('Existing .env left unchanged.');
}
