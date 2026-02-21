/* eslint-disable no-console */
const os = require('os');
const ZKAttendanceClient = require('zk-attendance-sdk');

// Utilities
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function ipv4Interfaces() {
  const nets = os.networkInterfaces();
  const res = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) {
        res.push({ name, address: a.address, netmask: a.netmask });
      }
    }
  }
  return res;
}

function guessSubnetPrefix() {
  const ifaces = ipv4Interfaces();
  // Prefer private ranges (192.168/10/172.16-31)
  const priv = ifaces.find((i) => i.address.startsWith('192.168.'))
    || ifaces.find((i) => i.address.startsWith('10.'))
    || ifaces.find((i) => /^172\.(1[6-9]|2\d|3[0-1])\./.test(i.address))
    || ifaces[0];

  if (!priv) return null;
  const p = priv.address.split('.');
  if (p.length !== 4) return null;
  return `${p[0]}.${p[1]}.${p[2]}`;
}

function parseCIDR(cidr) {
  // Minimal CIDR parsing for /24 and /16. Supports: "192.168.1.0/24"
  const m = /^([0-9.]+)\/(\d{1,2})$/.exec(cidr || '');
  if (!m) return null;
  const baseIp = m[1];
  const mask = parseInt(m[2], 10);
  const parts = baseIp.split('.').map((x) => parseInt(x, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  if (mask < 16 || mask > 30) return null; // safety
  return { baseIp, mask };
}

function genIPs({ subnetPrefix, cidr }) {
  if (cidr) {
    const parsed = parseCIDR(cidr);
    if (!parsed) throw new Error('Invalid cidr. Example: 192.168.1.0/24');
    const [a,b,c,d] = parsed.baseIp.split('.').map((x)=>parseInt(x,10));
    // We keep it simple: /24 scans only, others are limited
    if (parsed.mask !== 24) {
      throw new Error('Only /24 CIDR is supported right now. Please use subnetPrefix (e.g. "192.168.1") or 192.168.1.0/24');
    }
    const prefix = `${a}.${b}.${c}`;
    return Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);
  }

  const prefix = subnetPrefix || guessSubnetPrefix();
  if (!prefix) throw new Error('Could not determine subnet automatically. Please pass subnetPrefix like "192.168.1".');
  return Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);
}

async function withClient({ ip, devicePort = 4370, timeoutMs = 5000, inport = 5200 }, fn) {
  // According to zk-attendance-sdk docs, constructor signature is:
  // new ZKAttendanceClient(ip, port, timeout, inport)
  const client = new ZKAttendanceClient(ip, devicePort, timeoutMs, inport);
  try {
    await client.createSocket();
    return await fn(client);
  } finally {
    try { await client.disconnect(); } catch (_) {}
  }
}

function normalizeData(maybe) {
  if (!maybe) return [];
  if (Array.isArray(maybe)) return maybe;
  if (Array.isArray(maybe.data)) return maybe.data;
  if (Array.isArray(maybe.users)) return maybe.users;
  if (Array.isArray(maybe.logs)) return maybe.logs;
  return [];
}

async function connectAndGetInfo({ ip, devicePort = 4370, timeoutMs = 5000, inport = 5200 }) {
  return await withClient({ ip, devicePort, timeoutMs, inport }, async (client) => {
    const info = await client.getInfo();
    // some SDKs return { data: ... }, some return raw
    return info?.data ?? info;
  });
}

async function fetchUsers({ ip, devicePort = 4370, timeoutMs = 7000, inport = 5200 }) {
  return await withClient({ ip, devicePort, timeoutMs, inport }, async (client) => {
    const users = await client.getUsers();
    return normalizeData(users);
  });
}

function parseDateOnly(s) {
  // YYYY-MM-DD
  if (!s) return null;
  const m = /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (!m) return null;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function fetchAttendances({ ip, devicePort = 4370, timeoutMs = 12000, inport = 5200, from = null, to = null }) {
  const fromD = parseDateOnly(from);
  const toD = parseDateOnly(to);

  function pickFirst(...vals) {
    for (const v of vals) {
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return null;
  }

  function toISO(val) {
    if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
    if (typeof val === 'number') {
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    if (typeof val === 'string') {
      // Some devices return "YYYY-MM-DD HH:mm:ss"
      const s = val.trim();
      const normalized = s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s;
      const d = new Date(normalized);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    return null;
  }

  function extractTimestampField(x) {
    // Different firmware / SDKs expose different keys
    return pickFirst(
      x.attTime, x.timestamp, x.time, x.date,
      x.recordTime, x.verifyTime, x.checkTime, x.logTime,
      x.datetime, x.punchTime, x.createdAt, x.created_at
    );
  }

  function extractUserId(x) {
    // Common variants: userId / userid / uid / id / pin / enrollNumber
    return pickFirst(
      x.userId, x.userid, x.uid, x.id, x.pin, x.userSN, x.userSn, x.enrollNumber, x.enroll_number
    );
  }

  function extractState(x) {
    return pickFirst(
      x.state, x.status, x.verifyState, x.verify_state, x.punchState, x.punch_state, x.workCode, x.work_code
    );
  }

  function extractType(x) {
    return pickFirst(
      x.type, x.attType, x.att_type, x.inOut, x.in_out, x.punchType, x.punch_type
    );
  }

  return await withClient({ ip, devicePort, timeoutMs, inport }, async (client) => {
    const logs = await client.getAttendances();
    let arr = normalizeData(logs);

    // Normalize into consistent fields while keeping original fields
    arr = arr.map((x) => {
      const rawTime = extractTimestampField(x);
      const iso = toISO(rawTime);
      const userIdNorm = extractUserId(x);
      const stateNorm = extractState(x);
      const typeNorm = extractType(x);

      return {
        ...x,
        // consistent fields for UI
        userId_norm: userIdNorm,
        timestamp_iso: iso,
        state_norm: stateNorm,
        type_norm: typeNorm,
        rawTime,
        // keep old helper for backward compatibility
        _ts: iso,
      };
    });

    if (fromD || toD) {
      const fromMs = fromD ? fromD.getTime() : null;
      const toMs = toD ? (toD.getTime() + 24 * 60 * 60 * 1000 - 1) : null;

      arr = arr.filter((x) => {
        const iso = x.timestamp_iso || x._ts;
        if (!iso) return true; // keep unknowns
        const ms = new Date(iso).getTime();
        if (Number.isNaN(ms)) return true;
        if (fromMs && ms < fromMs) return false;
        if (toMs && ms > toMs) return false;
        return true;
      });
    }

    return arr;
  });
}

async function scanSubnet({ subnetPrefix, cidr, devicePort = 4370, timeoutMs = 1200, concurrency = 40, inport = 5200 }) {
  const ips = genIPs({ subnetPrefix, cidr });

  // Simple concurrency limiter (no extra deps)
  const queue = ips.slice();
  const found = [];

  async function worker() {
    while (queue.length) {
      const ip = queue.shift();
      if (!ip) return;
      try {
        const info = await connectAndGetInfo({ ip, devicePort, timeoutMs, inport });
        found.push({ ip, port: devicePort, info });
      } catch (_) {
        // ignore
      }
    }
  }

  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, 100)) }, () => worker());
  await Promise.all(workers);

  return found;
}

module.exports = {
  scanSubnet,
  connectAndGetInfo,
  fetchUsers,
  fetchAttendances,
};
