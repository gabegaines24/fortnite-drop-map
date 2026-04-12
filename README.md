# fort-drop-map

Local Fortnite drop planner (map overlay, bus route, glider deploy hint).

```bash
cd "fort drop map"
uv sync
uv run uvicorn main:app --reload --host 127.0.0.1 --port 8765
```

Open http://127.0.0.1:8765 — put the island image in `assets/map.webp` (or `map.png`), edit `data/pois.json` for saved POIs.
