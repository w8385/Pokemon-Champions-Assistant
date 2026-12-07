#!/usr/bin/env python3
"""Run the isolated native Chrome gate without modifying built assets or tracked reports."""

import os
import shutil
import subprocess
import sys
from pathlib import Path


def find_chromium() -> str:
    env_binary = os.environ.get('CHROME_BIN')
    candidates: list[str | None] = [env_binary] if env_binary else []
    candidates.extend(shutil.which(name) for name in ('chromium-browser', 'chromium', 'google-chrome', 'google-chrome-stable', 'chrome'))
    candidates.extend(('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'))
    for candidate in candidates:
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    raise SystemExit('CHROME_BIN: no executable browser candidate')


def main() -> int:
    root = Path(__file__).resolve().parents[3]
    output = os.environ.get('NATIVE_UI_ARTIFACT_DIR')
    if not output:
        print('NATIVE_UI_ARTIFACT_DIR must name a new private directory outside the repository', file=sys.stderr)
        return 2
    os.environ['CHROME_BIN'] = find_chromium()
    return subprocess.call(['node', str(root / 'scripts/quality/native-ui-gate.mjs'), '--output-dir', output], cwd=root)


if __name__ == '__main__':
    raise SystemExit(main())
