"""Build dist/docs-read-tracker-<version>.zip with manifest.json at the root (Chrome Web Store format)."""
import json
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
ext = root / 'extension'
version = json.loads((ext / 'manifest.json').read_text(encoding='utf-8'))['version']
out = root / 'dist' / f'docs-read-tracker-{version}.zip'
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in sorted(ext.rglob('*')):
        if f.is_file() and not any(part.startswith('.') for part in f.relative_to(ext).parts):
            z.write(f, f.relative_to(ext).as_posix())
print(out.relative_to(root))
