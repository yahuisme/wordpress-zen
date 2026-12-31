"""Validate the actual release workflow against a local working-tree archive."""
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import warnings
import zipfile

ROOT = Path(__file__).resolve().parents[1] / 'theme' / 'zen'
PROJECT = ROOT.parent.parent
workflow = (PROJECT / '.github/workflows/release.yml').read_text()
validator_match = re.search(r"<<'PY'\n(.*?)\n          PY", workflow, re.S)
version_match = re.search(r'^Version:\s*(\S+)', (ROOT / 'style.css').read_text(), re.M)
assert validator_match and version_match, 'Release workflow contract missing'
validator = '\n'.join(line[10:] for line in validator_match.group(1).splitlines())
version = version_match.group(1)
readme = (PROJECT / 'README.md').read_text()
assert 'WordPress 6.5+、PHP 8.0+' in readme, 'Root README must match theme requirements'
assert not (ROOT / 'README.md').exists(), 'Theme documentation belongs in the root README'
assert '  workflow_dispatch:' in workflow and not re.search(r'^  (push|pull_request):', workflow, re.M)
assert '  contents: read' in workflow
assert 'release_notes:' in workflow
for action in ('checkout', 'upload-artifact'):
    assert re.search(rf'^ +uses: actions/{action}@[0-9a-f]{{40}} +# v7\.\d+\.\d+$', workflow, re.M), f'Pin {action} to a reviewed v7 commit'
assert 'gh release create' not in workflow
assert 'gh release upload' not in workflow
assert 'GH_TOKEN:' not in workflow
assert '    timeout-minutes: 15' in workflow, 'Manual packaging needs a bounded job timeout'
assert '          compression-level: 0' in workflow, 'Do not recompress the release ZIP'

# 发布文件集由 .gitattributes 的 export-ignore 规则决定。
# 开发文件不得出现在发布包中。
forbidden_prefixes = ('zen/tests/', 'zen/.github/', 'zen/AGENTS.md')
# 所有纳入版本控制的主题文件都应出现在发布包中。
tracked = subprocess.check_output(
    ['git', 'ls-files', '--cached', '--others', '--exclude-standard', 'theme/zen'],
    cwd=PROJECT, text=True).split()
tracked = [f.removeprefix('theme/zen/') for f in tracked if (PROJECT / f).is_file()]
gitattributes = (PROJECT / '.gitattributes').read_text()
ignored = set()
for line in gitattributes.splitlines():
    m = re.match(r'^(\S+)\s+export-ignore', line)
    if m:
        pattern = m.group(1).lstrip('/')
        for f in tracked:
            if f == pattern or f.startswith(pattern.rstrip('/') + '/'):
                ignored.add(f)
expected_files = [f for f in tracked if f not in ignored]
assert 'assets/css/admin.css' in expected_files, 'Design asset missing from expected files'
assert 'assets/css/reading.css' in expected_files
assert 'assets/css/layout.css' in expected_files
assert 'assets/js/admin.js' in expected_files
for notice in ('licenses/Ascii-Pond-MIT.txt', 'licenses/Highlight-BSD-3-Clause.txt', 'licenses/Tailwind-MIT.txt'):
    assert notice in expected_files, 'Third-party license missing: ' + notice
assert not any('google-sans-code' in f for f in expected_files), 'Retired alternate text font must not ship'
assert not any('charter' in f.lower() for f in expected_files), 'Retired font assets must not ship'
assert 'undefined and other contributors' not in (ROOT / 'assets/js/highlight.min.js').read_text(), 'Highlighter attribution must name its copyright holder'
highlight_license = (ROOT / 'licenses/Highlight-BSD-3-Clause.txt').read_text()
assert all(text in highlight_license for text in ('Ivan Sagalaev', 'Redistribution and use', 'Neither the name', 'THIS SOFTWARE IS PROVIDED'))
tailwind_license = (ROOT / 'licenses/Tailwind-MIT.txt').read_text()
assert all(text in tailwind_license for text in ('Tailwind Labs, Inc.', 'Permission is hereby granted', 'THE SOFTWARE IS PROVIDED'))
pond_license = (ROOT / 'licenses/Ascii-Pond-MIT.txt').read_text()
assert all(text in pond_license for text in ('Copyright (c) 2026 stqfdyr', 'Permission is hereby granted', 'THE SOFTWARE IS PROVIDED'))

