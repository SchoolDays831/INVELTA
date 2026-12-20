"""Assemble the installable APK: resources + dex + native lib + bundled GGUF.

The GGUF is stored UNCOMPRESSED inside assets/model/. This keeps first-run
extraction linear and lets Android installers stream the asset without inflating
half a gigabyte on every read. Run zipalign + apksigner after this script.
"""
from __future__ import annotations

import hashlib
import os
import sys
import zipfile
from pathlib import Path

# file name -> (asset path inside the APK, expected bytes, expected SHA-256)
# Only decoder-only Qwen GGUFs are bundled; the ChatLM T5 kernel was removed in v1.9.0.
MODELS = {
    "Qwen3.5-0.8B-Q4_K_M.gguf": (
        "assets/model/qwen3.5-0.8b-q4_k_m.gguf",
        532_517_120,
        "bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517",
    ),
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            b = f.read(8 * 1024 * 1024)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def main() -> int:
    if len(sys.argv) < 6:
        print("usage: package_apk.py BASE.APK DEX_DIR LIB_DIR MODEL.gguf OUT.apk")
        return 2
    base, dex_dir, lib_dir = map(Path, sys.argv[1:4])
    out_path = Path(sys.argv[5])
    model_files = [Path(a) for a in sys.argv[4:5]]
    if not base.is_file():
        raise SystemExit(f"missing base apk: {base}")
    models = []
    for model_file in model_files:
        spec = MODELS.get(model_file.name)
        if spec is None:
            raise SystemExit(f"unknown bundled model: {model_file.name}")
        asset, size, digest = spec
        if model_file.stat().st_size != size:
            raise SystemExit(f"unexpected model size for {model_file.name}: {model_file.stat().st_size}")
        print(f"verifying bundled model SHA-256: {model_file.name} ...")
        got = sha256_file(model_file)
        if got != digest:
            raise SystemExit(f"model SHA-256 mismatch for {model_file.name}: {got}")
        print(f"model hash OK: {model_file.name}")
        models.append((model_file, asset))

    entries = []
    for p in sorted(dex_dir.glob("*.dex")):
        entries.append((p, p.name, zipfile.ZIP_DEFLATED))
    for p in sorted(lib_dir.rglob("*.so")):
        arc = "lib/" + p.relative_to(lib_dir).as_posix()  # lib/arm64-v8a/libstarbell.so
        entries.append((p, arc, zipfile.ZIP_DEFLATED))

    # Copy the complete tree as-is, including directories, so source stamp is stable.
    if out_path.exists():
        out_path.unlink()
    with zipfile.ZipFile(base, "r") as zin, zipfile.ZipFile(out_path, "w", allowZip64=True) as zout:
        for item in zin.infolist():
            # Android 11+ (targetSdk >= 30) rejects APKs whose resources.arsc is
            # DEFLATE-compressed. aapt2 may store it correctly, but re-compressing
            # every base entry here broke installs with a parse error on modern
            # Android. Keep this entry STORED so zipalign can 4-byte align it.
            # assets/sfx/*.mp3 are STORED too: MediaPlayer's AssetManager.openFd()
            # only accepts uncompressed entries (it throws "probably compressed"
            # otherwise), which is how the three UI cues are read.
            if item.filename == "resources.arsc" or item.filename.startswith("assets/sfx/"):
                zout.writestr(item, zin.read(item.filename), compress_type=zipfile.ZIP_STORED)
            else:
                zout.writestr(item, zin.read(item.filename), compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
        for path, arcname, comp in entries:
            zout.write(path, arcname, compress_type=comp, compresslevel=6)
        # UNCOMPRESSED model assets. They are appended last so apksigner can align them.
        for model_file, asset in models:
            zout.write(model_file, asset, compress_type=zipfile.ZIP_STORED)
    print(f"wrote {out_path} ({out_path.stat().st_size / (1024 * 1024):.1f} MiB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
