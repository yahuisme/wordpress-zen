"""Require a bounded, swap-free cgroup v2 scope for browser regressions."""
from pathlib import Path


def bounded_group():
    group = Path('/proc/self/cgroup').read_text()
    scope = Path('/sys/fs/cgroup') / group.strip().split('::/', 1)[1]
    for current in (scope, *scope.parents):
        maximum = current / 'memory.max'
        if not maximum.is_file():
            continue
        limit = maximum.read_text().strip()
        if limit.isdigit() and 0 < int(limit) <= 4 * 1024**3 and (current / 'memory.swap.max').read_text().strip() == '0':
            return group
    raise RuntimeError('Require a cgroup with memory.max <= 4 GiB and memory.swap.max = 0')
