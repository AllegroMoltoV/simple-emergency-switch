param([Parameter(Mandatory)][string] $Root, [Parameter(Mandatory)][string] $Archive)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:SES_RUNNER -ne 'github-hosted') {
    throw 'Requires a GitHub-hosted runner'
}
if ((Test-Path -LiteralPath $Root) -or (Get-Process obs64 -ErrorAction SilentlyContinue)) {
    throw 'Expected a fresh runner'
}
$zip = Join-Path $env:RUNNER_TEMP 'obs-33.0.3.zip'
Invoke-WebRequest 'https://github.com/obsproject/obs-studio/releases/download/33.0.3/OBS-Studio-33.0.3-Windows-x64.zip' -OutFile $zip
if ((Get-FileHash $zip).Hash -ne '18a68c325adbda6f6082d5281021a8d1e35a6432842800618e8690b71925c107') {
    throw 'OBS archive checksum mismatch'
}
Expand-Archive -LiteralPath $zip -DestinationPath $Root
New-Item -ItemType File -Path "$Root/portable_mode" | Out-Null
Expand-Archive -LiteralPath $Archive -DestinationPath "$Root/plugins"
$config = "$Root/config/obs-studio"
New-Item -ItemType Directory -Path $config -Force | Out-Null
@"
[General]
EnableAutoUpdates=false
[Locations]
Configuration=../../config
SceneCollections=../../config
Profiles=../../config
PluginManagerSettings=../../config
"@ | Set-Content "$config/global.ini" -Encoding utf8
@"
[General]
FirstRun=true
ConfirmOnExit=false
Language=en-US
"@ | Set-Content "$config/user.ini" -Encoding utf8
