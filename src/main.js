import { main } from './service.js';

main().catch(error => {
  console.error(error?.stack || String(error));
  process.exitCode = 1;
});
