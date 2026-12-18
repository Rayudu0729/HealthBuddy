"""Train and evaluate the fall model on WEDA-FALL, then write firmware/components/fall_detect/fall_forest.h.

    python3 ml/fall/train.py <path to WEDA-FALL clone>

Evaluation: every person is held out once. The model and its alarm threshold see only the other people.
Scored per recording, through the watch's C code: a fall counts as caught only if the alarm's impact is inside
the labelled fall; any alarm in a daily-activity recording is a false alarm.
"""
import argparse
import json
import time
from pathlib import Path

import numpy as np
from joblib import Parallel, delayed
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from sklearn.neighbors import KNeighborsClassifier
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

import common as C

MAX_FALSE = 0.03   # threshold is picked for <= 3 % false alarms on the training people (target is 5 %)
SLACK_S = 0.5      # tolerance on the hand-labelled fall times
N_AUG = 3
FINAL = "random forest"


def forest(seed=0):
    return RandomForestClassifier(60, max_depth=8, min_samples_leaf=3, max_features=5, class_weight="balanced",
                                  random_state=seed)


MODELS = {
    "logistic regression": lambda: make_pipeline(StandardScaler(), LogisticRegression(C=0.3, class_weight="balanced", max_iter=3000)),
    "3-nearest neighbours": lambda: make_pipeline(StandardScaler(), KNeighborsClassifier(3)),
    "small neural net": lambda: make_pipeline(StandardScaler(), MLPClassifier((24, 12), alpha=1e-2, max_iter=600, random_state=0)),
    "gradient boosting": lambda: HistGradientBoostingClassifier(max_iter=120, max_leaf_nodes=12, learning_rate=0.06, class_weight="balanced", random_state=0),
    "extra trees": lambda: ExtraTreesClassifier(200, max_depth=10, min_samples_leaf=2, class_weight="balanced", random_state=0),
    "random forest": forest,
}


def perturb(r, rng):
    """Sensor error like the one in our bench log (|a| at rest 1.12 g): per-axis offset and scale."""
    acc = r["acc"] * rng.uniform(0.96, 1.04, 3) + rng.uniform(-0.12, 0.12, 3)
    return acc, r["gyr"] * rng.uniform(0.95, 1.05)


def pad(r, sec=3):
    """The recording with perfect stillness added at both ends. Clips stop soon after the action, the watch does
    not: this exposes impacts the clean clips are too short to score. Harsh on daily activities, because
    "movement, then perfectly still" looks like a fall."""
    n = sec * C.RATE

    def hold(a):
        v = a.mean(0)
        return np.repeat((v / np.linalg.norm(v))[None], n, 0)
    a, z = r["acc"], np.zeros((n, 3))
    out = dict(r, acc=np.vstack([hold(a[:25]), a, hold(a[-25:])]), gyr=np.vstack([z, r["gyr"], z]))
    if r["fall"]:
        out.update(start=r["start"] + sec, end=r["end"] + sec)
    return out


def rows(lib, r, acc, gyr, ri):
    """Impacts of one recording. y: 1 = the fall, 0 = daily activity, -1 = outside the labelled fall (not trained on)."""
    f, i = C.candidates(lib, acc, gyr)
    if r["fall"]:
        t = i / C.RATE
        y = np.where((t >= r["start"] - SLACK_S) & (t <= r["end"] + SLACK_S), 1, -1)
    else:
        y = np.zeros(len(i), int)
    return f, y, np.full(len(i), ri)


def stack(parts):
    return [np.concatenate(x) for x in zip(*parts)]


def rec_scores(p, y, rec, recs, ids):
    """Best probability per recording: inside the fall for falls, anywhere for daily activities (0 = no impact)."""
    s = dict.fromkeys(ids, 0.0)
    for pi, yi, ri in zip(p, y, rec):
        if yi >= 0:
            s[ri] = max(s[ri], pi)
    return np.array([s[i] for i in ids]), np.array([recs[i]["fall"] for i in ids])


def pick_threshold(s, fall):
    """Most falls caught with <= MAX_FALSE false alarms; the middle of the range that achieves it."""
    grid = np.linspace(0.05, 0.95, 181)
    ok = [t for t in grid if (s[~fall] >= t).mean() <= MAX_FALSE] or [grid[-1]]
    best = max((s[fall] >= t).mean() for t in ok)
    return float(np.median([t for t in ok if (s[fall] >= t).mean() >= best - 1e-9]))


def fit_predict(make, Xa, ya, Xt):
    m = make()
    m.fit(Xa, ya)
    return m.predict_proba(Xt)[:, 1] if len(Xt) else np.zeros(0)


