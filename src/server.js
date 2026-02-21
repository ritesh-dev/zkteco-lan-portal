/* eslint-disable no-console */
const express = require('express');
const path = require('path');
const os = require('os');
const { scanSubnet, connectAndGetInfo, fetchUsers, fetchAttendances } = require('./zk');

function pickIPv4Interfaces() {
  const nets = os.networkInterfaces();
  const res = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) {
        res.push({ name, address: a.address, netmask: a.netmask, mac: a.mac });
      }
    }
  }
  return res;
}

function guessSubnetPrefix(ipv4) {
  // Simple /24 guess: 192.168.1.50 -> 192.168.1
  const parts = ipv4.split('.');
  if (parts.length !== 4) return null;
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

async function startServer({ host = '127.0.0.1', port = 3717 } = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.use(express.json({ limit: '2mb' }));

  // Serve UI
  const publicDir = path.join(__dirname, '..', 'public');
  app.use('/', express.static(publicDir));

  // --- API ---
  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.get('/api/network', (req, res) => {
    const ifaces = pickIPv4Interfaces();
    const suggestions = ifaces
      .map((i) => ({
        ...i,
        subnetPrefix: guessSubnetPrefix(i.address),
        cidrGuess: guessSubnetPrefix(i.address) ? `${guessSubnetPrefix(i.address)}.0/24` : null,
      }))
      .filter((x) => x.subnetPrefix);

    res.json({ interfaces: ifaces, suggestions });
  });

  app.post('/api/scan', async (req, res) => {
    const {
      subnetPrefix, // "192.168.1"
      cidr,         // "192.168.1.0/24" (optional)
      port: devicePort = 4370,
      timeoutMs = 1200,
      concurrency = 40,
      inport = 5200
    } = req.body || {};

    try {
      const devices = await scanSubnet({ subnetPrefix, cidr, devicePort, timeoutMs, concurrency, inport });
      res.json({ ok: true, devices });
    } catch (e) {
      console.error(e);
      res.status(400).json({ ok: false, error: e.message || String(e) });
    }
  });

  app.post('/api/connect', async (req, res) => {
    const { ip, port: devicePort = 4370, timeoutMs = 5000, inport = 5200 } = req.body || {};
    if (!ip) return res.status(400).json({ ok: false, error: 'ip is required' });

    try {
      const info = await connectAndGetInfo({ ip, devicePort, timeoutMs, inport });
      res.json({ ok: true, info });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message || String(e) });
    }
  });

  app.get('/api/users', async (req, res) => {
    const ip = req.query.ip;
    const devicePort = parseInt(req.query.port || '4370', 10);
    const timeoutMs = parseInt(req.query.timeoutMs || '5000', 10);
    const inport = parseInt(req.query.inport || '5200', 10);

    if (!ip) return res.status(400).json({ ok: false, error: 'ip is required' });

    try {
      const users = await fetchUsers({ ip, devicePort, timeoutMs, inport });
      res.json({ ok: true, users });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message || String(e) });
    }
  });

  app.get('/api/attendances', async (req, res) => {
    const ip = req.query.ip;
    const devicePort = parseInt(req.query.port || '4370', 10);
    const timeoutMs = parseInt(req.query.timeoutMs || '7000', 10);
    const inport = parseInt(req.query.inport || '5200', 10);
    const from = req.query.from || null; // YYYY-MM-DD
    const to = req.query.to || null;     // YYYY-MM-DD

    if (!ip) return res.status(400).json({ ok: false, error: 'ip is required' });

    try {
      const logs = await fetchAttendances({ ip, devicePort, timeoutMs, inport, from, to });
      res.json({ ok: true, logs });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message || String(e) });
    }
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(port, host, () => resolve(s));
  });

  const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;

  return { app, server, url };
}

module.exports = { startServer };
