"""Data loading and the watch's own C feature code (via ctypes), shared by train.py and test_parity.py."""
import ctypes
import csv
import subprocess
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
FW = HERE.parent.parent / "firmware" / "components" / "fall_detect"
G = 9.80665
RATE = 50

# Same order as features() in firmware/components/fall_detect/fall_model.c
FEATURES = [
    "peak_g", "dip_min_g", "low_g_samples", "hit_mean", "hit_std", "jerk", "early_max", "early_std",
    "settle_max", "settle_std", "rest_max", "rest_std", "rest_mean", "n_above_1.8g", "n_hit_above_2g",
    "gyro_early_mean", "gyro_hit_max", "gyro_settle_mean", "gyro_rest_mean", "gyro_rest_max", "rotation_deg",
    "tilt_before_after", "tilt_before_fall", "tilt_fall_after",
]


def build_host():
    """Compile the firmware's C files for the PC. A fresh temp name, so a retrain loads the new forest."""
    so = Path(tempfile.mkdtemp(prefix="fallhost")) / "host.so"
    subprocess.run(["gcc", "-O2", "-Wall", "-Werror", "-shared", "-fPIC", f"-I{FW / 'include'}", f"-I{FW}",
                    str(HERE / "host.c"), str(FW / "fall_model.c"), str(FW / "fall_rule.c"), "-lm", "-o", str(so)],
                   check=True)
    lib = ctypes.CDLL(str(so))
    lib.host_predict.restype = ctypes.c_float
    assert lib.host_n_features() == len(FEATURES)
    return lib


def _fp(a):
    return a.ctypes.data_as(ctypes.POINTER(ctypes.c_float))


def _ip(a):
    return a.ctypes.data_as(ctypes.POINTER(ctypes.c_int))


def candidates(lib, acc, gyr, cap=400):
    """(features, peak sample) of every impact the watch would classify in a 50 Hz recording."""
    acc, gyr = np.ascontiguousarray(acc, np.float32), np.ascontiguousarray(gyr, np.float32)
    feat, idx = np.zeros((cap, len(FEATURES)), np.float32), np.zeros(cap, np.int32)
    n = lib.host_candidates(_fp(acc), _fp(gyr), len(acc), _fp(feat), _ip(idx), cap)
    return feat[:n], idx[:n]


def rule_alarms(lib, acc, dt_ms=1000 // RATE, cap=100):
    mag = np.ascontiguousarray(np.linalg.norm(acc, axis=1), np.float32)
    idx = np.zeros(cap, np.int32)
    return idx[:lib.host_rule(_fp(mag), len(mag), dt_ms, _ip(idx), cap)]


def model_alarms_100hz(lib, acc, gyr, cap=100):
    acc, gyr = np.ascontiguousarray(acc, np.float32), np.ascontiguousarray(gyr, np.float32)
    idx, prob = np.zeros(cap, np.int32), np.zeros(cap, np.float32)
    n = lib.host_model_100hz(_fp(acc), _fp(gyr), len(acc), _ip(idx), _fp(prob), cap)
    return idx[:n], prob[:n]


def _read(path):
    d = np.genfromtxt(path, delimiter=",", skip_header=1, encoding="utf-8-sig")
    # The Fitbit delivers samples in bursts, so timestamps jitter by ~0.1 s. The sensor itself runs at a
    # steady rate: spread the samples evenly between the first and last timestamp.
    return np.linspace(d[0, 0], d[-1, 0], len(d)), d[:, 1:4]


def load_weda(root):
    """WEDA-FALL 50 Hz recordings as dicts: user, act, fall, acc (g), gyr (deg/s), start/end (s, falls only)."""
    root = Path(root) / "dataset"
    times = {}
    with open(root / "fall_timestamps.csv", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            times[r["filename"]] = (float(r["start_time"]), float(r["end_time"]))
    out = []
    for p in sorted((root / "50Hz").glob("[DF]*/U*_R*_accel.csv")):
        if "vertical" in p.name:
            continue
        act, name = p.parent.name, p.name[: -len("_accel.csv")]
        ta, a = _read(p)
        tg, g = _read(p.with_name(name + "_gyro.csv"))
        t = np.arange(ta[0], ta[-1], 1 / RATE)
        acc = np.stack([np.interp(t, ta, a[:, k]) for k in range(3)], 1) / G
        gyr = np.degrees(np.stack([np.interp(t, tg, g[:, k]) for k in range(3)], 1))
        fall = act.startswith("F")
        s, e = times[f"{act}/{name}"] if fall else (None, None)
        out.append(dict(id=f"{act}/{name}", user=int(name[1:3]), act=act, fall=fall, acc=acc, gyr=gyr,
                        start=s - ta[0] if fall else None, end=e - ta[0] if fall else None))
    return out
