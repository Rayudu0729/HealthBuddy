"""Generate the Bindu watch hierarchical KiCad schematic (task 1, PLAN.md).

Every pin of every part is connected with a net label placed exactly on the pin end
(global label when the net is used on more than one sheet, local label otherwise,
power:GND symbol for GND). Unused pins get a no-connect flag. Run with KiCad's python,
then `kicad-cli sch upgrade` brings the files to the native KiCad 10 format
(see build.cmd / build.sh).
"""
import os, sys, uuid, math
from collections import defaultdict, OrderedDict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from sexp import dump, find, findall, Sym, fmt
from symlib import get_symbol, pins as sym_pins

KDIR = os.path.normpath(os.path.join(HERE, "..", "kicad"))
PROJECT = "bindu-watch"
ROOT_UUID = "6b1d2c00-0000-4000-8000-b1ad00000001"
G = 2.54

def uid(seed=None):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "bindu-watch/" + seed)) if seed else str(uuid.uuid4())

# ----------------------------------------------------------------------------
# Footprints / LCSC defaults
# ----------------------------------------------------------------------------
R0402 = "Resistor_SMD:R_0402_1005Metric"
R0603 = "Resistor_SMD:R_0603_1608Metric"
C0402 = "Capacitor_SMD:C_0402_1005Metric"
C0603 = "Capacitor_SMD:C_0603_1608Metric"
C0805 = "Capacitor_SMD:C_0805_2012Metric"
TP_FP = "TestPoint:TestPoint_Pad_D1.0mm"
PADS2 = "bindu:SolderPads_2P_1.5x2.0mm_P3.0mm"

RES_LCSC = {"0": "C17168", "22": "C25092", "100": "C25076", "1k": "C11702", "4.7k": "C25900", "5.1k": "C25905",
            "10k": "C25744", "91k": "C4147", "100k": "C25741", "200k": "C25764", "511k": "C64042",
            "604k": "C27013", "910k": "C25800", "1M": "C26083", "2.2M": "C11490"}
CAP_LCSC = {("10p", C0402): "C32949", ("22p", C0402): "C1555", ("33p", C0402): "C1562", ("100p", C0402): "C1546",
            ("2.2n", C0402): "C1531", ("100n", C0402): "C1525", ("220n", C0402): "C16772", ("1u", C0402): "C52923",
            ("2.2u", C0402): "C12530", ("4.7u", C0402): "C23733", ("10u", C0603): "C19702", ("22u", C0603): "C59461",
            ("4.7u/25V", C0805): "C1779"}

# ----------------------------------------------------------------------------
# Data model
# ----------------------------------------------------------------------------
class Part:
    def __init__(self, ref, lib_id, value, fp, nets, lcsc="", dnp=False, mpn="", note="", in_bom=True):
        self.ref, self.lib_id, self.value, self.fp = ref, lib_id, value, fp
        self.nets, self.lcsc, self.dnp, self.mpn, self.note, self.in_bom = nets, lcsc, dnp, mpn, note, in_bom

class Sheet:
    def __init__(self, name, title):
        self.name, self.title = name, title
        self.parts = []
        self.notes = []

    def add(self, *a, **k):
        p = Part(*a, **k)
        self.parts.append(p)
        return p

    # passives ---------------------------------------------------------------
    def R(self, value, n1, n2, fp=R0402, lcsc=None, dnp=False, ref="R?"):
        lc = lcsc if lcsc is not None else RES_LCSC.get(value, "")
        v = value + ("Ω" if value[-1].isdigit() else "")
        return self.add(ref, "Device:R_Small", v, fp, {"1": n1, "2": n2}, lcsc=lc, dnp=dnp)

    def C(self, value, n1, n2, fp=C0402, lcsc=None, dnp=False, ref="C?", mpn=""):
        lc = lcsc if lcsc is not None else CAP_LCSC.get((value, fp), "")
        v = value.replace("u", "µ") + ("F" if "/" not in value else "")
        if "/" in value:
            a, b = value.split("/")
            v = a.replace("u", "µ") + "F " + b
        if dnp:
            v = "DNP"
        return self.add(ref, "Device:C_Small", v, fp, {"1": n1, "2": n2}, lcsc=lc, dnp=dnp, mpn=mpn)

    def TP(self, net):
        return self.add("TP?", "Connector:TestPoint", net, TP_FP, {"1": net}, in_bom=False,
                        note="Test pad, bare copper (not assembled)")

