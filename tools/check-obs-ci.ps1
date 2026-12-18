param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][Diagnostics.Process] $Instance)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:SES_RUNNER -ne 'github-hosted' -or
    $Instance.Path -ne [IO.Path]::GetFullPath("$Root/bin/64bit/obs64.exe")) { throw 'Unexpected OBS process' }
$config = "$Root/config/obs-studio"
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        Start-Sleep -Milliseconds 500
        $Instance.Refresh()
        if ($Instance.HasExited) { throw 'Unexpected OBS exit' }
        $started = (Test-Path -LiteralPath "$config/logs" -PathType Container) -and
            (Select-String -Path "$config/logs/*.txt" -SimpleMatch 'Startup complete' -Quiet -ErrorAction SilentlyContinue)
    } until (($started -and $Instance.MainWindowHandle -ne 0) -or [DateTime]::UtcNow -ge $deadline)
    if (!$started) { throw 'OBS did not log startup completion within 60 seconds' }
    if (!$Instance.CloseMainWindow() -or !$Instance.WaitForExit(30000) -or $Instance.ExitCode -ne 0) {
        throw 'OBS shutdown failed'
    }
    $saved = @(Get-ChildItem "$config/basic/scenes" -Filter '*.json')
    if ($saved.Count -ne 1) { throw 'Expected one clean scene collection' }
    $settings = (Get-Content -LiteralPath $saved[0].FullName -Raw | ConvertFrom-Json -AsHashtable).modules['simple-emergency-switch']
    if ($settings.enabled -isnot [bool] -or $settings.enabled -or $settings.target -cne '') {
        throw 'Plugin did not save the disabled initial configuration'
    }
} finally {
    if (!$Instance.HasExited) { $Instance.Kill() }
}
