param([Parameter(Mandatory)][ValidatePattern('^[a-p]{32}$')][string]$ExtensionId, [switch]$RotateKey, [string]$PythonCommand)
$ErrorActionPreference = "Stop"
$probe = "import json, sys; sys.exit(1) if sys.version_info < (3,10) else print(json.dumps(sys._base_executable, ensure_ascii=True))"
if ($PythonCommand) {
    $pythonJson = & $PythonCommand -c $probe
} else {
    if (!(Get-Command uv -ErrorAction SilentlyContinue)) {
        throw "uv is required. Install uv (https://docs.astral.sh/uv/getting-started/installation/) or pass -PythonCommand."
    }
    $pythonJson = uv run --no-project --python ">=3.10" python -c $probe
}
if ($LASTEXITCODE -ne 0 -or !$pythonJson) { throw "Python 3.10 or later (managed by uv) is required." }

$python = $pythonJson | ConvertFrom-Json
$dir = Join-Path $env:LOCALAPPDATA WxDraftAgent
New-Item -ItemType Directory -Force $dir | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
function Set-PrivateAcl([string]$Path, [bool]$Directory) {
    if ($Directory) {
        $acl = New-Object Security.AccessControl.DirectorySecurity
        $inherit = [Security.AccessControl.InheritanceFlags]"ContainerInherit,ObjectInherit"
    } else {
        $acl = New-Object Security.AccessControl.FileSecurity
        $inherit = [Security.AccessControl.InheritanceFlags]::None
    }
    $acl.SetAccessRuleProtection($true, $false)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, "FullControl", $inherit, "None", "Allow")
    $acl.AddAccessRule($rule)
    if ($PSVersionTable.PSEdition -eq "Core") {
        [IO.FileSystemAclExtensions]::SetAccessControl((Get-Item -LiteralPath $Path), $acl)
    } elseif ($Directory) {
        [IO.Directory]::SetAccessControl($Path, $acl)
    } else {
        [IO.File]::SetAccessControl($Path, $acl)
    }
}
Set-PrivateAcl $dir $true
$key = Join-Path $dir key
if ($RotateKey -or !(Test-Path -LiteralPath $key)) {
    $temporary = Join-Path $dir ([guid]::NewGuid().ToString())
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
        [IO.File]::WriteAllBytes($temporary, $bytes)
        Set-PrivateAcl $temporary $false
        if ($RotateKey -and [IO.File]::Exists($key)) {
            [IO.File]::Replace($temporary, $key, [NullString]::Value)
        } else {
            [IO.File]::Move($temporary, $key)
        }
    } finally {
        $rng.Dispose()
        [IO.File]::Delete($temporary)
    }
}
Set-PrivateAcl $key $false

$launcher = Join-Path $dir host.cmd
Copy-Item -LiteralPath (Join-Path $PSScriptRoot bridge.py) -Destination $dir -Force
$quotedPython = $python.Replace('%', '%%')
$batch = "@echo off`r`nsetlocal DisableDelayedExpansion`r`nchcp 65001 >nul`r`n`"$quotedPython`" `"%~dp0bridge.py`" --host`r`n"
$utf8 = New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText($launcher, $batch, $utf8)
$manifest = Join-Path $dir host.json
$data = @{name="local.wechat.editor"; description="WeChat draft editor"; type="stdio"; path=$launcher; allowed_origins=@("chrome-extension://$ExtensionId/")}
[IO.File]::WriteAllText($manifest, ($data | ConvertTo-Json), $utf8)
$reg = "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\local.wechat.editor"
New-Item -Force $reg | Out-Null
Set-Item $reg -Value $manifest
Write-Host "Registered the Edge native host for the current user."
