"""Cross-check the exported netlist against PLAN.md section 3 (GPIO / net table).

Usage: python check_gpio.py <netlist.net>   (KiCad s-expression netlist)
Exits 1 on any mismatch.
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sexp import parse, find, findall

# PLAN.md section 3: GPIO -> net (None = must stay unconnected)
EXPECTED = {
    1: "BUZZER", 2: "BTN_SOS", 4: "STRAP_HALL", 5: "I2C_SDA", 6: "I2C_SCL", 7: "I2S_BCLK", 8: "I2S_WS",
    9: "I2S_MIC_SD", 10: "VBAT_ADC", 11: "BTN_CALL", 12: "IMU_INT", 13: "BTN_CANCEL", 14: "OLED_SCLK",
    15: "OLED_MOSI", 16: "OLED_DC", 17: "OLED_RES", 18: "OLED_VCC_EN", 21: "AMP_SD", 38: "I2S_AMP_DIN",
    39: "PWR_HOLD", 40: "PWR_BTN_N", 41: "MODEM_EN", 42: "MODEM_PWRKEY", 43: "LTE_TX", 44: "LTE_RX",
    47: "MODEM_DTR", 48: "MODEM_RI", 0: "BOOT", 19: "USB_DN", 20: "USB_DP",
    3: None, 45: None, 46: None, 35: None, 36: None, 37: None,
}
EXPECTED_EN = "ESP_EN"
# Where each GPIO net must also land (PLAN.md section 3 "function / circuit" column)
EXPECTED_LOADS = {
    "BUZZER": [("R", None)], "BTN_SOS": [("C", None), ("R", None)], "STRAP_HALL": [("U15", "2"), ("SW5", "1")],
    "I2C_SDA": [("U12", "24"), ("U11", "3"), ("U13", "9"), ("U17", "3")],
    "I2C_SCL": [("U12", "23"), ("U11", "2"), ("U13", "10"), ("U17", "2")],
    "I2S_BCLK": [("U10", "4"), ("U9", "16")], "I2S_WS": [("U10", "1"), ("U9", "14")],
    "I2S_MIC_SD": [("U10", "6")], "I2S_AMP_DIN": [("U9", "1")], "IMU_INT": [("U12", "12")],
    "OLED_SCLK": [("J6", "16")], "OLED_MOSI": [("J6", "17")], "OLED_DC": [("J6", "13")], "OLED_RES": [("J6", "12")],
    "OLED_VCC_EN": [("U7", "4")], "MODEM_EN": [("U4", "1")], "MODEM_PWRKEY": [("Q4", "1")],
    "LTE_TX": [("U14", "13")], "LTE_RX": [("U14", "12")], "MODEM_DTR": [("U14", "11")], "MODEM_RI": [("U14", "10")],
    "PWR_BTN_N": [("Q5", "3")], "PWR_HOLD": [("D2", "2")], "USB_DP": [("J1", "A6"), ("U16", "1")],
    "USB_DN": [("J1", "A7"), ("U16", "3")],
}
# Modem side of the translator (PLAN.md W19 / modem pin table)
EXPECTED_MODEM = {("U14", "2"): ("U2", "10"), ("U14", "3"): ("U2", "9"), ("U14", "4"): ("U2", "3"),
                  ("U14", "5"): ("U2", "4"), ("Q4", "3"): ("U2", "1")}

def pin_to_gpio(fn):
    fn = fn.upper()
    if fn.startswith("IO") and fn[2:].isdigit():
        return int(fn[2:])
    return {"RXD0": 44, "TXD0": 43, "USB_D-": 19, "USB_D+": 20}.get(fn)

def main(path):
    tree = parse(open(path, encoding="utf-8").read())
    nets = find(tree, "nets")
    pin_net = {}
    pin_fn = {}
    members = {}
    for n in findall(nets, "net"):
        name = find(n, "name")[1].split("/")[-1]
        mem = []
        for node in findall(n, "node"):
            ref, pin = find(node, "ref")[1], find(node, "pin")[1]
            pf = find(node, "pinfunction")
            pin_net[(ref, pin)] = name
            fn = pf[1] if pf else ""
            if fn.endswith("_" + pin):          # KiCad 10 appends "_<pin number>"
                fn = fn[: -len(pin) - 1]
            pin_fn[(ref, pin)] = fn
            mem.append((ref, pin))
        members[name] = mem
    errors = []
    seen = {}
    for (ref, pin), fn in pin_fn.items():
        if ref != "U1":
            continue
        g = pin_to_gpio(fn)
        if fn == "EN":
            if pin_net[(ref, pin)] != EXPECTED_EN:
                errors.append("EN -> %s (expected %s)" % (pin_net[(ref, pin)], EXPECTED_EN))
            continue
        if g is None:
            continue
        seen[g] = pin_net[(ref, pin)]
    for g, exp in sorted(EXPECTED.items()):
        got = seen.get(g)
        if exp is None:
            # unconnected pins show up as single-node "unconnected-(...)" nets
            ok = got is None or got.startswith("unconnected-")
        else:
            ok = got == exp
        print("%-4s GPIO%-3d expected %-14s got %-30s" % ("OK" if ok else "FAIL", g, exp, got))
        if not ok:
            errors.append("GPIO%d" % g)
    for net, loads in EXPECTED_LOADS.items():
        for ref, pin in loads:
            if pin is None:
                if not any(r.startswith(ref) and r != "U1" for r, _ in members.get(net, [])):
                    errors.append("%s has no %s* load" % (net, ref))
            elif pin_net.get((ref, pin)) != net:
                errors.append("%s.%s on %s, expected %s" % (ref, pin, pin_net.get((ref, pin)), net))
    for a, b in EXPECTED_MODEM.items():
        if pin_net.get(a) != pin_net.get(b) or pin_net.get(a) is None:
            errors.append("modem link %s-%s broken (%s / %s)" % (a, b, pin_net.get(a), pin_net.get(b)))
    if errors:
        print("MISMATCHES:", errors)
        return 1
    print("GPIO cross-check vs PLAN.md section 3: all %d GPIOs + EN match; load-side and modem-side checks pass"
          % len(EXPECTED))
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
