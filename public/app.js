const $ = (id) => document.getElementById(id);

const state = {
  connected: null, // { ip, port, inport, info }
};

function setStatus(msg) {
  $('status').textContent = msg || '';
}

function showError(msg) {
  $('errorBox').style.display = 'block';
  $('errorBox').textContent = msg;
}

function clearError() {
  $('errorBox').style.display = 'none';
  $('errorBox').textContent = '';
}

function setConnected(ip, port, inport, info) {
  state.connected = { ip, port, inport, info };
  $('connectedBox').style.display = 'block';
  $('connectedIp').textContent = `${ip}:${port}`;
  $('connectedInfo').textContent = JSON.stringify(info, null, 2);

  // auto-fill on other tabs
  $('usersIp').value = ip;
  $('usersPort').value = String(port);
  $('usersInport').value = String(inport);

  $('logsIp').value = ip;
  $('logsPort').value = String(port);
  $('logsInport').value = String(inport);
}

function switchTab(tab) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
  document.querySelector(`.tab[data-tab="${tab}"]`).classList.add('active');

  $('tab-discover').style.display = tab === 'discover' ? 'block' : 'none';
  $('tab-users').style.display = tab === 'users' ? 'block' : 'none';
  $('tab-logs').style.display = tab === 'logs' ? 'block' : 'none';
}

document.querySelectorAll('.tab').forEach((t) => {
  t.addEventListener('click', () => switchTab(t.dataset.tab));
});

async function api(path, opts) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed: ${res.status}`);
  }
  return data;
}

// Auto-detect subnet
$('btnLoadNetwork').addEventListener('click', async () => {
  clearError();
  setStatus('Detecting network…');
  try {
    const data = await api('/api/network');
    const sug = (data.suggestions || [])[0];
    if (sug?.subnetPrefix) $('subnetPrefix').value = sug.subnetPrefix;
    setStatus(`Detected subnet prefix: ${sug?.subnetPrefix || 'N/A'}`);
  } catch (e) {
    showError(e.message);
    setStatus('');
  }
});

// Scan
$('btnScan').addEventListener('click', async () => {
  clearError();
  $('btnScan').disabled = true;
  setStatus('Scanning… (this can take ~10–30 seconds depending on network)');
  $('scanResults').textContent = 'Scanning…';

  const subnetPrefix = $('subnetPrefix').value.trim() || null;
  const devicePort = parseInt($('devicePortScan').value || '4370', 10);
  const timeoutMs = parseInt($('timeoutScan').value || '1200', 10);
  const concurrency = parseInt($('concurrencyScan').value || '40', 10);

  try {
    const out = await api('/api/scan', {
      method: 'POST',
      body: JSON.stringify({ subnetPrefix, port: devicePort, timeoutMs, concurrency }),
    });

    const devices = out.devices || [];
    if (!devices.length) {
      $('scanResults').textContent = 'No devices found. Try manual connect.';
      setStatus('Scan complete: no devices found.');
      return;
    }

    setStatus(`Scan complete: found ${devices.length} device(s).`);

    const rows = devices.map((d, idx) => {
      const label = d.info?.deviceName || d.info?.platform || 'ZK Device';
      return `
        <tr>
          <td>${idx + 1}</td>
          <td><b>${d.ip}</b></td>
          <td>${d.port || devicePort}</td>
          <td>${escapeHtml(JSON.stringify(d.info || {}, null, 0))}</td>
          <td><button class="btn" data-connect="${d.ip}" data-port="${d.port || devicePort}">Use</button></td>
        </tr>
      `;
    }).join('');

    $('scanResults').innerHTML = `
      <table>
        <thead><tr><th>#</th><th>IP</th><th>Port</th><th>Info</th><th>Action</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;

    document.querySelectorAll('button[data-connect]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        $('manualIp').value = btn.dataset.connect;
        $('devicePortManual').value = btn.dataset.port;
        await doConnect();
      });
    });
  } catch (e) {
    showError(e.message);
    $('scanResults').textContent = 'Scan failed.';
    setStatus('');
  } finally {
    $('btnScan').disabled = false;
  }
});

// Connect
async function doConnect() {
  clearError();
  $('btnConnect').disabled = true;
  setStatus('Connecting…');

  const ip = $('manualIp').value.trim();
  const port = parseInt($('devicePortManual').value || '4370', 10);
  const timeoutMs = parseInt($('timeoutManual').value || '5000', 10);
  const inport = parseInt($('inportManual').value || '5200', 10);

  try {
    const out = await api('/api/connect', {
      method: 'POST',
      body: JSON.stringify({ ip, port, timeoutMs, inport }),
    });
    setConnected(ip, port, inport, out.info);
    setStatus(`Connected to ${ip}:${port}`);
  } catch (e) {
    showError(e.message);
    setStatus('');
  } finally {
    $('btnConnect').disabled = false;
  }
}
$('btnConnect').addEventListener('click', doConnect);

// Load users
$('btnLoadUsers').addEventListener('click', async () => {
  clearError();
  $('btnLoadUsers').disabled = true;
  $('usersMeta').textContent = 'Loading…';
  $('usersTable').textContent = 'Loading…';
  setStatus('Fetching employees…');

  const ip = $('usersIp').value.trim();
  const port = parseInt($('usersPort').value || '4370', 10);
  const inport = parseInt($('usersInport').value || '5200', 10);

  try {
    const out = await api(`/api/users?ip=${encodeURIComponent(ip)}&port=${port}&inport=${inport}`);
    const users = out.users || [];
    $('usersMeta').textContent = `${users.length} employees`;
    setStatus(`Employees loaded: ${users.length}`);

    $('usersTable').innerHTML = renderTable(users, [
      { key: 'uid', label: 'UID' },
      { key: 'userId', label: 'User ID' },
      { key: 'userid', label: 'UserID (alt)' },
      { key: 'name', label: 'Name' },
      { key: 'role', label: 'Role' },
      { key: 'cardno', label: 'Card' },
    ]);
  } catch (e) {
    showError(e.message);
    $('usersMeta').textContent = '';
    $('usersTable').textContent = 'Failed to load.';
    setStatus('');
  } finally {
    $('btnLoadUsers').disabled = false;
  }
});

