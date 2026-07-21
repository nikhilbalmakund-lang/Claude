"""Inject results.json into the dashboard template -> dashboard/index.html.

Usage: python3 dashboard/build_dashboard.py
Run after run_all.py whenever results change.
"""
import json
from pathlib import Path

ROOT = Path(__file__).parent.parent
template = (ROOT / "dashboard" / "template.html").read_text()
data = json.dumps(json.loads((ROOT / "results.json").read_text()), separators=(",", ":"))
out = template.replace("/*__DATA__*/", data)
(ROOT / "dashboard" / "index.html").write_text(out)
print(f"dashboard/index.html written ({len(out)/1024:.0f} KB)")
