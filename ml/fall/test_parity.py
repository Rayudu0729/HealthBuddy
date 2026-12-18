"""Checks that the C forest on the watch gives the same answers as the trained scikit-learn model.

    python3 ml/fall/test_parity.py [path to WEDA-FALL clone]

With the dataset it also checks that the watch's 100 Hz path agrees with the 50 Hz path used for the scores.
"""
import sys

import numpy as np

import common as C


def main():
    lib = C.build_host()
    d = np.load(C.HERE / "results" / "parity.npz")
    p = np.array([lib.host_predict(C._fp(np.ascontiguousarray(x, np.float32))) for x in d["X"]])
    err = np.abs(p - d["p"]).max()
    print(f"C forest vs scikit-learn: {len(p)} impacts, largest difference {err:.1e}")
    assert err < 1e-4

    if len(sys.argv) > 1:
        lib.host_threshold.restype = C.ctypes.c_float
        thr = lib.host_threshold()
        same = n = 0
        for r in C.load_weda(sys.argv[1]):
            t = np.arange(2 * len(r["acc"]) - 1) / 2
            up = lambda v: np.stack([np.interp(t, np.arange(len(v)), v[:, k]) for k in range(3)], 1)
            idx, _ = C.model_alarms_100hz(lib, up(r["acc"]), up(r["gyr"]))
            f, _ = C.candidates(lib, r["acc"], r["gyr"])
            at50 = any(lib.host_predict(C._fp(np.ascontiguousarray(x))) >= thr for x in f)
            same += at50 == (len(idx) > 0)
            n += 1
        print(f"100 Hz path vs 50 Hz path: same decision on {same}/{n} recordings")
        assert same / n >= 0.97
    print("OK")


if __name__ == "__main__":
    main()
