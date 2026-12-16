$ErrorActionPreference = 'Stop'
$pw = Read-Host 'Atlas a2u_audit_readonly password' -AsSecureString
$process = $null
try {
  if (!$pw.Length) { throw 'PASSWORD_REQUIRED' }
  $info = [Diagnostics.ProcessStartInfo]::new((Get-Command node.exe -CommandType Application).Source,'a2u-registration-atlas.mjs')
  $info.WorkingDirectory = $PSScriptRoot
  $info.UseShellExecute = $false
  $info.RedirectStandardInput = $true
  $info.RedirectStandardError = $true
  foreach ($name in @($info.EnvironmentVariables.Keys)) {
    if ($name -match '^(NODE_|PI_|MONGO|ONECONNECT_)') { $info.EnvironmentVariables.Remove($name) }
  }
  $process = [Diagnostics.Process]::Start($info)
  $errors = $process.StandardError.ReadToEndAsync()
  # Match the working differential audit: percent-encode once before stdin.
  $bytes = [Text.Encoding]::ASCII.GetBytes([Uri]::EscapeDataString([Net.NetworkCredential]::new('', $pw).Password))
  try { $process.StandardInput.BaseStream.Write($bytes,0,$bytes.Length) }
  finally { [Array]::Clear($bytes,0,$bytes.Length); $process.StandardInput.Close() }
  $process.WaitForExit()
  if ($process.ExitCode -eq 2) { exit 2 } # Node already reported the failed stage.
  if ($process.ExitCode) { throw 'AUDIT_FAILED' }
} catch { Write-Output 'LOCAL_SETUP FAILED code=unknown classification=OTHER'; exit 1 }
finally { $pw.Dispose(); if ($process) { $process.Dispose() } }
