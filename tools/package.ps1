param(
    [Parameter(Mandatory)][string] $Package,
    [Parameter(Mandatory)][string] $Archive
)
$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath $Archive) { throw 'Archive already exists' }
$root = (Resolve-Path -LiteralPath $Package).Path
$plugin = 'simple-emergency-switch'
$dll = "$plugin/$plugin.dll"
$files = @($dll, "$plugin/data/locale/ja-JP.ini", "$plugin/data/locale/en-US.ini", "$plugin/LICENSE")
$binary = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes((Join-Path $root $dll)))
if (!$binary.Contains('wss://eew.a11v.dev/ws') -or $binary.Contains('127.0.0.1:8787') -or $binary.Contains('SES_TEST_TOKEN')) {
    throw 'Expected the production build only'
}
foreach ($name in @('ja-JP', 'en-US')) {
    $original = Join-Path $PSScriptRoot "../plugin/data/locale/$name.ini"
    if ((Get-FileHash $original).Hash -ne (Get-FileHash (Join-Path $root "$plugin/data/locale/$name.ini")).Hash) {
        throw "Stale locale file: $name"
    }
}
if ((Get-FileHash (Join-Path $PSScriptRoot '../LICENSE')).Hash -ne (Get-FileHash (Join-Path $root "$plugin/LICENSE")).Hash) {
    throw 'License mismatch'
}
$contents = Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object {
    [IO.Path]::GetRelativePath($root, $_.FullName).Replace('\','/')
}
if (Compare-Object $files $contents -CaseSensitive) { throw 'Unexpected package contents' }
[IO.Compression.ZipFile]::CreateFromDirectory($root, [IO.Path]::GetFullPath($Archive))
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Archive))
try {
    if (Compare-Object $files $zip.Entries.FullName -CaseSensitive) { throw 'Unexpected ZIP contents' }
    foreach ($entry in $zip.Entries) {
        $stream = $entry.Open()
        try {
            $digest = (Get-FileHash -InputStream $stream).Hash
            if ($digest -ne (Get-FileHash -LiteralPath (Join-Path $root $entry.FullName)).Hash) {
                throw 'ZIP content mismatch'
            }
        } finally { $stream.Dispose() }
    }
} finally { $zip.Dispose() }
Get-FileHash -LiteralPath $Archive | Format-List Hash