# ----------------------------------------------------------------------------
# Circuit description (nets per PLAN.md §3/§4 and §12 decisions)
# ----------------------------------------------------------------------------
def build():
    S = OrderedDict()

    # ---------------- power ----------------
    p = S["power"] = Sheet("power", "Power: protection, charger, power path, 3V3/3V8, latch")
    p.add("J5", "Connector_Generic:Conn_01x02", "BAT 502535 JST-SH", "Connector_JST:JST_SH_SM02B-SRSS-TB_1x02-1MP_P1.00mm_Horizontal",
          {"1": "VBAT", "2": "BAT_N"}, lcsc="C160402", mpn="SM02B-SRSS-TB(LF)(SN)",
          note="502535 ~400 mAh high-rate (>=3C) LiPo with JST-SH lead (cell has own PCM)")
    p.add("U6", "Battery_Management:DW01A", "DW01A", "Package_TO_SOT_SMD:SOT-23-6",
          {"1": "DW_OD", "2": "DW_CS", "3": "DW_OC", "4": None, "5": "DW_VCC", "6": "BAT_N"}, lcsc="C14213", mpn="DW01+G")
    p.R("100", "VBAT", "DW_VCC")
    p.C("100n", "DW_VCC", "BAT_N")
    p.R("1k", "DW_CS", "GND")
    p.add("Q1", "bindu:FS8205", "FS8205", "Package_TO_SOT_SMD:SOT-23-6",
          {"1": "BAT_N", "2": "FS_D", "3": "GND", "4": "DW_OC", "5": "FS_D", "6": "DW_OD"}, lcsc="C32254", mpn="FS8205")
    p.add("U5", "Battery_Management:MCP73831-2-OT", "MCP73831T-2ACI/OT", "Package_TO_SOT_SMD:SOT-23-5",
          {"1": "CHG_STAT", "2": "GND", "3": "VBAT", "4": "VBUS", "5": "CHG_PROG"}, lcsc="C424093")
    p.R("5.1k", "CHG_PROG", "GND")            # 1000 V / 5.1 k = ~196 mA
    p.C("4.7u", "VBUS", "GND")
    p.C("4.7u", "VBAT", "GND")
    p.add("D1", "Device:D_Schottky", "B5819W", "Diode_SMD:D_SOD-123", {"1": "VSYS", "2": "VBUS"}, lcsc="C8598")
    p.add("Q2", "Transistor_FET:AO3401A", "AO3401A", "Package_TO_SOT_SMD:SOT-23",
          {"1": "VBUS", "2": "VSYS", "3": "VBAT"}, lcsc="C15127", note="load share: off while VBUS present")
    p.R("100k", "VBUS", "GND")
    p.C("100u/6.3V", "VSYS", "GND", fp="Capacitor_Tantalum_SMD:CP_EIA-3528-21_Kemet-B", lcsc="C16133", mpn="TAJB107K006RNJ")
    # 3V3 buck-boost (U3)
    p.add("U3", "bindu:TPS63802", "TPS63802DLAR", "bindu:TI_VSON-10_DLA_2x3mm_P0.5mm",
          {"10": "VSYS", "1": "EN_3V3", "2": "GND", "3": "GND", "8": "GND", "4": "FB_3V3", "5": None, "6": "3V3",
           "9": "SW1_3V3", "7": "SW2_3V3"}, lcsc="C2845237")
    p.add("L1", "Device:L_Small", "0.47µH 4.9A", "Inductor_SMD:L_1008_2520Metric", {"1": "SW1_3V3", "2": "SW2_3V3"},
          lcsc="C703140", mpn="DFE252012F-R47M")
    p.C("10u", "VSYS", "GND", fp=C0603)
    p.C("22u", "VSYS", "GND", fp=C0603)
    p.R("511k", "3V3", "FB_3V3")
    p.R("91k", "FB_3V3", "GND")
    p.C("22u", "3V3", "GND", fp=C0603)
    p.C("22u", "3V3", "GND", fp=C0603)
    # soft power latch: EN_3V3 = OR(power button, PWR_HOLD, VBUS)
    p.R("1M", "EN_3V3", "GND")
    p.add("D2", "Diode:BAT54C", "BAT54C", "Package_TO_SOT_SMD:SOT-23",
          {"1": "PWR_BTN_NODE", "2": "PWR_HOLD", "3": "EN_3V3"}, lcsc="C2135")
    p.add("D3", "Diode:BAT54C", "BAT54C", "Package_TO_SOT_SMD:SOT-23",
          {"1": "VBUS_EN", "2": None, "3": "EN_3V3"}, lcsc="C2135")
    p.R("100k", "VBUS", "VBUS_EN")
    p.R("100k", "PWR_BTN_NODE", "GND")
    p.add("Q5", "Transistor_FET:2N7002", "2N7002", "Package_TO_SOT_SMD:SOT-23",
          {"1": "PWR_BTN_NODE", "2": "GND", "3": "PWR_BTN_N"}, lcsc="C8545", note="PWR button inverter -> GPIO40")
    # 3V8 modem rail (U4)
    p.add("U4", "bindu:TPS63802", "TPS63802DLAR", "bindu:TI_VSON-10_DLA_2x3mm_P0.5mm",
          {"10": "VSYS", "1": "MODEM_EN", "2": "GND", "3": "GND", "8": "GND", "4": "FB_3V8", "5": None, "6": "VBAT_MODEM",
           "9": "SW1_3V8", "7": "SW2_3V8"}, lcsc="C2845237")
    p.add("L2", "Device:L_Small", "0.47µH 4.9A", "Inductor_SMD:L_1008_2520Metric", {"1": "SW1_3V8", "2": "SW2_3V8"},
          lcsc="C703140", mpn="DFE252012F-R47M")
    p.C("10u", "VSYS", "GND", fp=C0603)
    p.C("22u", "VSYS", "GND", fp=C0603)
    p.R("100k", "MODEM_EN", "GND")
    p.R("604k", "VBAT_MODEM", "FB_3V8")       # 0.5 V * (1 + 604/91) = 3.82 V
    p.R("91k", "FB_3V8", "GND")
    p.C("22u", "VBAT_MODEM", "GND", fp=C0603)
    p.C("22u", "VBAT_MODEM", "GND", fp=C0603)
    # 3V8 bleeder (TPS63802 has load disconnect but no active discharge; SIMCom: VBAT < 100 mV before restart)
    p.add("Q7", "Transistor_FET:2N7002", "2N7002", "Package_TO_SOT_SMD:SOT-23",
          {"1": "MODEM_EN", "2": "GND", "3": "BLEED_G"}, lcsc="C8545")
    p.R("1M", "VSYS", "BLEED_G")
    p.add("Q8", "Transistor_FET:2N7002", "2N7002", "Package_TO_SOT_SMD:SOT-23",
          {"1": "BLEED_G", "2": "GND", "3": "BLEED_D"}, lcsc="C8545")
    p.R("100", "BLEED_D", "VBAT_MODEM", fp=R0603, lcsc="C22775")
    # VBAT ADC (GPIO10, divider 2000)
    p.R("1M", "VBAT", "VBAT_ADC")
    p.R("1M", "VBAT_ADC", "GND")
    p.C("100n", "VBAT_ADC", "GND")
    for n in ("VBAT", "VSYS", "3V3", "VBAT_MODEM", "GND"):
        p.TP(n)

    # ---------------- mcu ----------------
    m = S["mcu"] = Sheet("mcu", "MCU: ESP32-S3-WROOM-1-N16R8")
    m.add("U1", "RF_Module:ESP32-S3-WROOM-1", "ESP32-S3-WROOM-1-N16R8", "RF_Module:ESP32-S3-WROOM-1", {
        "1": "GND", "2": "3V3", "3": "ESP_EN", "4": "STRAP_HALL", "5": "I2C_SDA", "6": "I2C_SCL", "7": "I2S_BCLK",
        "8": "OLED_MOSI", "9": "OLED_DC", "10": "OLED_RES", "11": "OLED_VCC_EN", "12": "I2S_WS", "13": "USB_DN",
        "14": "USB_DP", "15": None, "16": None, "17": "I2S_MIC_SD", "18": "VBAT_ADC", "19": "BTN_CALL",
        "20": "IMU_INT", "21": "BTN_CANCEL", "22": "OLED_SCLK", "23": "AMP_SD", "24": "MODEM_DTR", "25": "MODEM_RI",
        "26": None, "27": "BOOT", "28": None, "29": None, "30": None, "31": "I2S_AMP_DIN", "32": "PWR_HOLD",
        "33": "PWR_BTN_N", "34": "MODEM_EN", "35": "MODEM_PWRKEY", "36": "LTE_RX", "37": "LTE_TX", "38": "BTN_SOS",
        "39": "BUZZER", "40": "GND", "41": "GND"}, lcsc="C2913202",
        note="GPIO3/45/46 strapping NC; GPIO35-37 octal PSRAM NC")
    m.R("10k", "3V3", "ESP_EN")
    m.C("1u", "ESP_EN", "GND")
    m.R("10k", "3V3", "BOOT")
    m.C("22u", "3V3", "GND", fp=C0603)
    m.C("100n", "3V3", "GND")
    m.TP("ESP_EN")
    m.TP("BOOT")

    # ---------------- modem + SIM + RF ----------------
    d = S["modem"] = Sheet("modem", "Modem: A7672S (DNP/hand), SIM, GNSS, RF feeds")
    mn = {"1": "MDM_PWRKEY", "3": "MDM_DTR", "4": "MDM_RI", "5": None, "6": "MDM_USB_BOOT", "7": None, "8": None,
          "9": "MDM_TXD", "10": "MDM_RXD", "11": None, "12": None, "13": None, "14": None, "15": "VDD_EXT",
          "16": "MDM_RESET", "19": None, "20": "MDM_MKIN3", "21": None, "22": "MDM_DBG_RXD", "23": "MDM_DBG_TXD",
          "24": "MDM_VBUS", "25": None, "26": None, "27": "MDM_USB_DP", "28": "MDM_USB_DM", "30": "SIM_VDD",
          "31": "SIM_DATA_M", "32": "SIM_CLK_M", "33": "SIM_RST_M", "34": None, "35": None, "36": None, "37": None,
          "38": None, "40": "MDM_EAR_P", "41": "MDM_EAR_N", "42": "MDM_MIC_P", "43": "MDM_MIC_N", "44": None,
          "47": None, "48": None, "49": "MDM_U3_RXD", "50": "MDM_U3_TXD", "51": None, "52": "MDM_NETLIGHT",
          "53": None, "55": "VBAT_MODEM", "56": "VBAT_MODEM", "57": "VBAT_MODEM", "60": "RF_ANT", "66": "MDM_STATUS",
          "67": None, "68": None, "90": "GNSS_ANT", "95": "GNSS_TXD", "96": "GNSS_RXD", "97": "VDD_EXT",
          "98": "GNSS_PWRCTL", "99": "VDD_AUX", "100": None, "108": None, "109": None, "110": None, "111": None,
          "112": None, "113": None, "114": None, "115": None, "116": "GNSS_VBKP", "125": None, "128": None,
          "129": None, "130": None}
    sys.path.insert(0, HERE)
    import gen_lib
    for n in gen_lib.A7672S_GND:
        mn[str(n)] = "GND"
    d.add("U2", "bindu:A7672S", "A7672S (GNSS, -MANS)", "bindu:SIMCom_A7672S-MANS_LCC-LGA-130_24x24mm", mn,
          dnp=True, note="HAND: user hand-solders (hot air/hot plate). DNP in JLC BOM/CPL. Variant must include GNSS.")
    # VBAT_MODEM bulk + decoupling [DS]
    d.C("100u/6.3V", "VBAT_MODEM", "GND", fp="Capacitor_Tantalum_SMD:CP_EIA-3528-21_Kemet-B", lcsc="C156457", mpn="T520B107M006ATE070")
    d.C("100u/6.3V", "VBAT_MODEM", "GND", fp="Capacitor_Tantalum_SMD:CP_EIA-3528-21_Kemet-B", lcsc="C156457", mpn="T520B107M006ATE070")
    d.C("22u", "VBAT_MODEM", "GND", fp=C0603)
    d.C("1u", "VBAT_MODEM", "GND")
    d.C("100n", "VBAT_MODEM", "GND")
    d.C("33p", "VBAT_MODEM", "GND")
    d.C("10p", "VBAT_MODEM", "GND")
    d.add("D4", "Device:D_TVS", "ESD56301D05", "bindu:D_DFN1610-2L", {"1": "GND", "2": "VBAT_MODEM"},
          lcsc="C2939837", mpn="ESD56301D05-2/TR")
    # PWRKEY: 2N7002, no cap > 10 pF on PWRKEY
    d.add("Q4", "Transistor_FET:2N7002", "2N7002", "Package_TO_SOT_SMD:SOT-23",
          {"1": "MODEM_PWRKEY", "2": "GND", "3": "MDM_PWRKEY"}, lcsc="C8545")
    d.R("100k", "MODEM_PWRKEY", "GND")
    # UART level shift 1.8 V <-> 3.3 V
    d.add("U14", "Logic_LevelTranslator:TXS0104EPW", "TXS0104EPWR", "Package_SO:TSSOP-14_4.4x5mm_P0.65mm",
          {"1": "VDD_EXT", "2": "MDM_RXD", "3": "MDM_TXD", "4": "MDM_DTR", "5": "MDM_RI", "7": "GND", "8": "VDD_EXT",
           "10": "MODEM_RI", "11": "MODEM_DTR", "12": "LTE_RX", "13": "LTE_TX", "14": "3V3"}, lcsc="C44955")
    d.C("100n", "VDD_EXT", "GND")
    d.C("100n", "3V3", "GND")
    # GNSS solution 1 [DS]
    d.R("10k", "MDM_MKIN3", "GNSS_PWRCTL")
    d.R("1k", "GNSS_TXD", "MDM_U3_RXD")
    d.R("1k", "MDM_U3_TXD", "GNSS_RXD")
    d.R("1k", "3V3", "GNSS_VBKP")
    d.C("1u", "GNSS_VBKP", "GND")
    d.C("100n", "VDD_EXT", "GND")
    # SIM
    d.add("J2", "bindu:NanoSIM_6P", "NANO SIM TL6P H1.35", "bindu:SIM-SMD_NANO-SIM-TL6P-H1.35",
          {"1": "SIM_VDD", "2": "SIM_RST", "3": "SIM_CLK", "7": "SIM_DATA", "6": None, "5": "GND", "8": "GND", "9": "GND"},
          lcsc="C7529385")
    d.R("22", "SIM_DATA_M", "SIM_DATA")
    d.R("22", "SIM_CLK_M", "SIM_CLK")
    d.R("22", "SIM_RST_M", "SIM_RST")
    d.C("220n", "SIM_VDD", "GND")
    for ref, net in (("D7", "SIM_DATA"), ("D8", "SIM_CLK"), ("D9", "SIM_RST")):
        d.add(ref, "Device:D_TVS", "PESD5V0F1BL", "Diode_SMD:D_SOD-882", {"1": "GND", "2": net},
              lcsc="C45961", mpn="PESD5V0F1BL,315")
    # RF: LTE feed (pi: shunt DNP, series 0R, shunt DNP + TVS)
    d.C("DNP", "RF_ANT", "GND", dnp=True, lcsc="")
    d.R("0", "RF_ANT", "RF_ANT_U")
    d.C("DNP", "RF_ANT_U", "GND", dnp=True, lcsc="")
    d.add("D5", "Device:D_TVS", "LXES15AAA1-153", "Diode_SMD:D_0402_1005Metric", {"1": "GND", "2": "RF_ANT_U"},
          lcsc="C5210978", mpn="LXES15AAA1-153")
    d.add("J3", "Connector:Conn_Coaxial", "U.FL LTE", "Connector_Coaxial:U.FL_Hirose_U.FL-R-SMT-1_Vertical",
          {"1": "RF_ANT_U", "2": "GND"}, lcsc="C88374", mpn="U.FL-R-SMT-1(80)")
    # RF: GNSS feed (100 pF DC block, 47 nH bias from VDD_AUX DNP for passive antenna)
    d.C("DNP", "GNSS_ANT", "GND", dnp=True, lcsc="")
    d.C("100p", "GNSS_ANT", "GNSS_ANT_U")
    d.C("DNP", "GNSS_ANT_U", "GND", dnp=True, lcsc="")
    d.add("L4", "Device:L_Small", "47nH", "Inductor_SMD:L_0402_1005Metric", {"1": "VDD_AUX", "2": "GNSS_ANT_U"},
          lcsc="C97998", dnp=True, mpn="LQG15HS47NJ02D", note="active GNSS antenna bias only; DNP for passive antenna")
    d.add("D6", "Device:D_TVS", "LXES15AAA1-153", "Diode_SMD:D_0402_1005Metric", {"1": "GND", "2": "GNSS_ANT_U"},
          lcsc="C5210978", mpn="LXES15AAA1-153")
    d.add("J4", "Connector:Conn_Coaxial", "U.FL GNSS", "Connector_Coaxial:U.FL_Hirose_U.FL-R-SMT-1_Vertical",
          {"1": "GNSS_ANT_U", "2": "GND"}, lcsc="C88374", mpn="U.FL-R-SMT-1(80)")
    # test pads [DS note: USB_BOOT, VDD_EXT, debug UART, USB for FW update] + voice pins (§12)
    for n in ("MDM_USB_BOOT", "VDD_EXT", "MDM_DBG_TXD", "MDM_DBG_RXD", "MDM_VBUS", "MDM_USB_DP", "MDM_USB_DM",
              "MDM_RESET", "MDM_STATUS", "MDM_NETLIGHT", "MDM_EAR_P", "MDM_EAR_N", "MDM_MIC_P", "MDM_MIC_N", "MDM_PWRKEY"):
        d.TP(n)

    # ---------------- display ----------------
    o = S["display"] = Sheet("display", "Display: SSD1327 FPC (SPI), 15 V boost")
    panel = {"1": "GND", "2": "OLED_VCC", "3": "OLED_VCOMH", "4": None, "5": "3V3", "6": "OLED_VDD", "7": "GND",
             "8": "GND", "9": "GND", "10": "OLED_IREF", "11": "OLED_CS", "12": "OLED_RES", "13": "OLED_DC", "14": "GND",
             "15": "GND", "16": "OLED_SCLK", "17": "OLED_MOSI", "18": None, "19": "GND", "20": "GND", "21": "GND",
             "22": "GND", "23": "GND", "24": "OLED_VCC", "25": "GND", "26": "GND", "27": "GND"}
    o.add("J6", "bindu:SSD1327_FPC25", "OLED FPC 25P 0.5mm", "bindu:FPC-SMD_HDGC_0.5K-DX-25PWB", panel,
          lcsc="C2911850", mpn="0.5K-DX-25PWB",
          note="Panel/extension FPC pitch + pin order must be verified on the bought panel (PLAN R6)")
    o.C("4.7u/25V", "OLED_VCOMH", "GND", fp=C0805)
    o.C("2.2u", "OLED_VDD", "GND")
    o.C("1u", "3V3", "GND")
    o.R("910k", "OLED_IREF", "GND")
    o.R("0", "OLED_CS", "GND")
    o.R("10k", "OLED_RES", "GND")
    o.add("U7", "Regulator_Switching:TPS61040DBV", "TPS61040DBVR", "Package_TO_SOT_SMD:SOT-23-5",
          {"1": "OLED_SW", "2": "GND", "3": "OLED_FB", "4": "OLED_VCC_EN", "5": "VSYS"}, lcsc="C7722")
    o.add("L3", "Device:L_Small", "6.8µH", "Inductor_SMD:L_Sunlord_SWPA3015S", {"1": "VSYS", "2": "OLED_SW"},
          lcsc="C36403", mpn="SWPA3015S6R8MT")
    o.add("D11", "Device:D_Schottky", "B5819W", "Diode_SMD:D_SOD-123", {"1": "OLED_VCC", "2": "OLED_SW"}, lcsc="C8598")
    o.R("2.2M", "OLED_VCC", "OLED_FB")       # 1.233 V * (1 + 2.2M/200k) = 14.8 V
    o.R("200k", "OLED_FB", "GND")
    o.C("22p", "OLED_VCC", "OLED_FB")
    o.R("100k", "OLED_VCC_EN", "GND")
    o.C("10u", "VSYS", "GND", fp=C0603)
    o.C("4.7u/25V", "OLED_VCC", "GND", fp=C0805)
    o.C("4.7u/25V", "OLED_VCC", "GND", fp=C0805)

    # ---------------- audio ----------------
    a = S["audio"] = Sheet("audio", "Audio: I2S mic, MAX98357A amp, buzzer")
    a.add("U10", "Sensor_Audio:ICS-43434", "ICS-43434", "Sensor_Audio:InvenSense_ICS-43434-6_3.5x2.65mm",
          {"1": "I2S_WS", "2": "GND", "3": "GND", "4": "I2S_BCLK", "5": "3V3", "6": "I2S_MIC_SD"}, lcsc="C5656610",
          note="bottom port over 0.8 mm PCB hole")
    a.C("100n", "3V3", "GND")
    a.add("U9", "Audio:MAX98357A", "MAX98357AETE+T", "Package_DFN_QFN:TQFN-16-1EP_3x3mm_P0.5mm_EP1.23x1.23mm",
          {"1": "I2S_AMP_DIN", "2": "VSYS", "3": "GND", "4": "AMP_SDM", "7": "VSYS", "8": "VSYS", "9": "SPK_P",
           "10": "SPK_N", "11": "GND", "14": "I2S_WS", "15": "GND", "16": "I2S_BCLK", "17": "GND"}, lcsc="C910544",
          note="GAIN_SLOT to VDD = 6 dB")
    a.R("1M", "AMP_SD", "AMP_SDM")
    a.C("10u", "VSYS", "GND", fp=C0603)
    a.C("100n", "VSYS", "GND")
    a.add("LS1", "Device:Speaker", "1511 8Ω 1W", PADS2, {"1": "SPK_P", "2": "SPK_N"}, dnp=True,
          note="HAND: 1511 box speaker wired to pads")
    a.add("BZ1", "Device:Buzzer", "MLT-5020", "bindu:Buzzer_SMD_MLT-5020_5x5mm", {"1": "3V3", "2": "BUZ_DRV"},
          lcsc="C94598", note="4 kHz resonant (rated 2-4 V, so fed from 3V3): set BUZZER_TONE_HZ=4000")
    a.add("D10", "Diode:1N4148W", "1N4148W", "Diode_SMD:D_SOD-123", {"1": "3V3", "2": "BUZ_DRV"}, lcsc="C81598")
    a.add("Q3", "Transistor_FET:2N7002", "2N7002", "Package_TO_SOT_SMD:SOT-23",
          {"1": "BUZ_G", "2": "GND", "3": "BUZ_DRV"}, lcsc="C8545")
    a.R("100", "BUZZER", "BUZ_G")
    a.R("100k", "BUZ_G", "GND")

    # ---------------- sensors ----------------
    s = S["sensors"] = Sheet("sensors", "Sensors: IMU, ToF, strap Hall/reed, MAX30102")
    s.R("4.7k", "3V3", "I2C_SDA")
    s.R("4.7k", "3V3", "I2C_SCL")
    s.add("U12", "Sensor_Motion:MPU-6050", "MPU-6050", "Sensor_Motion:InvenSense_QFN-24_4x4mm_P0.5mm",
          {"1": "GND", "6": None, "7": None, "8": "3V3", "9": "GND", "10": "IMU_REGOUT", "11": "GND", "12": "IMU_INT",
           "13": "3V3", "18": "GND", "20": "IMU_CPOUT", "23": "I2C_SCL", "24": "I2C_SDA"}, lcsc="C24112",
          note="I2C 0x68 (AD0=GND)")
    s.C("100n", "IMU_REGOUT", "GND")
    s.C("2.2n", "IMU_CPOUT", "GND")
    s.C("100n", "3V3", "GND")
    s.add("U13", "Sensor_Distance:VL53L1CXV0FY1", "VL53L1CXV0FY/1", "Sensor_Distance:ST_VL53L1x",
          {"1": "3V3", "2": "GND", "3": "GND", "4": "GND", "5": "TOF_XSHUT", "6": "GND", "7": "TOF_GPIO1", "9": "I2C_SDA",
           "10": "I2C_SCL", "11": "3V3", "12": "GND"}, lcsc="C190004",
          note="faces out of the top case edge (PLAN 12.5): mount at board edge / right-angle tab in layout")
    s.R("10k", "3V3", "TOF_XSHUT")
    s.C("100n", "3V3", "GND")
    s.C("4.7u", "3V3", "GND")
    s.TP("TOF_GPIO1")
    s.add("U15", "bindu:DRV5032", "DRV5032FADBZR", "Package_TO_SOT_SMD:SOT-23", {"1": "3V3", "2": "STRAP_HALL", "3": "GND"},
          lcsc="C140921", note="push-pull: fit U15 OR SW5, not both")
    s.C("100n", "3V3", "GND")
    s.add("SW5", "Switch:SW_Reed", "Reed (strap)", PADS2, {"1": "STRAP_HALL", "2": "GND"}, dnp=True,
          note="strap reed input kept (PLAN 12.5) as hand-fit alternative to U15")
    s.add("U8", "Regulator_Linear:XC6206PxxxMR", "XC6206P182MR", "Package_TO_SOT_SMD:SOT-23-3",
          {"1": "GND", "2": "1V8", "3": "3V3"}, lcsc="C21659")
    s.C("1u", "3V3", "GND")
    s.C("1u", "1V8", "GND")
    s.add("U17", "Sensor:MAX30102", "MAX30102EFD+T", "OptoDevice:Maxim_OLGA-14_3.3x5.6mm_P0.8mm",
          {"2": "I2C_SCL", "3": "I2C_SDA", "4": "GND", "9": "3V3", "10": "3V3", "11": "1V8", "12": "GND", "13": "PPG_INT"},
          lcsc="C6454833", note="PCB bottom (skin side) under the window, PLAN 12.1; I2C 0x57")
    s.C("100n", "1V8", "GND")
    s.C("10u", "3V3", "GND", fp=C0603)
    s.TP("PPG_INT")

    # ---------------- haptics ----------------
    h = S["haptics"] = Sheet("haptics", "Haptics: DRV2605L + 0827 coin ERM")
    h.add("U11", "Driver:DRV2605LDGS", "DRV2605LDGSR", "Package_SO:TSSOP-10_3x3mm_P0.5mm",
          {"1": "DRV_REG", "2": "I2C_SCL", "3": "I2C_SDA", "4": "GND", "5": "3V3", "6": "VSYS", "7": "ERM_P", "8": "GND",
           "9": "ERM_N", "10": "VSYS"}, lcsc="C527464", note="I2C 0x5A, EN=3V3, IN/TRIG=GND, ERM library 1")
    h.C("1u", "DRV_REG", "GND")
    h.C("1u", "VSYS", "GND")
    h.C("100n", "VSYS", "GND")
    h.add("M1", "Motor:Motor_DC", "ERM 0827", PADS2, {"1": "ERM_P", "2": "ERM_N"}, dnp=True,
          note="HAND: 8 mm coin ERM wired to pads")

    # ---------------- ui / usb ----------------
    x = S["ui_usb"] = Sheet("ui_usb", "UI + USB: USB-C, ESD, buttons, LEDs")
    x.add("J1", "Connector:USB_C_Receptacle_USB2.0_16P", "USB-C 16P", "Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12",
          {"A1": "GND", "A4": "VBUS", "A5": "USB_CC1", "A6": "USB_DP", "A7": "USB_DN", "A8": None, "A9": "VBUS",
           "B1": "GND", "B4": "VBUS", "B5": "USB_CC2", "B6": "USB_DP", "B7": "USB_DN", "B8": None, "B9": "VBUS",
           "SH": "GND", "A12": "GND", "B12": "GND"}, lcsc="C165948", mpn="TYPE-C-31-M-12",
          note="check mid-mount height vs case (PLAN BOM J1)")
    x.R("5.1k", "USB_CC1", "GND")
    x.R("5.1k", "USB_CC2", "GND")
    x.add("U16", "Power_Protection:USBLC6-2SC6", "USBLC6-2SC6", "Package_TO_SOT_SMD:SOT-23-6",
          {"1": "USB_DP", "2": "GND", "3": "USB_DN", "4": "USB_DN", "5": "VBUS", "6": "USB_DP"}, lcsc="C7519")
    sw = "bindu:SW-SMD_XKB_TS-1088R_4x3mm"
    x.add("SW1", "Switch:SW_Push", "SOS", sw, {"1": "BTN_SOS_RAW", "2": "GND"}, lcsc="C455280", mpn="TS-1088R-02026")
    x.R("10k", "3V3", "BTN_SOS_RAW")
    x.R("1k", "BTN_SOS_RAW", "BTN_SOS")
    x.C("100n", "BTN_SOS", "GND")
    x.add("SW2", "Switch:SW_Push", "CALL", sw, {"1": "BTN_CALL", "2": "GND"}, lcsc="C455280", mpn="TS-1088R-02026")
    x.R("10k", "3V3", "BTN_CALL")
    x.add("SW3", "Switch:SW_Push", "PWR", sw, {"1": "VSYS", "2": "PWR_BTN_NODE"}, lcsc="C455280", mpn="TS-1088R-02026")
    x.add("SW4", "Switch:SW_Push", "CANCEL", sw, {"1": "BTN_CANCEL", "2": "GND"}, lcsc="C455280", mpn="TS-1088R-02026")
    x.R("10k", "3V3", "BTN_CANCEL")
    x.add("LED1", "Device:LED_Small", "Red CHG", "LED_SMD:LED_0603_1608Metric", {"1": "CHG_STAT", "2": "CHG_LED_A"},
          lcsc="C2286", mpn="KT-0603R")
    x.R("1k", "VBUS", "CHG_LED_A")
    x.add("LED2", "Device:LED_Small", "Green 3V3 (debug)", "LED_SMD:LED_0603_1608Metric", {"1": "GND", "2": "LED2_A"},
          lcsc="C2986059", mpn="19-217/GHC-YR1S2/6T", dnp=True, note="debug only (no GPIO left): 3V3 indicator, DNP")
    x.R("1k", "3V3", "LED2_A", dnp=True)
    return S