def oof(make, D, A, recs, users, folds=5):
    """Out-of-fold probabilities for D, grouped by person, training on clean + perturbed copies."""
    X, y, rec = D
    AX, ay, arec = A
    p = np.zeros(len(X))
    u, au = users[rec], users[arec]
    for tr, te in GroupKFold(folds).split(X, groups=u):
        test_u = np.unique(u[te])
        k = ~np.isin(au, test_u) & (ay >= 0)
        p[te] = fit_predict(make, AX[k], ay[k], X[te])
    return p


def loso_fold(name, who, D, A, B, recs, users):
    make = MODELS[name]
    X, y, rec = D
    AX, ay, arec = A
    tr = users[rec] != who
    atr = users[arec] != who
    Dt, At = (X[tr], y[tr], rec[tr]), (AX[atr], ay[atr], arec[atr])
    ids_tr = [i for i in range(len(recs)) if users[i] != who]
    thr = pick_threshold(*rec_scores(oof(make, Dt, At, recs, users), y[tr], rec[tr], recs, ids_tr))
    k = At[1] >= 0
    m = make()
    m.fit(At[0][k], At[1][k])
    res = {}
    for tag, (Z, zy, zr) in {"clean": D, **B}.items():
        te = users[zr] == who
        p = m.predict_proba(Z[te])[:, 1] if te.any() else np.zeros(0)
        res[tag] = [(int(r), int(v), float(q), bool(q >= thr)) for r, v, q in zip(zr[te], zy[te], p)]
    return who, thr, res


def wilson(k, n):
    z, p = 1.96, k / n
    c, h = p + z * z / (2 * n), z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return (c - h) / (1 + z * z / n), (c + h) / (1 + z * z / n)


def summarise(caught, false, recs):
    """caught / false: sets of recording numbers."""
    nf = sum(r["fall"] for r in recs)
    na = len(recs) - nf
    return dict(falls=nf, caught=len(caught), recall=len(caught) / nf, recall_ci=wilson(len(caught), nf),
                adl=na, false=len(false), false_rate=len(false) / na, false_ci=wilson(len(false), na))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("weda")
    ap.add_argument("--out", default=str(C.HERE / "results"))
    a = ap.parse_args()
    t0 = time.time()
    out = Path(a.out)
    out.mkdir(exist_ok=True)
    lib = C.build_host()
    recs = C.load_weda(a.weda)
    users = np.array([r["user"] for r in recs])
    D = stack([rows(lib, r, r["acc"], r["gyr"], i) for i, r in enumerate(recs)])
    rng = np.random.default_rng(0)
    A = stack([D] + [stack([rows(lib, r, *perturb(r, rng), i) for i, r in enumerate(recs)]) for _ in range(N_AUG)])
    # Stress tests, never trained on: a sensor as far off as ours, and the gyro range the firmware used before.
    bias = lambda r: r["acc"] + np.array([0.07, -0.07, 0.07]) * rng.choice([-1, 1], 3)
    B = {"sensor offset 0.12 g": stack([rows(lib, r, bias(r), r["gyr"], i) for i, r in enumerate(recs)]),
         "gyro limited to 500 deg/s": stack([rows(lib, r, r["acc"], np.clip(r["gyr"], -500, 500), i) for i, r in enumerate(recs)])}
    padded = [pad(r) for r in recs]
    B["stillness added"] = stack([rows(lib, r, r["acc"], r["gyr"], i) for i, r in enumerate(padded)])
    print(f"{len(recs)} recordings, {len(set(users))} people, {len(D[0])} impacts ({(D[1] == 1).sum()} in falls)  {time.time() - t0:.0f} s")

    R = {}
    # Old rule: generous scoring, any alarm after the fall starts counts as caught.
    def rule(rs):
        caught, false = set(), set()
        for i, r in enumerate(rs):
            k = C.rule_alarms(lib, r["acc"]) / C.RATE
            if r["fall"] and (k >= r["start"]).any():
                caught.add(i)
            if not r["fall"] and len(k):
                false.add(i)
        return caught, false
    per = {"old rule": rule(recs)}
    R["old rule"] = {"clean": summarise(*per["old rule"], recs), "stillness added": summarise(*rule(padded), recs)}

    folds = sorted(set(users.tolist()))
    for name in MODELS:
        fr = Parallel(4)(delayed(loso_fold)(name, w, D, A, B, recs, users) for w in folds)
        R[name] = {"thresholds": [round(f[1], 3) for f in fr]}
        for tag in ["clean", *B]:
            hits = [h for f in fr for h in f[2][tag] if h[3]]
            c = {h[0] for h in hits if h[1] == 1}
            fa = {h[0] for h in hits if h[1] == 0}
            R[name][tag] = summarise(c, fa, recs)
            R[name][tag]["alarms_outside_labelled_fall"] = sum(h[1] == -1 for h in hits)
            if tag == "clean":
                per[name] = (c, fa)
                R[name][tag]["false_alarms"] = sum(h[1] == 0 for h in hits)
        s = R[name]["clean"]
        print(f"{name:22s} caught {s['caught']}/{s['falls']} = {s['recall']:.1%}   false {s['false']}/{s['adl']} = {s['false_rate']:.1%}   {time.time() - t0:.0f} s", flush=True)

    hours = sum(len(r["acc"]) for r in recs if not r["fall"]) / C.RATE / 3600
    acts = {}
    for act in sorted({r["act"] for r in recs}):
        ids = [i for i, r in enumerate(recs) if r["act"] == act]
        k = 0 if act[0] == "F" else 1
        acts[act] = dict(n=len(ids), **{m: len(per[m][k] & set(ids)) for m in ("old rule", FINAL)})
    eld = [i for i, r in enumerate(recs) if r["user"] > 20]
    R["_info"] = dict(adl_hours=hours, per_activity=acts, elderly_recordings=len(eld),
                      elderly_false={m: len(per[m][1] & set(eld)) for m in ("old rule", FINAL)},
                      missed=sorted(recs[i]["id"] for i, r in enumerate(recs) if r["fall"] and i not in per[FINAL][0]),
                      false=sorted(recs[i]["id"] for i in per[FINAL][1]))

    # Final model: all people. Threshold from out-of-fold scores.
    make = MODELS[FINAL]
    thr = pick_threshold(*rec_scores(oof(make, D, A, recs, users, 10), D[1], D[2], recs, range(len(recs))))
    k = A[1] >= 0
    m = make()
    m.fit(A[0][k], A[1][k])
    nodes = export(m, thr, C.FW / "fall_forest.h")
    imp = sorted(zip(m.feature_importances_, C.FEATURES), reverse=True)
    R["_final"] = dict(threshold=thr, trees=len(m.estimators_), nodes=nodes, importance=[(n, round(float(v), 3)) for v, n in imp])
    (out / "results.json").write_text(json.dumps(R, indent=1, default=float) + "\n")
    np.savez_compressed(out / "parity.npz", X=D[0][:400], p=m.predict_proba(D[0][:400])[:, 1])
    print("final threshold", round(thr, 3), "nodes", nodes, f"{time.time() - t0:.0f} s")


