"""Isolated test environment: temp data dir, no Angel One secrets, no stream. Nothing here touches the network."""
import os
import sys
import tempfile
from pathlib import Path

_tmp = tempfile.mkdtemp(prefix="mws-test-")
os.environ["MWS_DATA"] = _tmp
os.environ["MWS_STREAM"] = "0"
os.environ["MWS_ANGEL_SECRETS"] = str(Path(_tmp) / "no-secrets.json")
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