# ----------------------------------------------------------------------------
# Reference assignment
# ----------------------------------------------------------------------------
def assign_refs(S):
    used = set()
    for sh in S.values():
        for p in sh.parts:
            if not p.ref.endswith("?"):
                assert p.ref not in used, p.ref
                used.add(p.ref)
    cnt = defaultdict(int)
    for sh in S.values():
        for p in sh.parts:
            if p.ref.endswith("?"):
                pre = p.ref[:-1]
                while True:
                    cnt[pre] += 1
                    r = "%s%d" % (pre, cnt[pre])
                    if r not in used:
                        break
                p.ref = r
                used.add(r)

# ----------------------------------------------------------------------------
# Schematic writer
# ----------------------------------------------------------------------------
def eff(size=1.27, hide=False, justify=None):
    e = [Sym("effects"), [Sym("font"), [Sym("size"), size, size]]]
    if justify:
        e.append([Sym("justify")] + [Sym(j) for j in justify.split()])
    if hide:
        e.append(Sym("hide"))
    return e

def prop(name, val, x, y, hide=False, justify=None, ang=0):
    r = [Sym("property"), name, val, [Sym("at"), x, y, ang]]
    if hide:
        r.append([Sym("hide"), Sym("yes")])
    r.append(eff(justify=justify))
    return r