def export(m, thr, path):
    """Nodes in pre-order, so the left child is always the next node. Leaves: feature -1, value = P(fall)."""
    feat, val, right, root = [], [], [], []
    for est in m.estimators_:
        t = est.tree_
        root.append(len(feat))

        def walk(n):
            i = len(feat)
            if t.children_left[n] < 0:
                v = t.value[n][0]
                feat.append(-1), val.append(float(v[1] / v.sum())), right.append(0)
                return
            feat.append(int(t.feature[n])), val.append(float(t.threshold[n])), right.append(0)
            walk(t.children_left[n])
            right[i] = len(feat)
            walk(t.children_right[n])
        walk(0)
    assert len(feat) < 32768

    def arr(ctype, name, v, fmt):
        s = [fmt(x) for x in v]
        return f"static const {ctype} {name}[{len(s)}] = {{\n" + "".join("    " + ", ".join(s[i:i + 12]) + ",\n" for i in range(0, len(s), 12)) + "};\n"

    def flt(x):
        s = f"{np.float32(x):.8g}"
        return (s if any(c in s for c in ".e") else s + ".0") + "f"
    path.write_text(
        "// GENERATED by ml/fall/train.py - do not edit. Included by fall_model.c only.\n"
        "// Trained on WEDA-FALL (J. Marques, P. Moreno, Sensors 2023, 23(3):1146), ODC-By licence.\n"
        "#pragma once\n#include <stdint.h>\n\n"
        f"#define FF_N_TREES   {len(root)}\n#define FF_THRESHOLD {thr:.4f}f\n\n"
        + arr("int16_t", "ff_root", root, str) + arr("int8_t", "ff_feature", feat, str)
        + arr("int16_t", "ff_right", right, str) + arr("float", "ff_value", val, flt))
    return len(feat)


if __name__ == "__main__":
    main()
