"""Impedance estimates for the Bindu watch 4-layer stackup (L1 over L2 GND).

JLC 4-layer 7628 L1-L2 prepreg: H = 0.2104 mm, er = 4.4, outer copper 1 oz (T = 0.035 mm).
Formulas: grounded CPW (Wadell, conformal mapping, T = 0), Hammerstad-Jensen microstrip with
thickness correction, edge-coupled microstrip Zdiff ~ 2*Z0*(1 - 0.48*exp(-0.96*S/H)).
These are estimates; confirm in the JLC impedance calculator before ordering (PLAN W8).
"""
import math

def K(k):
    a, b = 1.0, math.sqrt(1 - k * k)
    for _ in range(40):
        a, b = (a + b) / 2, math.sqrt(a * b)
    return math.pi / (2 * a)

def cpwg(W, S, H, er):
    k = W / (W + 2 * S); kp = math.sqrt(1 - k * k)
    k1 = math.tanh(math.pi * W / (4 * H)) / math.tanh(math.pi * (W + 2 * S) / (4 * H)); k1p = math.sqrt(1 - k1 * k1)
    r = K(kp) / K(k) * K(k1) / K(k1p)
    eeff = (1 + er * r) / (1 + r)
    z = 60 * math.pi / math.sqrt(eeff) / (K(k) / K(kp) + K(k1) / K(k1p))
    return z, eeff

def microstrip(W, H, er, T=0.035):
    We = W + T / math.pi * (1 + math.log(4 * math.e / math.sqrt((T / H) ** 2 + (1 / math.pi / (W / T + 1.1)) ** 2)))
    u = We / H
    a = 1 + math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + math.log(1 + (u / 18.1) ** 3) / 18.7
    b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053
    eeff = (er + 1) / 2 + (er - 1) / 2 * (1 + 10 / u) ** (-a * b)
    f = 6 + (2 * math.pi - 6) * math.exp(-(30.666 / u) ** 0.7528)
    z0 = 60 / math.sqrt(eeff) * math.log(f / u + math.sqrt(1 + (2 / u) ** 2))
    return z0, eeff

def diff_microstrip(W, S, H, er):
    z0, _ = microstrip(W, H, er)
    return 2 * z0 * (1 - 0.48 * math.exp(-0.96 * S / H))

if __name__ == "__main__":
    H, er = 0.2104, 4.4
    print("CPWG L1/L2 (H=%.4f er=%.1f):" % (H, er))
    for W in (0.30, 0.33, 0.35, 0.36, 0.38, 0.40):
        for S in (0.15, 0.20, 0.25):
            print("  W=%.2f S=%.2f -> Z=%.1f ohm" % (W, S, cpwg(W, S, H, er)[0]))
    print("Microstrip 50 ohm check:", [(W, round(microstrip(W, H, er)[0], 1)) for W in (0.30, 0.35, 0.38, 0.40)])
    print("USB diff (edge-coupled microstrip):")
    for W in (0.15, 0.18, 0.2, 0.22):
        for S in (0.127, 0.15, 0.2):
            print("  W=%.3f S=%.3f -> Zdiff=%.1f" % (W, S, diff_microstrip(W, S, H, er)))
