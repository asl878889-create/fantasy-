"""Recompute all numbers for the b2b-fatigue long video from ESPN box scores -> data_long/results.json"""
import json, datetime as dt, collections, statistics as st, os, sys
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data_long")
games = json.load(open(f"{D}/games.json"))
def lday(g):  # US local calendar day
    return (dt.datetime.fromisoformat(g["date"].replace("Z","+00:00")) - dt.timedelta(hours=8)).date()
season = lambda d: 2026 if d < dt.date(2026,8,1) else 2027
games.sort(key=lambda g: g["date"])
# team schedule
sched = collections.defaultdict(list)   # (season, tid) -> [(day, game)]
for g in games:
    d = lday(g)
    for t in g["teams"]: sched[(season(d), t["id"])].append((d, g, t))
b2b = {}   # (gid, tid) -> 'b2b' | 'rest' | None(first game)
for (s, tid), L in sched.items():
    L.sort(key=lambda x: x[0]); prev = None
    for d, g, t in L:
        if prev is None: kind = None
        elif (d - prev).days == 1: kind = "b2b"
        elif (d - prev).days >= 2: kind = "rest"
        else: kind = None
        b2b[(g["id"], tid)] = kind; prev = d
# A / B
cnt = collections.Counter(); win = collections.Counter()
for (gid, tid), k in b2b.items():
    if not k: continue
    g = next(x for x in [None]) if False else None
gmap = {g["id"]: g for g in games}
for (gid, tid), k in b2b.items():
    if not k: continue
    t = next(t for t in gmap[gid]["teams"] if t["id"] == tid)
    cnt[k] += 1; win[k] += t["win"]
A = win["b2b"]/cnt["b2b"]*100; B = win["rest"]/cnt["rest"]*100
res = {"games": len(games), "A": A, "B": B, "nA": cnt["b2b"], "nB": cnt["rest"], "winsA": win["b2b"], "winsB": win["rest"]}
# player logs
log = collections.defaultdict(list)  # pid -> [(gid, tid, kind, pts, min)]
names = {}
for g in games:
    for p in g["players"]:
        names[p["id"]] = p["n"]
        if p.get("dnp") or "min" not in p or p["min"] == 0: continue
        log[p["id"]].append((g["id"], p["tid"], b2b.get((g["id"], p["tid"])), p["pts"], p["min"], lday(g)))
def avg(x): return sum(x)/len(x) if x else 0
P = {}
for pid, L in log.items():
    nb = [r for r in L if r[2] in ("rest", None)]   # not second day of b2b
    bb = [r for r in L if r[2] == "b2b"]
    if not bb or not nb: continue
    P[pid] = {"n": names[pid], "norm": avg([r[3] for r in nb]), "b2b": avg([r[3] for r in bb]), "nn": len(nb), "nb": len(bb),
              "nmin": avg([r[4] for r in nb]), "bmin": avg([r[4] for r in bb]),
              "ptsN": [r[3] for r in nb], "ptsB": [r[3] for r in bb], "dN": [str(r[5]) for r in nb], "dB": [str(r[5]) for r in bb]}
pool = {k: v for k, v in P.items() if v["nb"] >= 10 and v["norm"] >= 8}
res["pool_n"] = len(pool)
res["league_norm"] = avg([v["norm"] for v in pool.values()]); res["league_b2b"] = avg([v["b2b"] for v in pool.values()])
# weighted alt
res["league_norm_w"] = sum(v["norm"]*v["nn"] for v in pool.values())/sum(v["nn"] for v in pool.values())
res["league_b2b_w"] = sum(v["b2b"]*v["nb"] for v in pool.values())/sum(v["nb"] for v in pool.values())
for v in pool.values(): v["pct"] = (v["b2b"]/v["norm"]-1)*100; v["dmin"] = v["bmin"]-v["nmin"]
res["worst"] = sorted(((v["pct"], k) for k, v in pool.items()))[:10]
res["best"] = sorted(((v["pct"], k) for k, v in pool.items()), reverse=True)[:10]
res["worst"] = [(round(p,1), k, pool[k]["n"]) for p, k in res["worst"]]; res["best"] = [(round(p,1), k, pool[k]["n"]) for p, k in res["best"]]
res["dmin_top"] = [(round(v["dmin"],2), v["n"]) for v in sorted(pool.values(), key=lambda v: -v["dmin"])[:8]]
res["dmin_bot"] = [(round(v["dmin"],2), v["n"]) for v in sorted(pool.values(), key=lambda v: v["dmin"])[:8]]
# C1/C2: stars = normal ppg >= 15 (min 15 games played overall)
stars = {k for k, v in P.items() if v["norm"] >= 15 and v["nn"] + v["nb"] >= 15}
res["stars_n"] = len(stars)
# presence per team game: player's team-stint window
play = collections.defaultdict(dict)  # gid -> pid -> row ; also dnp rows
for g in games:
    for p in g["players"]:
        play[g["id"]][p["id"]] = p
