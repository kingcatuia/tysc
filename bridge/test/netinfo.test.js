import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lanAddresses } from '../src/netinfo.js';

const iface = (address, extra = {}) => ({ address, family: 'IPv4', internal: false, ...extra });

test('lanAddresses: private ranges first, no loopback / link-local / IPv6, no duplicates', () => {
  const source = () => ({
    lo: [iface('127.0.0.1', { internal: true })],
    rmnet0: [iface('100.64.3.9')],
    wlan0: [iface('192.168.1.20'), { address: 'fe80::1', family: 'IPv6', internal: false }, iface('169.254.4.4')],
    eth0: [iface('10.0.0.5'), iface('192.168.1.20'), { address: '172.20.1.2', family: 4, internal: false }],
  });
  assert.deepEqual(lanAddresses(source, {}), ['192.168.1.20', '10.0.0.5', '172.20.1.2', '100.64.3.9']);
});

test('lanAddresses: an interface list that cannot be read gives an empty list (Android 11+)', () => {
  assert.deepEqual(lanAddresses(() => { throw new Error('uv_interface_addresses returned Unknown system error 13'); }, {}), []);
});

test('lanAddresses: the Android app can provide the addresses (TYSC_LAN_IPS / TYSC_LAN_IPS_FILE)', (t) => {
  const never = () => { throw new Error('the operating system must not be asked when the app provides the list'); };
  assert.deepEqual(lanAddresses(never, { TYSC_LAN_IPS: '10.1.2.3, 192.168.43.1;999.1.1.1 127.0.0.1 evil 169.254.1.1 192.168.43.1' }), ['192.168.43.1', '10.1.2.3']);

  const dir = mkdtempSync(join(tmpdir(), 'tysc-net-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'lan-ips.txt');
  const env = { TYSC_LAN_IPS_FILE: file };

  // file not written yet -> operating system
  const os = () => ({ wlan0: [iface('192.168.9.9')] });
  assert.deepEqual(lanAddresses(os, env), ['192.168.9.9']);

  // the file wins and is re-read on every call (Wi-Fi changes while the Bridge runs)
  writeFileSync(file, '192.168.1.50\n');
  assert.deepEqual(lanAddresses(never, env), ['192.168.1.50']);
  writeFileSync(file, '10.0.0.7\n192.168.1.51\n');
  assert.deepEqual(lanAddresses(never, env), ['192.168.1.51', '10.0.0.7']);

  // an empty file means "no network": the answer of the app is final
  writeFileSync(file, '');
  assert.deepEqual(lanAddresses(never, env), []);
});
