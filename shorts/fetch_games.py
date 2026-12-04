"""Fetch ESPN regular-season box scores (last season + this season) into data_long/games.json."""
import json, sys, datetime as dt, concurrent.futures as cf, urllib.request, os
OUT = os.path.join(os.path.dirname(__file__), "data_long")
def get(url, tries=4):
    for i in range(tries):
        try:
            return json.load(urllib.request.urlopen(url, timeout=30))
        except Exception as e:
            err = e
    raise err
def days(a, b):
    d = a
    while d <= b:
        yield d; d += dt.timedelta(1)
ranges = [(dt.date(2025,10,20), dt.date(2026,4,16)), (dt.date(2026,10,20), dt.date(2026,12,4))]
dates = [d for a,b in ranges for d in days(a,b)]
def sb(d):
    j = get(f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={d:%Y%m%d}&limit=50")
    return [e for e in j.get("events", []) if e["season"]["type"]==2 and e["status"]["type"]["name"]=="STATUS_FINAL"]
events = {}
with cf.ThreadPoolExecutor(16) as ex:
    for evs in ex.map(sb, dates):
        for e in evs: events[e["id"]] = e
print("games", len(events), file=sys.stderr)
def box(e):
    j = get(f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={e['id']}")
    comp = e["competitions"][0]
    teams = []
    for c in comp["competitors"]:
        teams.append({"abbr": c["team"]["abbreviation"], "id": c["team"]["id"], "home": c["homeAway"]=="home", "win": bool(c.get("winner")), "score": int(c["score"])})
    pl = []
    for t in j["boxscore"]["players"]:
        tid = t["team"]["id"]
        for s in t["statistics"]:
            labels = s["labels"]
            for a in s["athletes"]:
                if "id" not in a.get("athlete", {}): continue
                st = a["stats"]; rec = {"id": a["athlete"]["id"], "n": a["athlete"]["displayName"], "tid": tid, "dnp": a["didNotPlay"], "reason": a.get("reason","")}
                if st:
                    r = dict(zip(labels, st)); rec["min"] = int(r["MIN"]) if r["MIN"].isdigit() else 0; rec["pts"] = int(r["PTS"]) if r["PTS"].lstrip("-").isdigit() else 0
                pl.append(rec)
    return {"id": e["id"], "date": e["date"], "teams": teams, "players": pl}
games = []
with cf.ThreadPoolExecutor(16) as ex:
    for i, g in enumerate(ex.map(box, events.values())):
        games.append(g)
        if i % 200 == 0: print(i, file=sys.stderr)
json.dump(games, open(os.path.join(OUT, "games.json"), "w"))
