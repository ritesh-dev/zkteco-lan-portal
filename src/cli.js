#!/usr/bin/env node
/* eslint-disable no-console */
const { Command } = require('commander');
const open = require('open');
const { startServer } = require('./server');

const program = new Command();

program
  .name('zkteco-lan')
  .description('Local LAN portal to discover ZKTeco devices and view users & attendance')
  .option('-p, --port <number>', 'port to bind', (v) => parseInt(v, 10), 3717)
  .option('--host <string>', 'host to bind', '127.0.0.1')
  .option('--no-open', 'do not auto-open browser')
  .parse(process.argv);

(async () => {
  const opts = program.opts();
  const { url } = await startServer({ host: opts.host, port: opts.port });

  console.log(`\n✅ ZKTeco LAN Portal running: ${url}`);
  console.log(`   (Press CTRL+C to stop)\n`);

  if (opts.open) {
    try {
      await open(url, { wait: false });
    } catch (e) {
      console.warn('⚠️  Could not auto-open browser. Please open manually:', url);
    }
  }
})();
