import { rehearse } from '../../packages/server/src/db/catalogRehearsal.js';

if (process.argv.length>4 || (process.argv.length>2 && (process.argv[2]!=='--snapshot' || !process.argv[3])))
  throw new Error('Usage: npx tsx scripts/tv-experience/reconcile.mts [--snapshot offline.sqlite]');
console.log(JSON.stringify(await rehearse(process.argv[3]),null,2));