with tempfile.TemporaryDirectory(prefix='zen-package-') as temp:
    temp = Path(temp)
    # An isolated Git index packages local edits without staging or committing them.
    env = dict(os.environ, GIT_INDEX_FILE=str(temp / 'index'))
    subprocess.run(['git', 'read-tree', 'HEAD'], cwd=PROJECT, env=env, check=True)
    subprocess.run(['git', 'add', '-A', '--', 'theme/zen'], cwd=PROJECT, env=env, check=True)
    tree = subprocess.check_output(['git', 'write-tree'], cwd=PROJECT, env=env, text=True).strip()
    package = temp / 'zen.zip'
    subprocess.run(['git', 'archive', '--format=zip', '--prefix=zen/', tree + ':theme/zen',
                    '-o', str(package)], cwd=PROJECT, check=True)
    original = package.read_bytes()

    def validate():
        return subprocess.run([sys.executable, '-c', validator, version], cwd=temp,
                              capture_output=True, text=True)

    result = validate()
    assert result.returncode == 0, result.stderr
    with zipfile.ZipFile(package) as archive:
        members = {name: archive.read(name) for name in archive.namelist() if not name.endswith('/')}
    assert len(members) == len(expected_files)
    assert 'zen/README.md' not in members, 'Repository instructions must not enter the installer'
    for name, data in members.items():
        assert data == (ROOT / name.removeprefix('zen/')).read_bytes(), name
    print(f'PASS release ZIP: {len(members)} files match source; metadata accepted')

    cases = [
        ('theme name', 'zen/style.css', b'Theme Name: Zen', b'Theme Name: WordPress Zen Theme'),
        ('missing WordPress requirement', 'zen/style.css', b'Requires at least: 6.5', b''),
        ('wrong PHP requirement', 'zen/style.css', b'Requires PHP: 8.0', b'Requires PHP: 7.4'),
        ('duplicate PHP requirement', 'zen/style.css', b'Requires PHP: 8.0', b'Requires PHP: 8.0\nRequires PHP: 8.0'),
        ('version mismatch', 'zen/style.css', ('Version: ' + version).encode(), b'Version: 0.0.0'),

    ]
    for label, target, old, new in cases:
        assert old in members[target]
        with zipfile.ZipFile(package, 'w') as archive:
            for name, data in members.items():
                archive.writestr(name, data.replace(old, new) if name == target else data)
        result = validate()
        assert result.returncode != 0, label
        print('PASS rejects ' + label)
    with zipfile.ZipFile(package, 'w') as archive:
        for name, data in members.items():
            archive.writestr(name, data)
        archive.writestr('zen/tests/unwanted.txt', 'maintenance file')
    assert validate().returncode != 0
    print('PASS rejects extra maintenance files')

    with zipfile.ZipFile(package, 'w') as archive:
        for name, data in members.items():
            archive.writestr(name, data)
        archive.writestr('zen/README.md', readme)
    assert validate().returncode != 0
    print('PASS rejects a retired theme README')

    package.write_bytes(original)
    with warnings.catch_warnings(), zipfile.ZipFile(package, 'a') as archive:
        warnings.filterwarnings('ignore', message='Duplicate name:')
        archive.writestr('zen/style.css', members['zen/style.css'])
    result = validate()
    assert result.returncode != 0 and '重复文件' in result.stderr, 'Duplicate ZIP member must be rejected'
    print('PASS rejects duplicate archive members')

    if len(sys.argv) == 2:
        output = Path(sys.argv[1]).resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(original)
        print('Package: ' + str(output))
