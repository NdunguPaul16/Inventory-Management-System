# Only the reviewed portable Windows build, never a service or global installation.
param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference = 'Stop'
$expected = '964c49e2798e28d72cf5cc52e044f607d3c84f17278365005512307a3130e70d'
$destination = Join-Path $env:LOCALAPPDATA 'InventoryInc\redis-8.12.2'
Add-Type -AssemblyName System.IO.Compression
$stream = [IO.File]::OpenRead((Resolve-Path -LiteralPath $Archive).Path)
try {
    $digest = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)).Replace('-','')
    if ($digest -ne $expected) { throw 'Unexpected Redis ZIP digest. Nothing installed.' }
    $stream.Position = 0
    $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Read)
    try {
        $entries = @($zip.Entries | Where-Object { $_.Name -match '^(redis-server\.exe|cyg[A-Za-z0-9+._-]+\.dll)$' })
        if ($entries.Count -ne 9) { throw 'Unexpected Redis ZIP contents.' }
        if (Test-Path -LiteralPath $destination) { throw 'Existing Inventory Redis directory preserved. Verify it with dev:check.' }
        [void][IO.Directory]::CreateDirectory($destination)
        foreach ($entry in $entries) {
            $file = [IO.File]::Open((Join-Path $destination $entry.Name),[IO.FileMode]::CreateNew)
            $source = $entry.Open()
            try { $source.CopyTo($file) } finally { $source.Dispose(); $file.Dispose() }
        }
    } finally { $zip.Dispose() }
} finally { $stream.Dispose() }
Write-Output 'Verified archive and prepared the nine portable Inventory runtime files.'