def snap(v, g=G):
    return round(v / g) * g

def label_len(net):
    return len(net) * 1.05 + 3.0

PAPERS = [("A4", 297, 210), ("A3", 420, 297), ("A2", 594, 420), ("A1", 841, 594), ("A0", 1189, 841)]

class Writer:
    def __init__(self, S, global_nets):
        self.S = S
        self.global_nets = global_nets
        self.libsyms = {}

    def libsym(self, lib_id):
        if lib_id not in self.libsyms:
            lib, name = lib_id.split(":")
            self.libsyms[lib_id] = get_symbol(lib, name, KDIR)
        return self.libsyms[lib_id]

    def sheet_items(self, sh, sheet_uuid, flags):
        """Return (items, lib_ids, paper)."""
        cells = []  # (part-or-flag, w, h, ox, oy) ox/oy = symbol origin offset inside cell
        for p in sh.parts:
            sym = self.libsym(p.lib_id)
            pl = sym_pins(sym)
            nets = p.nets
            xs = [0.0]; ys = [0.0]
            lpad = rpad = tpad = bpad = 0.0
            seen = {}
            for (unit, num, name, typ, px, py, ang, ln) in pl:
                xs += [px, px + ln * math.cos(math.radians(ang))]
                ys += [py, py + ln * math.sin(math.radians(ang))]
                if typ == "no_connect":
                    continue
                if num not in nets:
                    raise SystemExit("%s (%s): pin %s (%s) not assigned" % (p.ref, p.lib_id, num, name))
                net = nets[num]
                key = (px, py)
                if key in seen and seen[key] != net:
                    raise SystemExit("%s: stacked pins at %s with different nets" % (p.ref, key))
                seen[key] = net
                L = label_len(net) if net and net != "GND" else 6.0
                if ang == 0: lpad = max(lpad, L)
                elif ang == 180: rpad = max(rpad, L)
                elif ang == 90: bpad = max(bpad, L)
                else: tpad = max(tpad, L)
            extra = set(nets) - set(x[1] for x in pl)
            if extra:
                raise SystemExit("%s: unknown pins %s" % (p.ref, extra))
            # also check that body graphics are inside (approx via pins); add body margin
            minx, maxx = min(xs) - 2.54, max(xs) + 2.54
            miny, maxy = min(ys) - 2.54, max(ys) + 2.54
            if rpad == 0:   # ref/value printed on the right
                rpad = max(len(p.ref), len(p.value)) * 1.3 + 2
            w = (maxx - minx) + lpad + rpad + 6
            h = (maxy - miny) + tpad + bpad + 10
            ox = lpad - minx + 3
            oy = tpad + maxy + 6   # symbol y up -> sheet y down
            cells.append((p, w, h, ox, oy))
        for net in flags:
            cells.append((("FLAG", net), 20 + label_len(net), 14, 4 + label_len(net), 10))
        area = sum(c[1] * c[2] for c in cells) * 1.5
        maxw = max(c[1] for c in cells)
        for paper, PW, PH in PAPERS:
            if PW * PH * 0.72 >= area and PW - 30 >= maxw:
                pos = self.pack(cells, PW, PH)
                if pos:
                    break
        else:
            raise SystemExit("sheet %s too big" % sh.name)
        items = []
        lib_ids = set()
        for (c, (cx, cy)) in zip(cells, pos):
            obj, w, h, ox, oy = c
            X = snap(cx + ox); Y = snap(cy + oy)
            if isinstance(obj, tuple):
                items += self.place_flag(obj[1], X, Y, sh, sheet_uuid)
                lib_ids.add("power:PWR_FLAG")
                if obj[1] == "GND":
                    lib_ids.add("power:GND")
            else:
                its, ids = self.place_part(obj, X, Y, sh, sheet_uuid)
                items += its
                lib_ids |= ids
        return items, lib_ids, paper, PW, PH

    def pack(self, cells, PW, PH):
        x0, y0 = 15.0, 20.0
        x, y, rowh = x0, y0, 0
        pos = []
        for (_, w, h, _, _) in cells:
            if x + w > PW - 15:
                x = x0; y += rowh; rowh = 0
            pos.append((x, y))
            x += w; rowh = max(rowh, h)
        if y + rowh > PH - 45:
            return None
        return pos

    def label(self, net, x, y, ang, sh):
        if net in self.global_nets:
            just = "left" if ang in (0, 90) else "right"
            return [Sym("global_label"), net, [Sym("shape"), Sym("passive")], [Sym("at"), x, y, ang],
                    [Sym("fields_autoplaced"), Sym("yes")], eff(justify=just), [Sym("uuid"), uid()],
                    prop("Intersheetrefs", "${INTERSHEET_REFS}", x, y, hide=True)]
        just = "left bottom" if ang in (0, 90) else "right bottom"
        return [Sym("label"), net, [Sym("at"), x, y, ang], eff(justify=just), [Sym("uuid"), uid()]]

    def power_sym(self, lib_id, ref, val, x, y, rot, sh, sheet_uuid):
        sym = self.libsym(lib_id)
        u = uid()
        node = [Sym("symbol"), [Sym("lib_id"), lib_id], [Sym("at"), x, y, rot], [Sym("unit"), 1],
                [Sym("exclude_from_sim"), Sym("no")], [Sym("in_bom"), Sym("yes")], [Sym("on_board"), Sym("yes")],
                [Sym("dnp"), Sym("no")], [Sym("uuid"), u],
                prop("Reference", ref, x, y + 6, hide=True), prop("Value", val, x, y + 3.8 if rot == 0 else y - 3.8),
                prop("Footprint", "", x, y, hide=True), prop("Datasheet", "", x, y, hide=True),
                [Sym("pin"), "1", [Sym("uuid"), uid()]],
                [Sym("instances"), [Sym("project"), PROJECT, [Sym("path"), "/%s/%s" % (ROOT_UUID, sh.uuid),
                                                               [Sym("reference"), ref], [Sym("unit"), 1]]]]]
        return node

    def place_flag(self, net, X, Y, sh, sheet_uuid):
        self.pwr_n += 1
        items = [self.power_sym("power:PWR_FLAG", "#FLG%03d" % self.pwr_n, "PWR_FLAG", X, Y, 0, sh, sheet_uuid)]
        if net == "GND":
            self.pwr_n += 1
            items.append(self.power_sym("power:GND", "#PWR%03d" % self.pwr_n, "GND", X, Y, 0, sh, sheet_uuid))
        else:
            items.append(self.label(net, X, Y, 180, sh))
        return items

    def place_part(self, p, X, Y, sh, sheet_uuid):
        sym = self.libsym(p.lib_id)
        items = []
        u = uid()
        lib_ids = {p.lib_id}
        props = OrderedDict()
        for pr in findall(sym, "property"):
            props[pr[1]] = pr[2]
        pl = sym_pins(sym)
        ys = [py for (_, _, _, _, px, py, a, l) in pl] + [0]
        top = Y - max(ys) - 3.81
        bot = Y - min(ys) + 3.81
        node = [Sym("symbol"), [Sym("lib_id"), p.lib_id], [Sym("at"), X, Y, 0], [Sym("unit"), 1],
                [Sym("exclude_from_sim"), Sym("no")], [Sym("in_bom"), Sym("yes" if p.in_bom else "no")],
                [Sym("on_board"), Sym("yes")], [Sym("dnp"), Sym("yes" if p.dnp else "no")], [Sym("uuid"), u]]
        xs = [px for (_, _, _, _, px, py, a, l) in pl] + [0]
        if not any(int(a) % 360 == 180 for (_, _, _, _, px, py, a, l) in pl):
            rx = X + max(xs) + 1.27
            node.append(prop("Reference", p.ref, rx, Y - 1.27, justify="left"))
            node.append(prop("Value", p.value, rx, Y + 1.27, justify="left"))
        else:
            node.append(prop("Reference", p.ref, X + 2.54, top, justify="left"))
            node.append(prop("Value", p.value, X + 2.54, bot, justify="left"))
        node.append(prop("Footprint", p.fp, X, Y, hide=True))
        node.append(prop("Datasheet", props.get("Datasheet", "") or "", X, Y, hide=True))
        node.append(prop("Description", props.get("Description", "") or "", X, Y, hide=True))
        node.append(prop("LCSC", p.lcsc, X, Y, hide=True))
        node.append(prop("MPN", p.mpn or (p.value if p.lcsc and not p.lib_id.startswith("Device:") else ""), X, Y, hide=True))
        if p.dnp:
            node.append(prop("JLC", "DNP - not assembled by JLC" + ("; HAND" if "HAND" in p.note else ""), X, Y, hide=True))
        if p.note:
            node.append(prop("Notes", p.note, X, Y, hide=True))
        for num in sorted(set(x[1] for x in pl), key=lambda s: (len(s), s)):
            node.append([Sym("pin"), num, [Sym("uuid"), uid()]])
        node.append([Sym("instances"), [Sym("project"), PROJECT, [Sym("path"), "/%s/%s" % (ROOT_UUID, sh.uuid),
                                                                  [Sym("reference"), p.ref], [Sym("unit"), 1]]]])
        items.append(node)
        done = set()
        for (unit, num, name, typ, px, py, ang, ln) in pl:
            if typ == "no_connect":
                continue
            ex, ey = X + px, Y - py
            key = (round(ex, 3), round(ey, 3))
            if key in done:
                continue
            done.add(key)
            net = p.nets[num]
            if net is None:
                items.append([Sym("no_connect"), [Sym("at"), ex, ey], [Sym("uuid"), uid()]])
                continue
            lang = {0: 180, 180: 0, 90: 270, 270: 90}[int(ang) % 360]
            if net == "GND":
                rot = {180: 270, 0: 90, 270: 0, 90: 180}[lang]
                self.pwr_n += 1
                items.append(self.power_sym("power:GND", "#PWR%03d" % self.pwr_n, "GND", ex, ey, rot, sh, sheet_uuid))
                lib_ids.add("power:GND")
            else:
                items.append(self.label(net, ex, ey, lang, sh))
            self.pin_nets.append((sh.name, p.ref, num, name, typ, net))
        return items, lib_ids

    def write_sheet(self, sh, page, flags):
        sh.uuid = uid("sheet/" + sh.name)
        items, lib_ids, paper, PW, PH = self.sheet_items(sh, sh.uuid, flags)
        doc = [Sym("kicad_sch"), [Sym("version"), 20260306], [Sym("generator"), "eeschema"],
               [Sym("generator_version"), "10.0"], [Sym("uuid"), sh.uuid], [Sym("paper"), paper],
               [Sym("title_block"), [Sym("title"), sh.title], [Sym("date"), "2026-12-14"], [Sym("rev"), "0.1"],
                [Sym("company"), "HealthBuddy / Bindu"], [Sym("comment"), 1, "Generated by hardware/bindu-watch/tools/gen_sch.py - edit the script, not this file"],
                [Sym("comment"), 2, "Net names per PLAN.md section 3; PLAN.md section 12 decisions applied"]]]
        doc.append([Sym("lib_symbols")] + [self.libsym(i) for i in sorted(lib_ids)])
        y = PH - 38
        for t in sh.notes:
            doc.append([Sym("text"), t, [Sym("exclude_from_sim"), Sym("no")], [Sym("at"), 15, y, 0],
                        eff(size=1.5, justify="left bottom"), [Sym("uuid"), uid()]])
            y += 3
        doc += items
        with open(os.path.join(KDIR, sh.name + ".kicad_sch"), "w", encoding="utf-8") as fh:
            fh.write(dump(doc) + "\n")

    def write_root(self, notes):
        doc = [Sym("kicad_sch"), [Sym("version"), 20260306], [Sym("generator"), "eeschema"],
               [Sym("generator_version"), "10.0"], [Sym("uuid"), ROOT_UUID], [Sym("paper"), "A3"],
               [Sym("title_block"), [Sym("title"), "Bindu watch v0.1 - root"], [Sym("date"), "2026-12-14"],
                [Sym("rev"), "0.1"], [Sym("company"), "HealthBuddy / Bindu"],
                [Sym("comment"), 1, "Generated by hardware/bindu-watch/tools/gen_sch.py"]],
               [Sym("lib_symbols")]]
        x, y = 25.4, 40.64
        for i, sh in enumerate(self.S.values()):
            w, h = 60.96, 20.32
            doc.append([Sym("sheet"), [Sym("at"), x, y], [Sym("size"), w, h],
                        [Sym("exclude_from_sim"), Sym("no")], [Sym("in_bom"), Sym("yes")], [Sym("on_board"), Sym("yes")],
                        [Sym("dnp"), Sym("no")], [Sym("fields_autoplaced"), Sym("yes")],
                        [Sym("stroke"), [Sym("width"), 0.1524], [Sym("type"), Sym("solid")]],
                        [Sym("fill"), [Sym("color"), 0, 0, 0, 0.0]], [Sym("uuid"), sh.uuid],
                        [Sym("property"), "Sheetname", sh.name, [Sym("at"), x, y - 0.7116, 0], eff(justify="left bottom")],
                        [Sym("property"), "Sheetfile", sh.name + ".kicad_sch", [Sym("at"), x, y + h + 0.5884, 0], eff(justify="left top")],
                        [Sym("instances"), [Sym("project"), PROJECT, [Sym("path"), "/" + ROOT_UUID, [Sym("page"), str(i + 2)]]]]])
            doc.append([Sym("text"), sh.title, [Sym("exclude_from_sim"), Sym("no")], [Sym("at"), x + w + 5.08, y + 10.16, 0],
                        eff(size=1.5, justify="left bottom"), [Sym("uuid"), uid()]])
            y += 27.94
            if y > 250:
                y = 40.64; x += 190
        ty = 30.48
        doc.append([Sym("text"), "\n".join(notes), [Sym("exclude_from_sim"), Sym("no")], [Sym("at"), 220, ty, 0],
                    eff(size=1.27, justify="left top"), [Sym("uuid"), uid()]])
        doc.append([Sym("sheet_instances"), [Sym("path"), "/", [Sym("page"), "1"]]])
        with open(os.path.join(KDIR, PROJECT + ".kicad_sch"), "w", encoding="utf-8") as fh:
            fh.write(dump(doc) + "\n")