stint = collections.defaultdict(lambda: [None, None])  # (pid, season, tid) -> first,last game index
tg = collections.defaultdict(list)   # (season, tid) -> ordered game ids
for (s, tid), L in sched.items():
    tg[(s, tid)] = [g["id"] for d, g, t in sorted(L, key=lambda x: x[0])]
def absences(pid):
    out = []
    for (s, tid), ids in tg.items():
        played_idx = [i for i, gid in enumerate(ids) if pid in play[gid] and play[gid][pid]["tid"] == tid and play[gid][pid].get("min", 0) > 0]
        if not played_idx: continue
        lo, hi = played_idx[0], played_idx[-1]
        for i in range(lo, hi + 1):
            gid = ids[i]; p = play[gid].get(pid)
            if p and p["tid"] == tid and p.get("min", 0) > 0: out.append((tid, gid, i, False, ""))
            else: out.append((tid, gid, i, True, (p or {}).get("reason", "") if p and p["tid"] == tid else "NOTLISTED"))
    return out
rows = []  # per star team-game
for pid in stars:
    ab = absences(pid)
    # streak length of consecutive absence per team
    byt = collections.defaultdict(list)
    for r in ab: byt[r[0]].append(r)
    for tid, L in byt.items():
        L.sort(key=lambda r: r[2]); i = 0
        while i < len(L):
            if not L[i][3]: rows.append((pid, L[i][1], tid, False, 0, "")); i += 1; continue
            j = i
            while j + 1 < len(L) and L[j+1][3] and L[j+1][2] == L[j][2] + 1: j += 1
            for k in range(i, j + 1): rows.append((pid, L[k][1], tid, True, j - i + 1, L[k][4]))
            i = j + 1
def rate(sel, flt):
    a = [r for r in rows if r[2] and b2b.get((r[1], r[2])) in sel]
    n = len(a); x = sum(1 for r in a if r[3] and flt(r))
    return x / n * 100 if n else 0, x, n
for name, flt in [("raw", lambda r: True), ("noStreak3", lambda r: r[4] <= 2), ("isolated", lambda r: r[4] == 1),
                  ("noInjReason", lambda r: not any(w in r[5].upper() for w in ["INJURY","ILLNESS","KNEE","ANKLE","HAMSTRING","BACK","CALF","FOOT","HIP","SHOULDER","ACHILLES","GROIN","QUAD","WRIST","HAND","THIGH","ELBOW","HEEL","FINGER","HEADACHE","CONCUSSION","NECK","TOE","SORE","PERSONAL","SUSPENSION","G LEAGUE"]))]:
    c1 = rate(("rest", None), flt); c2 = rate(("b2b",), flt)
    res["C_" + name] = {"C1": c1, "C2": c2, "diff": c2[0] - c1[0]}
res["reasons"] = collections.Counter(r[5] for r in rows if r[3]).most_common(25)
# reasons only on b2b vs other
json.dump({"res": res, "P": {k: v for k, v in P.items() if k in pool or v["n"].split()[-1] in ("Kuzma","Christie","Eason","Coulibaly","McDaniels","Hachimura","Thompson","Quickley","Suggs","Jenkins","Ware","Jackson","DiVincenzo")}, "pool": list(pool)}, open(f"{D}/results.json", "w"), default=str)
print(json.dumps(res, indent=1, default=str))
