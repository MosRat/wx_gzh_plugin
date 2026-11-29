# Exercise the real installer against an isolated profile and registry subtree.
$ErrorActionPreference = "Stop"
$originalPath = $env:PATH
$originalProfile = $env:LOCALAPPDATA
$root = [IO.Path]::Combine([IO.Path]::GetTempPath(), "wechat-install-" + [guid]::NewGuid())
$registryPath = "Software\WxDraftInstallerTest-" + [guid]::NewGuid()
$testKey = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($registryPath)
$testKey.Close()
try {
    Remove-PSDrive HKCU
    New-PSDrive HKCU Registry ("HKEY_CURRENT_USER\" + $registryPath) | Out-Null
    $env:LOCALAPPDATA = Join-Path $root ([char]0x6D4B + " space")
    $installer = Join-Path (Split-Path $PSScriptRoot) install.ps1
    $extensionId = "a" * 32
    $venv = Join-Path $root venv
    python -m venv --without-pip $venv
    if ($LASTEXITCODE) { throw "Cannot create test venv" }
    $env:PATH = (Join-Path $venv Scripts) + ";" + $originalPath
    & $installer -ExtensionId $extensionId
    $env:PATH = $originalPath
    $dir = Join-Path $env:LOCALAPPDATA WxDraftAgent
    $key = Join-Path $dir key
    if ([IO.File]::ReadAllText((Join-Path $dir host.cmd)).Contains($venv)) { throw "Launcher references test venv" }
    $hash = (Get-FileHash $key).Hash
    & $installer -ExtensionId $extensionId
    if ((Get-FileHash $key).Hash -ne $hash) { throw "Reinstall changed key" }
    & $installer -ExtensionId $extensionId -RotateKey
    if ((Get-FileHash $key).Hash -eq $hash) { throw "Rotation preserved old key" }
    $acl = Get-Acl $key
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
    if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid) {
        throw "Unexpected key ACL"
    }
    $hostManifest = Get-Content (Join-Path $dir host.json) -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($hostManifest.allowed_origins -ne "chrome-extension://$extensionId/") { throw "Unexpected origin" }
    # Native Messaging starts with EOF in this smoke test.
    $process = New-Object Diagnostics.Process
    $process.StartInfo.FileName = $env:ComSpec
    $process.StartInfo.Arguments = '/d /c call "' + $hostManifest.path + '"'
    $process.StartInfo.UseShellExecute = $false
    $process.StartInfo.RedirectStandardInput = $true
    $process.StartInfo.CreateNoWindow = $true
    [void]$process.Start()
    $process.StandardInput.Close()
    if (!$process.WaitForExit(10000)) { $process.Kill(); throw "Launcher did not exit" }
    if ($process.ExitCode -ne 0) { throw "Launcher failed" }
    $process.Dispose()
} finally {
    $env:PATH = $originalPath
    $env:LOCALAPPDATA = $originalProfile
    [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($registryPath)
    if ((Test-Path -LiteralPath $root) -and ((Resolve-Path -LiteralPath $root).Path -eq $root) -and
        ([IO.Path]::GetDirectoryName($root) -eq [IO.Path]::GetTempPath().TrimEnd('\'))) {
        Remove-Item -LiteralPath $root -Recurse -Force
    }
}
