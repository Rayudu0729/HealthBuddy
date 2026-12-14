"""Load KiCad .kicad_sym libraries, flatten 'extends', list pins."""
import copy, os
from sexp import parse, find, findall, Sym

KICAD_SYM_DIR = r"C:\Users\Rayudu.Rambabu\AppData\Local\Programs\KiCad\10.0\share\kicad\symbols"
_cache = {}

def load_lib(path):
    if path not in _cache:
        with open(path, encoding="utf-8") as f:
            tree = parse(f.read())
        _cache[path] = {s[1]: s for s in findall(tree, "symbol")}
    return _cache[path]

def lib_path(lib, local_dir=None):
    if lib == "bindu":
        return os.path.join(local_dir, "bindu.kicad_sym")
    return os.path.join(KICAD_SYM_DIR, lib + ".kicad_sym")

def get_symbol(lib, name, local_dir=None):
    """Return flattened symbol s-expr named 'lib:name' ready for lib_symbols."""
    syms = load_lib(lib_path(lib, local_dir))
    s = copy.deepcopy(syms[name])
    ext = find(s, "extends")
    if ext:
        parent = get_symbol(lib, ext[1], local_dir)
        pname = ext[1]
        # child props override parent props
        child_props = {p[1]: p for p in findall(s, "property")}
        out = [Sym("symbol"), name]
        for item in parent[2:]:
            if isinstance(item, list) and item[0] == "property" and item[1] in child_props:
                out.append(child_props.pop(item[1]))
            elif isinstance(item, list) and item[0] == "symbol":
                sub = copy.deepcopy(item)
                sub[1] = sub[1].replace(pname.split(":")[-1], name, 1)
                out.append(sub)
            else:
                out.append(item)
        for p in child_props.values():
            out.insert(len(out) - len([x for x in out if isinstance(x, list) and x[0] == "symbol"]), p)
        s = out
    s[1] = "%s:%s" % (lib, name)
    return s

def pins(sym):
    """[(unit, number, name, type, x, y, angle, length)]"""
    res = []
    base = sym[1].split(":")[-1]
    for sub in findall(sym, "symbol"):
        parts = sub[1].rsplit("_", 2)
        unit = int(parts[-2])
        for p in findall(sub, "pin"):
            at = find(p, "at")
            nm = find(p, "name")[1]
            num = find(p, "number")[1]
            ln = find(p, "length")
            res.append((unit, num, nm, str(p[1]), float(at[1]), float(at[2]),
                        float(at[3]) if len(at) > 3 else 0.0, float(ln[1]) if ln else 0))
    return res

if __name__ == "__main__":
    import sys
    for a in sys.argv[1:]:
        lib, name = a.split(":")
        s = get_symbol(lib, name, os.path.join(os.path.dirname(__file__), "..", "kicad"))
        fp = [p[2] for p in findall(s, "property") if p[1] == "Footprint"]
        print("==", a, "fp:", fp)
        for p in sorted(pins(s), key=lambda t: (t[0], t[1].zfill(4))):
            print("   u%d %s %s %s" % (p[0], p[1], p[2], p[3]))