// Load logs
$('btnLoadLogs').addEventListener('click', async () => {
  clearError();
  $('btnLoadLogs').disabled = true;
  $('logsMeta').textContent = 'Loading…';
  $('logsTable').textContent = 'Loading…';
  setStatus('Fetching attendance…');

  const ip = $('logsIp').value.trim();
  const port = parseInt($('logsPort').value || '4370', 10);
  const inport = parseInt($('logsInport').value || '5200', 10);
  const from = $('fromDate').value.trim() || '';
  const to = $('toDate').value.trim() || '';
  const timeoutMs = parseInt($('timeoutLogs').value || '12000', 10);

  const qs = new URLSearchParams({
    ip, port: String(port), inport: String(inport),
    timeoutMs: String(timeoutMs),
  });
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);

  try {
    const out = await api(`/api/attendances?${qs.toString()}`);
    const logs = out.logs || [];
    $('logsMeta').textContent = `${logs.length} logs`;
    setStatus(`Attendance loaded: ${logs.length}`);

    const preferred = [
  { key: 'userId_norm', label: 'USER' },
  { key: 'timestamp_iso', label: 'TIMESTAMP' },
  { key: 'state_norm', label: 'STATE' },
  { key: 'type_norm', label: 'TYPE' },
  { key: 'rawTime', label: 'RAW TIME' },

  // fallbacks (if device returns these directly)
  { key: 'userId', label: 'userId' },
  { key: 'userid', label: 'userid' },
  { key: 'uid', label: 'uid' },
  { key: '_ts', label: '_ts' },
  { key: 'attTime', label: 'attTime' },
  { key: 'timestamp', label: 'timestamp' },
  { key: 'time', label: 'time' },
  { key: 'date', label: 'date' },
];

const cols = buildAutoCols(logs, preferred, 10);

const sample = logs && logs.length ? JSON.stringify(logs[0], null, 2) : '';
const sampleBlock = sample ? `
  <details style="margin-bottom:10px;">
    <summary class="muted">Raw sample (first log)</summary>
    <pre style="white-space:pre-wrap; margin:10px 0 0; background:rgba(0,0,0,0.25); padding:10px; border-radius:10px; border:1px solid rgba(255,255,255,0.10);">${escapeHtml(sample)}</pre>
  </details>
` : '';

$('logsTable').innerHTML = sampleBlock + renderTable(logs, cols);
  } catch (e) {
    showError(e.message);
    $('logsMeta').textContent = '';
    $('logsTable').textContent = 'Failed to load.';
    setStatus('');
  } finally {
    $('btnLoadLogs').disabled = false;
  }
});

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[m]));
}


function buildAutoCols(rows, preferredCols, maxExtras = 8) {
  if (!rows || !rows.length) return preferredCols || [];

  const hasValue = (k) => rows.some(r => r && r[k] !== undefined && r[k] !== null && String(r[k]).trim() !== '');

  const cols = [];
  const used = new Set();

  for (const c of (preferredCols || [])) {
    if (c && c.key && !used.has(c.key) && hasValue(c.key)) {
      cols.push(c);
      used.add(c.key);
    }
  }

  // Add extra scalar keys from the first row (helps with different firmwares)
  const first = rows[0] || {};
  const keys = Object.keys(first);

  for (const k of keys) {
    if (cols.length >= (preferredCols?.length || 0) + maxExtras) break;
    if (used.has(k)) continue;
    if (k.startsWith('_')) continue;
    const v = first[k];
    // Avoid nested objects/arrays in the table
    if (typeof v === 'object' && v !== null) continue;
    // Keep only keys that actually have values somewhere
    if (!hasValue(k)) continue;

    cols.push({ key: k, label: k });
    used.add(k);
  }

  // If still empty (all values missing), just show some keys
  if (!cols.length && keys.length) {
    for (const k of keys.slice(0, 8)) cols.push({ key: k, label: k });
  }
  return cols;
}

function renderTable(rows, cols) {
  if (!rows.length) return '<div class="muted">No records.</div>';

  const head = cols.map(c => `<th>${escapeHtml(c.label)}</th>`).join('');
  const body = rows.slice(0, 500).map(r => {
    const tds = cols.map(c => `<td>${escapeHtml(r?.[c.key] ?? '')}</td>`).join('');
    return `<tr>${tds}</tr>`;
  }).join('');

  const note = rows.length > 500 ? `<div class="muted" style="margin-bottom:8px;">Showing first 500 rows (for performance).</div>` : '';
  return `
    ${note}
    <table>
      <thead><tr>${head}</tr></thead>
      <tbody>${body}</tbody>
    </table>
  `;
}

// On load, attempt auto-detect
(async () => {
  try {
    const data = await api('/api/network');
    const sug = (data.suggestions || [])[0];
    if (sug?.subnetPrefix) $('subnetPrefix').value = sug.subnetPrefix;
    setStatus(`Ready. Subnet detected: ${sug?.subnetPrefix || 'N/A'}`);
  } catch (_) {
    setStatus('Ready.');
  }
})();
