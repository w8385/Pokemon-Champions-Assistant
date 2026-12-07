import argparse
import hashlib
import json
import os
import platform
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

PIN = json.loads((Path(__file__).parent / "chrome-pin.json").read_text())
CACHE = Path.home() / ".cache" / "pca-quality" / "chrome"
MAX_ARCHIVE = 250_000_000
MAX_UNPACKED = 500_000_000


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def safe_directory(path: Path) -> None:
    for parent in reversed((path, *path.parents)):
        if parent.exists() or parent.is_symlink():
            if not parent.is_dir() or parent.is_symlink():
                raise ValueError(f"unsafe cache directory: {parent}")
        else:
            parent.mkdir(mode=0o700)


def check_binary(binary: Path) -> None:
    if binary.is_symlink() or not binary.is_file():
        raise ValueError(f"missing regular Chrome executable: {binary}")
    if sha256(binary) != PIN["elfSha256"]:
        raise ValueError("Chrome executable hash mismatch")
    if not os.access(binary, os.X_OK):
        raise ValueError("Chrome executable is not executable")
    version = subprocess.run([str(binary), "--version"], capture_output=True, text=True, timeout=10, check=True)
    if version.stdout.strip() != f"Google Chrome for Testing {PIN['version']}":
        raise ValueError(f"Chrome version mismatch: {version.stdout.strip()}")
    dependencies = subprocess.run(["ldd", str(binary)], capture_output=True, text=True, timeout=10, check=True)
    if "not found" in dependencies.stdout:
        raise ValueError(f"Chrome missing shared libraries: {dependencies.stdout}")


def install(archive: Path | None) -> Path:
    if sys.platform != "linux" or platform.machine() != "x86_64":
        raise ValueError("pinned Chrome archive requires Linux x86_64")
    destination = CACHE / PIN["version"]
    binary = destination / "chrome-linux64" / "chrome"
    safe_directory(CACHE)
    if destination.exists() or destination.is_symlink():
        if destination.is_symlink() or not destination.is_dir():
            raise ValueError("unsafe existing Chrome cache")
        check_binary(binary)
        return binary
    with tempfile.TemporaryDirectory(prefix=".install-", dir=CACHE) as scratch:
        stage = Path(scratch)
        source = archive or stage / "chrome.zip"
        if archive is None:
            with urllib.request.urlopen(PIN["url"], timeout=90) as response, source.open("xb") as output:
                if response.url != PIN["url"]:
                    raise ValueError("Chrome download redirected")
                total = 0
                while block := response.read(1024 * 1024):
                    total += len(block)
                    if total > MAX_ARCHIVE:
                        raise ValueError("Chrome download exceeded size limit")
                    output.write(block)
        if source.stat().st_size > MAX_ARCHIVE or sha256(source) != PIN["archiveSha256"]:
            raise ValueError("Chrome archive size or SHA256 mismatch")
        unpacked = 0
        with zipfile.ZipFile(source) as zipped:
            names: set[str] = set()
            for member in zipped.infolist():
                name = PurePosixPath(member.filename)
                mode = member.external_attr >> 16
                kind = stat.S_IFMT(mode)
                if (not member.filename.startswith("chrome-linux64/") or name.is_absolute()
                        or ".." in name.parts or "\\" in member.filename
                        or member.filename in names or kind not in (0, stat.S_IFREG, stat.S_IFDIR)):
                    raise ValueError(f"unsafe Chrome archive member: {member.filename}")
                names.add(member.filename)
                unpacked += member.file_size
                if unpacked > MAX_UNPACKED:
                    raise ValueError("Chrome archive expanded size exceeded")
            for member in zipped.infolist():
                target = stage.joinpath(*PurePosixPath(member.filename).parts)
                if member.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with zipped.open(member) as input_stream, target.open("xb") as output:
                        shutil.copyfileobj(input_stream, output)
                    target.chmod((member.external_attr >> 16) & 0o755 or 0o644)
        candidate = stage / "chrome-linux64" / "chrome"
        check_binary(candidate)
        if archive is None:
            source.unlink()
        stage.rename(destination)
    return binary


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--github-env", type=Path)
    args = parser.parse_args()
    binary = install(args.archive)
    if args.github_env is not None:
        with args.github_env.open("a", encoding="utf8") as stream:
            stream.write(f"CHROME_BIN={binary}\n")
    print(f"Pinned Chrome for Testing ready: {binary}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, zipfile.BadZipFile, subprocess.SubprocessError) as error:
        sys.exit(f"Chrome provisioning failed: {error}")
