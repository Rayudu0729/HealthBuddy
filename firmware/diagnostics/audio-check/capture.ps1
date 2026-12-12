param([string]$Port="COM17", [int]$Seconds=60, [string]$Name="audio-check")
$dir = "D:\Bindu\audio-check"
New-Item -ItemType Directory -Force $dir | Out-Null
$log = Join-Path $dir "$Name.log"
$end = (Get-Date).AddSeconds($Seconds)
$p = $null
$count = 0
try {
    while ((Get-Date) -lt $end) {
        try {
            if (!$p) {
                $p = [System.IO.Ports.SerialPort]::new($Port,115200)
                $p.ReadTimeout = 500
                $p.Open()
            }
            $line = $p.ReadLine().TrimEnd()
        } catch [TimeoutException] {
            continue
        } catch {
            if ($p) { $p.Dispose() }
            $p = $null
            Start-Sleep -Milliseconds 300
            continue
        }
        $line | Add-Content -LiteralPath $log -Encoding utf8 -ErrorAction Stop
        $line
        $count++
    }
} finally {
    if ($p) { $p.Dispose() }
}
if (!$count) { throw "No serial data from $Port" }
