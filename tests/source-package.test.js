import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('source archive is deterministic across text line endings and preserves binary bytes', () => {
  const script = String.raw`
import contextlib, hashlib, importlib.util, io, pathlib, sys, tempfile, zipfile
spec = importlib.util.spec_from_file_location('source_archive', pathlib.Path.cwd() / 'make-source-zip.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
with tempfile.TemporaryDirectory() as directory:
    module.ROOT = root = pathlib.Path(directory)
    module.OUT = root / 'api' / 'pizzago-source.zip'
    for name in module.REQUIRED | {'api/download-code.js', 'core.js', 'assets/sample.png', 'assets/sample.svg'}:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'first\r\nsecond\r\n')
    files = module.selected_files()
    assert files['core.js'] == b'first\nsecond\n'
    assert files['assets/sample.svg'] == b'first\nsecond\n'
    assert files['assets/sample.png'] == b'first\r\nsecond\r\n'
    sys.argv = ['make-source-zip.py']
    with contextlib.redirect_stdout(io.StringIO()): module.main()
    first = module.OUT.read_bytes()
    for name, data in files.items(): (root / name).write_bytes(data)
    with contextlib.redirect_stdout(io.StringIO()): module.main()
    assert first == module.OUT.read_bytes()
    sys.argv = ['make-source-zip.py', '--check']
    with contextlib.redirect_stdout(io.StringIO()): module.main()
    with zipfile.ZipFile(module.OUT) as archive:
        assert all(info.create_system == 3 for info in archive.infolist())
        assert all(info.date_time == (1980, 1, 1, 0, 0, 0) for info in archive.infolist())
`;
  let result = spawnSync('python', ['-c', script], { encoding: 'utf8' });
  if (result.error?.code === 'ENOENT') result = spawnSync('python3', ['-c', script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
});
