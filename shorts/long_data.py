"""Final numbers for the b2b-fatigue long video -> data_long/final.json (re-runs analyze_long on data_long/games.json)."""
import io, json, contextlib, collections, datetime as dt, math, os
with contextlib.redirect_stdout(io.StringIO()):
    import analyze_long as a
D = a.D
PICK = {"lead_down": "Max Christie", "bars_down": ["Ronald Holland II", "Jakob Poeltl", "Dylan Harper", "Daniel Gafford", "Tari Eason"],
        "lead_up": "Jrue Holiday", "cards_up": ["Immanuel Quickley", "Ace Bailey"],
        "min_up": ["Olivier-Maxence Prosper", "Javon Small", "Daniss Jenkins"], "min_down": ["Jalen Green", "Michael Porter Jr."]}
nm2id = {v["n"]: k for k, v in a.P.items()}
tm = {}; lastteam = {}
for g in a.games:
    for t in g["teams"]: tm[t["id"]] = t["abbr"]
    for p in g["players"]:
        if p.get("min", 0) > 0: lastteam[p["id"]] = tm[p["tid"]]
def player(name):
    k = nm2id[name]; v = a.P[k]
    order = lambda dd, pp: [x for _, x in sorted(zip(dd, pp))]
    gl = [r for r in a.log[k]]
    tot = lambda rows, f: sum(f(r) for r in rows)
    nb = [r for r in gl if r[2] == "b2b"]; nn = [r for r in gl if r[2] in ("rest", None)]
    return {"name": name, "id": k, "team": lastteam[k], "norm": v["norm"], "b2b": v["b2b"], "pct": (v["b2b"]/v["norm"]-1)*100,
            "nn": v["nn"], "nb": v["nb"], "nmin": v["nmin"], "bmin": v["bmin"], "dmin": v["bmin"]-v["nmin"],
            "ptsN": order(v["dN"], v["ptsN"]), "ptsB": order(v["dB"], v["ptsB"]),
            "p36N": tot(nn, lambda r: r[3]) / tot(nn, lambda r: r[4]) * 36, "p36B": tot(nb, lambda r: r[3]) / tot(nb, lambda r: r[4]) * 36}
out = {k: ([player(n) for n in v] if isinstance(v, list) else player(v)) for k, v in PICK.items()}
r = a.res
out["A"], out["B"], out["nA"], out["nB"], out["winsA"], out["winsB"] = r["A"], r["B"], r["nA"], r["nB"], r["winsA"], r["winsB"]
pa, pb = r["A"]/100, r["B"]/100
out["diff"] = r["A"] - r["B"]
out["ci95"] = 1.96 * math.sqrt(pa*(1-pa)/r["nA"] + pb*(1-pb)/r["nB"]) * 100
out["games"] = r["games"]; out["teamgames"] = r["nA"] + r["nB"]
out["pool_n"] = r["pool_n"]; out["lg_norm"] = r["league_norm"]; out["lg_b2b"] = r["league_b2b"]
pool = [a.P[k] for k in a.pool] if False else [a.P[k] for k in json.load(open(f"{D}/results.json"))["pool"]]
pcts = [(v["b2b"]/v["norm"]-1)*100 for v in pool]
out["pcts"] = pcts
out["n_down15"] = sum(p <= -15 for p in pcts); out["n_up15"] = sum(p >= 15 for p in pcts)
out["n_down_any"] = sum(p < 0 for p in pcts); out["n_up_any"] = sum(p > 0 for p in pcts)
# C1 / C2 with injury exclusion
INJ = ["INJURY","ILLNESS","KNEE","ANKLE","HAMSTRING","BACK","CALF","FOOT","HIP","SHOULDER","ACHILLES","GROIN","QUAD","WRIST","HAND","THIGH","ELBOW","HEEL","FINGER","HEADACHE","CONCUSSION","NECK","TOE","SORE","SUSPEN","FIBULA","LEG","STRAIN","SPRAIN","SURGERY","FRACTURE","CONTUSION","TENDIN","G LEAGUE","PERSONAL","BEREAVEMENT","NOT WITH TEAM"]
def isinj(row): return row[4] >= 3 or any(w in row[5].upper() for w in INJ)
def rate(kinds):
    sel = [x for x in a.rows if a.b2b.get((x[1], x[2])) in kinds]
    elig = [x for x in sel if not (x[3] and isinj(x))]
    ab = sum(1 for x in elig if x[3])
    return ab / len(elig) * 100, ab, len(elig), len(sel)
c1 = rate(("rest", None)); c2 = rate(("b2b",))
out["C1"], out["C2"] = list(c1), list(c2); out["Cdiff"] = c2[0] - c1[0]; out["stars_n"] = r["stars_n"]
out["C_raw"] = r["C_raw"]; out["C_streak"] = r["C_noStreak3"]
# calendar: team with most b2b second days in Nov 2026
best = None
for (s, tid), L in a.sched.items():
    if s != 2027: continue
    nov = [(d, a.b2b[(g["id"], tid)]) for d, g, t in L if d.month == 11]
    nb2 = sum(1 for _, k in nov if k == "b2b")
    if best is None or (nb2, len(nov)) > best[0]: best = ((nb2, len(nov)), tid, nov)
out["cal"] = {"team": tm[best[1]], "days": [[d.day, k or "first"] for d, k in best[2]]}
out["nb_range"] = [min(p["nb"] for k in ("bars_down","cards_up","min_up","min_down") for p in out[k]), max(p["nb"] for k in ("bars_down","cards_up","min_up","min_down") for p in out[k])]
json.dump(out, open(f"{D}/final.json", "w"), indent=1)
for k in ("A","B","diff","ci95","games","teamgames","pool_n","lg_norm","lg_b2b","n_down15","n_up15","n_down_any","n_up_any","C1","C2","Cdiff","cal","nb_range"): print(k, out[k])
for k in ("lead_down","bars_down","lead_up","cards_up","min_up","min_down"):
    for p in (out[k] if isinstance(out[k], list) else [out[k]]):
        print(f'{p["name"]:24s}{p["team"]} {p["norm"]:.1f}->{p["b2b"]:.1f} {p["pct"]:+.1f}% nn={p["nn"]} nb={p["nb"]} min {p["nmin"]:.1f}->{p["bmin"]:.1f} ({p["dmin"]:+.1f}) p36 {p["p36N"]:.1f}->{p["p36B"]:.1f}')
