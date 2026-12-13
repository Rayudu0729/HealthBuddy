// Windows helper: loads the ESP-IDF v5.5.6 PowerShell env, then runs idf.py build here.
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const cwd = dirname(fileURLToPath(import.meta.url));
const ps = ". C:\\Espressif\\tools\\Microsoft.v5.5.6.PowerShell_profile.ps1 *>$null; idf.py build; exit $LASTEXITCODE";
const r = spawnSync("pwsh", ["-NoProfile", "-Command", ps], { cwd, stdio: "inherit" });
process.exit(r.status ?? 1);
