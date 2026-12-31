"""Make reproducible archives from tracked source and a short site manifest."""
from pathlib import Path
import hashlib
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parent
WEB = '.nojekyll LICENSE index.html style.css app.mjs demo.mjs core.mjs'.split()


def bundle(out, name, files):
    target = out / (name + '.zip')
    with zipfile.ZipFile(target, 'w') as z:
        for rel in sorted(files):
            p = ROOT / rel
            assert p.resolve() == p and p.is_relative_to(ROOT)
            info = zipfile.ZipInfo(name.lower() + '/' + rel)
            info.external_attr = 0o100644 << 16
            z.writestr(info, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    line = hashlib.sha256(target.read_bytes()).hexdigest() + '  ' + target.name
    print(line)
    (out / (target.name + '.sha256')).write_text(line + '\n')


if __name__ == '__main__':
    out = Path(sys.argv[1]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    files = (ROOT / 'MANIFEST').read_text().splitlines()
    if (ROOT / '.git').exists():
        assert files == subprocess.check_output(['git','ls-files'],cwd=ROOT,text=True).splitlines()
        assert not subprocess.check_output(['git','status','--porcelain'], cwd=ROOT)
    assert set(WEB).issubset(files)
    bundle(out, 'ZoneCarry', files)
    bundle(out, 'ZoneCarry-site', WEB)
