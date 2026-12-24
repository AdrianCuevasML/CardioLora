#!/usr/bin/env python3
"""Deploy holter-flows.json to a running Node-RED without touching the other tabs.

Downloads the deployed flows, keeps every node whose id does not start with "hl_"
(for example the tab "LoRa - Built-in nodes only"), replaces the holter nodes with
the ones of holter-flows.json and deploys only the changed nodes.

Usage:  python deploy.py --url http://<pi>:1880 [--dry]
Requires the Node-RED admin API without login (adminAuth disabled). Once adminAuth
is enabled, import holter-flows.json from the editor instead (menu > Import > Replace).
"""
import argparse
import json
import urllib.request
from pathlib import Path

ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
ap.add_argument("--url", required=True, help="Node-RED address, e.g. http://<pi>:1880")
ap.add_argument("--flows", default=str(Path(__file__).with_name("holter-flows.json")))
ap.add_argument("--dry", action="store_true", help="show what would be deployed, deploy nothing")
args = ap.parse_args()

deployed = json.load(urllib.request.urlopen(args.url + "/flows", timeout=15))
if isinstance(deployed, dict):
    deployed = deployed["flows"]
repo = json.load(open(args.flows, encoding="utf-8"))
repo_ids = {n["id"] for n in repo}
keep = [n for n in deployed if n["id"] not in repo_ids and not n["id"].startswith("hl_")]
stale = [n["id"] for n in deployed if n["id"].startswith("hl_") and n["id"] not in repo_ids]
merged = keep + repo
print(f"deployed {len(deployed)} nodes: keep {len(keep)} non-holter, remove {len(stale)} old holter nodes, "
      f"deploy {len(repo)} holter nodes -> {len(merged)}")
if not args.dry:
    req = urllib.request.Request(args.url + "/flows", data=json.dumps(merged).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "Node-RED-Deployment-Type": "nodes",
                                          "Node-RED-API-Version": "v1"})
    print("deploy: HTTP", urllib.request.urlopen(req, timeout=30).status)
