#!/usr/bin/env python3
"""Build the allowlisted, reproducible customer source archive; --check verifies it."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "api" / "pizzago-source.zip"
ROOT_FILES = {
    ".gitignore", ".gitattributes", ".vercelignore", ".node-version", ".env.example",
    "package.json", "package-lock.json", "README.md", "LICENSE.md",
    "make-source-zip.py", "vercel.json", "firebase.json", "firestore.indexes.json",
    "firestore.rules", "serve.json", "config.js", "core.js", "icons.js", "menu-data.js",
    "script.js", "admin.js", "admin-i18n.js", "chat.js", "styles.css", "admin.css", "index.html",
    "index_en.html", "index_pt.html", "tienda.html", "admin.html", "employee.html", "setup.html", "kb.html", "privacy.html", "analytics.js",
    "landing-checkout.js", "scroll-fx.js", "scroll-fx.css", "404.html",
    "manifest.webmanifest", "manifest.json", "sw.js", "robots.txt", "sitemap.xml", "feed.xml",
    "llms.txt", "llms-full.txt",
}
DOCS = {"docs/INSTALL.md", "docs/PAYMENTS-SETUP.md", "docs/RELEASE.md", "docs/BROWSER-CHECKS.md"}
TREE_EXTENSIONS = {
    "api": {".js"}, "server": {".js"}, "lib": {".js"}, "tools": {".js", ".cjs", ".mjs"},
    "tests": {".js", ".json"}, "blog": {".html"},
    "assets": {".svg", ".png", ".jpg", ".jpeg", ".webp", ".avif", ".ico", ".woff", ".woff2"},
}
REQUIRED = {
    "package.json", "package-lock.json", "docs/INSTALL.md", "firestore.rules",
    "index.html", "index_en.html", "index_pt.html", "landing-checkout.js",
    "scroll-fx.js", "scroll-fx.css", "tools/migrate-coupon-state.mjs",
}
BANNED_NAME = re.compile(r"(?:^\.env(?:\.|$)|\.(?:pem|key|p12|pfx)$|(?:^|[-_.])(?:credentials|service-account|serviceaccount|backup|debug)(?:[-_.]|$))", re.I)
SECRET_PATTERNS = [
    re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(rb"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{24,}"),
    re.compile(rb"\b(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|ya29\.[A-Za-z0-9_-]{50,})"),
    re.compile(rb"\bAKIA[A-Z0-9]{16}\b"),
    re.compile(rb'"(?:refresh_token|private_key)"\s*:\s*"[^"\r\n]{40,}"'),
]


def selected_files():
    paths = {ROOT / name for name in ROOT_FILES | DOCS if (ROOT / name).is_file()}
    for directory, extensions in TREE_EXTENSIONS.items():
        base = ROOT / directory
        if base.is_symlink():
            raise ValueError(f"Linked source directory is not allowed: {directory}")
        if not base.is_dir():
            continue
        for path in base.rglob("*"):
            relative = path.relative_to(ROOT)
            if any(part.startswith(".") or part in {"node_modules", "__pycache__"} for part in relative.parts):
                continue
            if path.is_file() and path.suffix.lower() in extensions:
                paths.add(path)
    files = {}
    for path in sorted(paths):
        relative = path.relative_to(ROOT).as_posix()
        if path.is_symlink() or any(parent.is_symlink() for parent in path.parents if parent != ROOT and ROOT in parent.parents):
            raise ValueError(f"Linked source file is not allowed: {relative}")
        if not path.resolve().is_relative_to(ROOT):
            raise ValueError(f"Source outside workspace: {relative}")
        if relative != ".env.example" and BANNED_NAME.search(path.name):
            raise ValueError(f"Sensitive filename blocked: {relative}")
        data = path.read_bytes()
        # Git checks text out with platform-specific line endings. Canonical LF
        # keeps source hashes and ZIP bytes identical on Windows and Linux.
        if relative.split("/", 1)[0] != "assets" or path.suffix.lower() == ".svg":
            data = data.replace(b"\r\n", b"\n")
        if any(pattern.search(data) for pattern in SECRET_PATTERNS):
            raise ValueError(f"Possible credential blocked: {relative}")
        files[relative] = data
    missing = REQUIRED - files.keys()
    if missing:
        raise ValueError("Required source files missing: " + ", ".join(sorted(missing)))
    if not {"api/download-code.js", "server/download-code.js"} & files.keys():
        raise ValueError("Required authenticated download handler missing")
    return files


def archive_entries(files):
    manifest = {"format": 1, "hashAlgorithm": "sha256", "fileCount": len(files), "files": [
        {"path": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        for name, data in sorted(files.items())]}
    entries = {"pizzago/" + name: data for name, data in files.items()}
    entries["pizzago/SOURCE-MANIFEST.json"] = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify packaged bytes and hashes without writing")
    args = parser.parse_args()
    entries = archive_entries(selected_files())
    if args.check:
        with zipfile.ZipFile(OUT) as archive:
            names = archive.namelist()
            if len(names) != len(set(names)) or set(names) != set(entries):
                raise ValueError("Archive file list differs from the allowlist; rebuild it")
            for name, data in entries.items():
                if archive.read(name) != data:
                    raise ValueError(f"Archive is stale: {name}; rebuild it")
    else:
        temporary = OUT.with_suffix(".zip.tmp")
        try:
            OUT.parent.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
                for name, data in sorted(entries.items()):
                    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                    info.create_system = 3
                    info.compress_type = zipfile.ZIP_DEFLATED
                    info.external_attr = 0o100644 << 16
                    archive.writestr(info, data, compresslevel=9)
            temporary.replace(OUT)
        finally:
            temporary.unlink(missing_ok=True)
    digest = hashlib.sha256(OUT.read_bytes()).hexdigest()
    print(f"OK {len(entries) - 1} source files; SHA-256 {digest}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, zipfile.BadZipFile) as error:
        print(f"Source packaging failed: {error}", file=sys.stderr)
        sys.exit(1)
