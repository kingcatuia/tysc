#!/usr/bin/env python3
"""Tiny UI driver for the emulator smoke test (adb + uiautomator): it taps or reads views of the app by resource id.

  ui.py tap  ID [--wait SECONDS]   tap the view whose resource id ends with ":id/ID"; scrolls the screen to find it
  ui.py text ID [--scroll]         print the text of that view (exit code 1 when it is not on the screen)
  ui.py has  ID [--scroll]         exit code 0 when the view is on the screen
  ui.py dump FILE                  save the current view hierarchy (XML)

Environment: ADB (default "adb").
Original Java mod: ijustseen. Bedrock port: King Cat Uia. License: MIT (see LICENSE / NOTICE).
"""
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ADB = os.environ.get('ADB', 'adb')


def adb(*args):
    return subprocess.run([ADB, *args], capture_output=True, text=True, timeout=90)


def hierarchy():
    """The current view hierarchy as XML text ('' when it could not be read)."""
    for _ in range(6):
        adb('shell', 'uiautomator', 'dump', '/sdcard/tysc-ui.xml')
        r = adb('exec-out', 'cat', '/sdcard/tysc-ui.xml')
        if r.returncode == 0 and '<hierarchy' in r.stdout:
            return r.stdout
        time.sleep(1)
    return ''


def find(xml, ident):
    if not xml:
        return None
    root = ET.fromstring(xml)
    for node in root.iter('node'):
        rid = node.get('resource-id', '')
        if rid == ident or rid.endswith(':id/' + ident):
            return node
    return None


def center(node):
    m = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
    if not m:
        return None
    left, top, right, bottom = (int(v) for v in m.groups())
    return (left + right) // 2, (top + bottom) // 2


def screen_size():
    out = adb('shell', 'wm', 'size').stdout
    found = re.findall(r'(\d+)x(\d+)', out)
    if found:
        return int(found[-1][0]), int(found[-1][1])
    return 1080, 1920


def swipe(direction):
    """direction 'down' = reveal what is further down the page, 'up' = go back towards the top"""
    w, h = screen_size()
    x, high, low = w // 2, int(h * 0.30), int(h * 0.70)
    start, stop = (low, high) if direction == 'down' else (high, low)
    adb('shell', 'input', 'swipe', str(x), str(start), str(x), str(stop), '350')
    time.sleep(0.5)


def wait_for(ident, seconds, scroll=True):
    """The view, or None. The hierarchy only lists views that are visible, so a view below the fold is found by scrolling."""
    end = time.time() + seconds
    while True:
        node = find(hierarchy(), ident)
        if node is not None:
            return node
        if scroll:
            for _ in range(3):  # back to the top of the page
                swipe('up')
            node = find(hierarchy(), ident)
            if node is not None:
                return node
            for _ in range(10):  # then down, one screen at a time
                node = find(hierarchy(), ident)
                if node is not None:
                    return node
                swipe('down')
            node = find(hierarchy(), ident)
            if node is not None:
                return node
        if time.time() >= end:
            return None
        time.sleep(1)


def main(argv):
    if len(argv) < 2 or argv[0] not in ('tap', 'text', 'has', 'dump'):
        print(__doc__)
        return 2
    cmd, arg = argv[0], argv[1]
    wait = 20
    if '--wait' in argv:
        wait = int(argv[argv.index('--wait') + 1])
    if cmd == 'tap':
        node = wait_for(arg, wait)
        if node is None:
            print(f'view "{arg}" is not on the screen', file=sys.stderr)
            return 1
        pos = center(node)
        if pos is None:
            print(f'view "{arg}" has no bounds', file=sys.stderr)
            return 1
        adb('shell', 'input', 'tap', str(pos[0]), str(pos[1]))
        print(f'tapped {arg} at {pos[0]},{pos[1]} (text "{node.get("text", "")}")')
        return 0
    if cmd == 'text':
        node = wait_for(arg, 0, scroll=True) if '--scroll' in argv else find(hierarchy(), arg)
        if node is None:
            return 1
        print(node.get('text', ''))
        return 0
    if cmd == 'has':
        node = wait_for(arg, 0, scroll=True) if '--scroll' in argv else find(hierarchy(), arg)
        return 0 if node is not None else 1
    with open(arg, 'w', encoding='utf8') as fh:
        fh.write(hierarchy())
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
