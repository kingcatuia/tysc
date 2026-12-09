#!/usr/bin/env python3
"""Builds dist/TakeYourStreamChatBridge.zip: the Bridge application (reproducible: sorted entries, fixed timestamps and modes).

The zip holds src/, web/, the start scripts, the documentation and the "ws" dependency (npm ci), so that it runs with nothing but Node.js 18+.
It is shared by tools/package.py (full release build of the project) and by the GitHub Actions release job.

Usage:  python3 tools/bridge_zip.py
Needs:  node + npm (npm ci downloads the "ws" dependency of the Bridge)
Original Java mod: ijustseen. Bedrock port: King Cat Uia. License: MIT (see LICENSE / NOTICE).
"""
import hashlib
import os
import re
import shutil
import stat
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')
STAMP = (2026, 12, 8, 0, 0, 0)  # fixed, so that building twice gives byte-identical files
DOCS = ['README.md', 'README_VI.md', 'CHANGELOG.md', 'LICENSE', 'NOTICE', 'LICENSE-ORIGINAL-UPSTREAM.txt']
JUNK = re.compile(r'(^|/)(\.DS_Store|Thumbs\.db|__MACOSX|node_modules)(/|$)')


def files_under(base):
    out = []
    for d, dirs, files in os.walk(base):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(d, f)
            out.append((os.path.relpath(p, base).replace(os.sep, '/'), p))
    return out


def write_zip(path, entries):
    """entries: [(archive name, source file path, unix mode)]"""
    tmp = path + '.tmp'
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as z:
        for arc, src, mode in sorted(entries, key=lambda e: e[0]):
            with open(src, 'rb') as fh:
                data = fh.read()
            zi = zipfile.ZipInfo(arc, STAMP)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            zi.external_attr = ((stat.S_IFREG | mode) & 0xFFFF) << 16
            z.writestr(zi, data, compresslevel=9)
    os.replace(tmp, path)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def need(*names):
    missing = [n for n in names if not os.path.exists(os.path.join(ROOT, n))]
    if missing:
        sys.exit('missing files: ' + ', '.join(missing))


def build_bridge_zip():
    need(*DOCS, 'bridge/package.json', 'bridge/package-lock.json', 'bridge/start.bat', 'bridge/start.sh', 'bridge/start-termux.sh')
    os.makedirs(DIST, exist_ok=True)
    stage = os.path.join(DIST, '.stage')
    shutil.rmtree(stage, ignore_errors=True)
    root = os.path.join(stage, 'TakeYourStreamChatBridge')
    os.makedirs(root)
    for d in ('src', 'web'):
        shutil.copytree(os.path.join(ROOT, 'bridge', d), os.path.join(root, d))
    for f in ('start.bat', 'start.sh', 'start-termux.sh', 'package.json', 'package-lock.json'):
        shutil.copy2(os.path.join(ROOT, 'bridge', f), os.path.join(root, f))
    for f in DOCS:
        shutil.copy2(os.path.join(ROOT, f), os.path.join(root, f))
    subprocess.run(['npm', 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], cwd=root, check=True, stdout=subprocess.DEVNULL)
    shutil.rmtree(os.path.join(root, 'node_modules', '.bin'), ignore_errors=True)
    hidden = os.path.join(root, 'node_modules', '.package-lock.json')
    if os.path.exists(hidden):
        os.remove(hidden)
    entries = []
    for rel, src in files_under(root):
        mode = 0o755 if rel.endswith('.sh') and not rel.startswith('node_modules/') else 0o644
        entries.append((f'TakeYourStreamChatBridge/{rel}', src, mode))
    out = os.path.join(DIST, 'TakeYourStreamChatBridge.zip')
    write_zip(out, entries)
    shutil.rmtree(stage, ignore_errors=True)
    return out, len(entries)


if __name__ == '__main__':
    path, count = build_bridge_zip()
    print(f'{os.path.relpath(path, ROOT)}  {os.path.getsize(path):,d} bytes  {count} files  sha256 {sha256(path)}')
