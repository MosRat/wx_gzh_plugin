param([Parameter(Mandatory)][ValidatePattern('^[a-p]{32}$')][string]$ExtensionId)
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:LOCALAPPDATA WxDraftAgent
New-Item -ItemType Directory -Force $dir | Out-Null
$key = Join-Path $dir key
if (!(Test-Path -LiteralPath $key)) {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    [IO.File]::WriteAllBytes($key, $bytes)
}
$python = python -c "import sys; print(sys.executable)"
if ($LASTEXITCODE -ne 0) { throw "需要 Python 3.10+" }
$launcher = Join-Path $dir host.cmd
Copy-Item -LiteralPath (Join-Path $PSScriptRoot bridge.py) -Destination $dir -Force
$batch = "@echo off`r`n`"$python`" `"%~dp0bridge.py`" --host`r`n"
[IO.File]::WriteAllText($launcher,$batch,[Text.Encoding]::Default)
$manifest = Join-Path $dir host.json
$data = @{name="local.wechat.editor"; description="WeChat draft editor"; type="stdio"; path=$launcher; allowed_origins=@("chrome-extension://$ExtensionId/")}
[IO.File]::WriteAllText($manifest,($data | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
$reg = "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\local.wechat.editor"
New-Item -Force $reg | Out-Null
Set-Item $reg -Value $manifest
Write-Host "已注册当前用户的 Edge 本机宿主。"
