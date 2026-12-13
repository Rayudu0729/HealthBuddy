param([string]$Port='COM17',[int]$Seconds=1200,[string]$Dir='D:\Bindu\pad-finder',[string]$LogName='pad-finder.log')
$ErrorActionPreference='Stop'
New-Item -ItemType Directory -Force $Dir | Out-Null
$log=Join-Path $Dir $LogName
$stop=Join-Path $Dir 'stop.capture'
$start=Get-Date
$p=[System.IO.Ports.SerialPort]::new($Port,115200)
$p.ReadTimeout=500
try {
    $p.Open()
    while (((Get-Date)-$start).TotalSeconds -lt $Seconds) {
        if ((Test-Path $stop) -and (Get-Item $stop).LastWriteTime -ge $start) { break }
        try { $line=$p.ReadLine().TrimEnd() }
        catch [TimeoutException] { continue }
        $entry='{0:HH:mm:ss.fff} {1}' -f (Get-Date),$line
        Add-Content -LiteralPath $log -Value $entry -Encoding utf8
        $entry
    }
} finally { $p.Dispose() }