ROOT_NOTES = [
    "BINDU WATCH v0.1 - schematic (PLAN.md task 1)",
    "Stack (PLAN 12.1): OLED -> 502535 battery -> PCB; MAX30102 on PCB bottom (skin side).",
    "U2 A7672S-MANS: DNP for JLC (user hand-reflows); footprint from DS Fig.6/8.",
    "Haptics: ERM (DRV2605L lib 1). ToF faces out of top edge. Strap: Hall U15 + reed SW5 (DNP alt).",
    "Modem voice pins (EAR/MIC) and modem USB/debug go to test pads only.",
    "LCSC field = JLC part number (checked against JLC parts API 14 Dec 2026).",
    "Parts with JLC field 'DNP' or Notes 'HAND' are not assembled by JLC.",
    "Deviations: buzzer on 3V3 (MLT-5020 rated 2-4 V, 4 kHz);",
    "  3V8 bleeder Q7/Q8 added (TPS63802 has no active discharge);",
    "  LED2 = DNP 3V3 indicator (no spare GPIO).",
]

def main():
    S = build()
    assign_refs(S)
    # global nets = used on >1 sheet
    where = defaultdict(set)
    for sh in S.values():
        for p in sh.parts:
            for n in p.nets.values():
                if n:
                    where[n].add(sh.name)
    global_nets = {n for n, s in where.items() if len(s) > 1}
    w = Writer(S, global_nets)
    w.pwr_n = 0
    w.pin_nets = []
    # Pass 1: dry run to collect pin types per net -> PWR_FLAG placement
    for sh in S.values():
        sh.uuid = uid("sheet/" + sh.name)
    nettypes = defaultdict(set)
    first_sheet = {}
    for sh in S.values():
        for p in sh.parts:
            for (unit, num, name, typ, px, py, ang, ln) in sym_pins(w.libsym(p.lib_id)):
                n = p.nets.get(num)
                if n:
                    nettypes[n].add(typ)
                    first_sheet.setdefault(n, sh.name)
    flags = defaultdict(list)
    for n, t in nettypes.items():
        if "power_in" in t and "power_out" not in t:
            flags[first_sheet[n]].append(n)
    for i, sh in enumerate(S.values()):
        w.write_sheet(sh, i + 2, sorted(flags[sh.name]))
    w.write_root(ROOT_NOTES)
    # Project lib tables: bindu + every stock library used (so ERC/footprint checks resolve
    # even on a machine without global KiCad lib tables).
    sym_libs = sorted({p.lib_id.split(":")[0] for sh in S.values() for p in sh.parts} | {"power"})
    fp_libs = sorted({p.fp.split(":")[0] for sh in S.values() for p in sh.parts})
    with open(os.path.join(KDIR, "sym-lib-table"), "w") as fh:
        fh.write("(sym_lib_table\n\t(version 7)\n")
        for l in sym_libs:
            uri = "${KIPRJMOD}/bindu.kicad_sym" if l == "bindu" else "${KICAD10_SYMBOL_DIR}/%s.kicad_sym" % l
            fh.write('\t(lib (name "%s") (type "KiCad") (uri "%s") (options "") (descr ""))\n' % (l, uri))
        fh.write(")\n")
    with open(os.path.join(KDIR, "fp-lib-table"), "w") as fh:
        fh.write("(fp_lib_table\n\t(version 7)\n")
        for l in fp_libs:
            uri = "${KIPRJMOD}/bindu.pretty" if l == "bindu" else "${KICAD10_FOOTPRINT_DIR}/%s.pretty" % l
            fh.write('\t(lib (name "%s") (type "KiCad") (uri "%s") (options "") (descr ""))\n' % (l, uri))
        fh.write(")\n")
    # verify every footprint exists
    fpdir = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(sys.executable)))),
                         "share", "kicad", "footprints")
    fpdir = r"C:\Users\Rayudu.Rambabu\AppData\Local\Programs\KiCad\10.0\share\kicad\footprints"
    for sh in S.values():
        for p in sh.parts:
            lib, name = p.fp.split(":")
            d = os.path.join(KDIR, "bindu.pretty") if lib == "bindu" else os.path.join(fpdir, lib + ".pretty")
            assert os.path.exists(os.path.join(d, name + ".kicad_mod")), "missing footprint %s for %s" % (p.fp, p.ref)
    # project file
    pro = os.path.join(KDIR, PROJECT + ".kicad_pro")
    if not os.path.exists(pro):
        with open(pro, "w") as fh:
            fh.write('{\n  "meta": {"filename": "%s.kicad_pro", "version": 3},\n  "sheets": [],\n  "text_variables": {}\n}\n' % PROJECT)
    print("sheets:", ", ".join(S), "| parts:", sum(len(s.parts) for s in S.values()),
          "| global nets:", len(global_nets), "| PWR_FLAG nets:", dict(flags))

if __name__ == "__main__":
    main()
