"""Isolated test environment: temp data dir, no Angel One secrets, no stream. Nothing here touches the network."""
import os
import sys
import tempfile
from pathlib import Path

_tmp = tempfile.mkdtemp(prefix="mws-test-")
os.environ["MWS_DATA"] = _tmp
os.environ["MWS_STREAM"] = "0"
os.environ["MWS_SKIP_DOTENV"] = "1"       # never read the developer's own .env during tests
os.environ["MWS_LOGIN"] = "1"           # the sign-in tests need login mode; no-login mode is tested on its own
os.environ["MWS_ANGEL_SECRETS"] = str(Path(_tmp) / "no-secrets.json")
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
