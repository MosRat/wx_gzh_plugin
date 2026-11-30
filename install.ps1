param([Parameter(Mandatory)][ValidatePattern('^[a-p]{32}$')][string]$ExtensionId, [switch]$RotateKey, [string]$PythonCommand = "python")
& (Join-Path $PSScriptRoot "wechat_draft_editor/install.ps1") @PSBoundParameters
