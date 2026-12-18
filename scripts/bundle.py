"""Build the self-contained local workspace from a clean, locked environment."""

from __future__ import annotations

import argparse
import os
import shutil
import struct
import subprocess
import sys
import zlib
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "spanlume" / "static"


def glyph(size: int) -> bytes:
    """Render the same three slanted traces as the app mark at each Windows DPI."""

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    def sample(x, y):
        if max(0, abs(x - 20) - 10) ** 2 + max(0, abs(y - 20) - 10) ** 2 > 100:
            return 0, 0, 0, 0
        for top, left in ((10, 11), (17, 15), (24, 11)):
            offset = x + y - top - left
            if top <= y < top + 6 and 0 <= offset < 20:
                return 255, 255, 255, 255
        t = (x + y) / 80
        return round(95 - 51 * t), round(140 - 68 * t), round(255 - 38 * t), 255

    data = bytearray()
    for y in range(size):
        data.append(0)
        for x in range(size):
            pixels = [
                sample((x + u) * 40 / size, (y + v) * 40 / size)
                for u in (0.25, 0.75)
                for v in (0.25, 0.75)
            ]
            visible = [p for p in pixels if p[3]]
            for channel in range(3):
                data.append(sum(p[channel] for p in visible) // max(1, len(visible)))
            data.append(round(255 * len(visible) / 4))
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(data, 9))
        + chunk(b"IEND", b"")
    )


def icon(path: Path):
    sizes = (16, 24, 32, 48, 64, 128, 256)
    header = bytearray(struct.pack("<HHH", 0, 1, len(sizes)))
    blobs = bytearray()
    for size in sizes:
        image = glyph(size)
        number = size % 256
        header.extend(
            struct.pack(
                "<BBBBHHII", number, number, 0, 0, 1, 32, len(image), 6 + 16 * len(sizes) + len(blobs)
            )
        )
        blobs.extend(image)
    path.write_bytes(header + blobs)


def notices():
    # Include the full locked environment's notices, even for build-time tools
    # whose hooks may contribute code to the executable.
    yield (FRONTEND / "licenses.txt").read_text(encoding="utf-8")
    license_path = next(
        (
            p
            for p in (
                Path(sys.base_prefix) / "LICENSE.txt",
                Path(sys.base_prefix) / "LICENSE",
                Path(os.__file__).parent / "LICENSE.txt",
            )
            if p.is_file()
        ),
        None,
    )
    if not license_path:
        raise SystemExit("Missing the Python runtime license")
    yield "Python " + sys.version.split()[0] + "\n" + license_path.read_text(encoding="utf-8")
    for line in (ROOT / "requirements.lock").read_text(encoding="utf-8").splitlines():
        if "==" not in line:
            continue
        name = line.split("==")[0]
        try:
            package = metadata.distribution(name)
        except metadata.PackageNotFoundError:
            if ";" in line:
                continue
            raise
        files = [
            f
            for f in package.files or ()
            if f.name.upper().startswith(("LICENSE", "COPYING", "NOTICE"))
            and f.suffix not in {".py", ".pyc"}
        ]
        if not files:
            raise SystemExit("Missing license for " + name)
        for item in files:
            yield f"{name} {package.version}\n" + item.locate().read_text(
                encoding="utf-8", errors="replace"
            )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--build-dir", type=Path, default=ROOT / "build" / "bundle")
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    if sys.platform != "win32" or sys.maxsize < 2**32:
        parser.error("Use 64-bit Windows and 64-bit Python for the Windows build")
    build = args.build_dir.resolve()
    destination = args.out.resolve()
    assets = build / "frontend"
    assets.mkdir(parents=True, exist_ok=True)
    destination.mkdir(parents=True, exist_ok=True)
    for name in ("app.js", "app.css", "index.html"):
        if not (FRONTEND / name).is_file():
            parser.error("Run npm ci && npm run build first")
        shutil.copyfile(FRONTEND / name, assets / name)
    (assets / "licenses.txt").write_text("\n\n".join(notices()), encoding="utf-8", newline="\n")
    icon(build / "spanlume.ico")
    env = {**os.environ, "PYINSTALLER_CONFIG_DIR": str(build / "pyinstaller-cache")}
    subprocess.run(
        [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--clean",
            "--noupx",
            "--onefile",
            "--console",
            "--name",
            "Spanlume-Windows-x64",
            "--icon",
            str(build / "spanlume.ico"),
            "--distpath",
            str(destination),
            "--workpath",
            str(build / "freeze"),
            "--specpath",
            str(build),
            "--paths",
            str(ROOT),
            "--collect-submodules",
            "uvicorn",
            "--hidden-import",
            "google._upb._message",
            "--exclude-module",
            "pytest",
            "--exclude-module",
            "hypothesis",
            "--exclude-module",
            "tkinter",
            "--add-data",
            f"{assets}:spanlume/static",
            str(ROOT / "spanlume" / "__main__.py"),
        ],
        check=True,
        cwd=ROOT,
        env=env,
    )


if __name__ == "__main__":
    main()
