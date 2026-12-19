from __future__ import annotations

import sys
from pathlib import Path

from graphify import export


_original_to_json = export.to_json


def _force_to_json(*args, **kwargs):
    kwargs["force"] = True
    return _original_to_json(*args, **kwargs)


export.to_json = _force_to_json


if len(sys.argv) < 2:
    raise SystemExit("usage: force_cluster.py <run-folder> [cluster-only args...]")

run_folder = Path(sys.argv[1]).resolve()
cluster_args = sys.argv[2:]
sys.argv = ["graphify", "cluster-only", str(run_folder), *cluster_args]

from graphify.cli import dispatch_command


dispatch_command("cluster-only")
