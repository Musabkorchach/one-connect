param([ValidateSet('Prepare','Verify','Pilot','Secret','Public','Issue','Status','Approve')]$Action='Verify',[switch]$UseSavedAdmin,[switch]$SecondSlot)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$dir="$env:LOCALAPPDATA\OneConnect-Owner-Backup"
$file="$dir\Replacement345.dpapi"
$backup="$dir\Replacement345-recovery.dpapi"
$utf=[Text.UTF8Encoding]::new($false)
function Read-ProtectedJson($path){
  $utf.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($path),$null,'CurrentUser'))|ConvertFrom-Json
}
function Invoke-PrivateNode($op){
  $payload.action=$op
  $payload.second=[bool]$SecondSlot
  $psi=[Diagnostics.ProcessStartInfo]::new((Get-Command node.exe).Source,'server/a2u-replacement-cli.mjs')
  $psi.WorkingDirectory=$PSScriptRoot
  $psi.UseShellExecute=$false
  $psi.CreateNoWindow=$true
  $psi.RedirectStandardInput=$true
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  foreach($name in @($psi.EnvironmentVariables.Keys)){if($name -match '^(NODE|MONGO|PI_|ONECONNECT_|OWNER_|SSLKEYLOGFILE)'){$psi.EnvironmentVariables.Remove($name)}}
  $p=[Diagnostics.Process]::Start($psi)
  $err=$p.StandardError.ReadToEndAsync()
  $buf=$utf.GetBytes(($payload|ConvertTo-Json -Compress -Depth 10))
  $pipe=$p.StandardInput.BaseStream
  $pipe.Write($buf,0,$buf.Length)
  $pipe.Close()
  $result=$p.StandardOutput.ReadToEnd()
  $p.WaitForExit()
  $reasons=@('NOT_PENDING','EXPIRED','REVIEW_CHANGED','MATCH_FAILED','SLOT_USED','AMBIGUOUS_CONSENT','PRIOR_SCOPE_INVALID','PRIOR_STATUS_UNSUPPORTED')
  if($p.ExitCode -ge 40 -and $p.ExitCode -lt 48){throw ('DENIED_'+$reasons[$p.ExitCode-40])}
  if($p.ExitCode -or !$result){throw ('Node failed '+$p.ExitCode+' '+$err.Result.Length)}
  $result|ConvertFrom-Json
}
function Read-Masked($prompt){
  $secure=Read-Host $prompt -AsSecureString
  [Net.NetworkCredential]::new('local',$secure).Password
}
function Send-Once($value){
  if(!$value){throw 'Empty'}
  if((Get-ItemProperty HKCU:\Software\Microsoft\Clipboard -ErrorAction SilentlyContinue).EnableClipboardHistory -eq 1){throw 'Clipboard history enabled'}
  Set-Clipboard -Value $value
  try{[void](Read-Host 'Paste privately now. Press Enter to clear clipboard')}
  finally{if((Get-Clipboard -Raw) -ceq $value){Set-Clipboard -Value ''}}
}
try{
  $cfg=Read-ProtectedJson "$dir\Register345-431523aa51b94d5981cfc4ad2df84465.dpapi"
  $payload=@{config=$cfg}
  if($Action -eq 'Prepare'){
    if((Test-Path $file) -or (Test-Path $backup)){throw 'Already provisioned'}
    $keys=Invoke-PrivateNode Prepare
    $data=$utf.GetBytes(($keys|ConvertTo-Json -Compress))
    foreach($path in $file,$backup){
      $blob=[Security.Cryptography.ProtectedData]::Protect($data,$null,'CurrentUser')
      $stream=[IO.File]::Open($path,'CreateNew','Write','None')
      try{$stream.Write($blob,0,$blob.Length);$stream.Flush($true)}finally{$stream.Dispose()}
    }
  }
  $payload.vault=Read-ProtectedJson $file
  $copy=Read-ProtectedJson $backup
  if(($payload.vault|ConvertTo-Json -Compress) -cne ($copy|ConvertTo-Json -Compress)){throw 'Mismatch'}
  if((Invoke-PrivateNode Verify).status -ne 'VERIFIED'){throw 'Invalid'}
  switch($Action){
    'Pilot' {Send-Once $cfg.A2U_RESTRICTED_PILOT;return}
    'Secret' {Send-Once $payload.vault.secret;return}
    'Public' {Send-Once (Invoke-PrivateNode Public).value;return}
    'Verify' {'LOCAL_DPAPI_VERIFIED';return}
    'Prepare' {'LOCAL_DPAPI_VERIFIED';return}
  }
  $source=@(Get-ChildItem "$dir\Pilot5-*.dpapi" -File)
  if($source.Count -ne 1){throw 'Missing'}
  $uri=(Read-ProtectedJson $source[0].FullName).env.ONECONNECT_A2U_CONSENT_MONGODB_URI
  if($uri -cnotmatch '@(oneconnectcalltest\.[a-z0-9]+\.mongodb\.net)/oneconnect_a2u_consent_testnet\?'){throw 'Host'}
  $payload.host=$Matches[1]
  if($UseSavedAdmin){
    if($Action -notin 'Status','Approve'){throw 'Unsupported'}
    $files=@(Get-ChildItem "$dir\Admin345-*.dpapi" -File)
    if($files.Count -ne 1){throw 'Count'}
    $admin=Read-ProtectedJson $files[0].FullName
    if($admin.host -cne $payload.host -or !$admin.password){throw 'Account'}
    $payload.password=$admin.password
  }else{$payload.password=Read-Masked 'Atlas a2u_pilot_invitation_admin'}
  if($Action -eq 'Status'){Invoke-PrivateNode Status;return}
  if($Action -eq 'Issue'){
    if((Read-Host 'Type ISSUE to issue one invitation') -ceq 'ISSUE'){Send-Once (Invoke-PrivateNode Issue).value}
    return
  }
  $review=Invoke-PrivateNode Review
  $payload.review=$review
  [DateTimeOffset]::FromUnixTimeMilliseconds($review.until).LocalDateTime
  $review.language
  $payload.code=Read-Masked 'Match six digits directly with the intended participant'
  if($payload.code -cnotmatch '\A[0-9]{6}\z'){throw 'DENIED_CODE_FORMAT'}
  if((Read-Host 'Type APPROVE to confirm') -ceq 'APPROVE'){Invoke-PrivateNode Approve}
}catch{
  if($_.Exception.Message -cmatch '^DENIED_[A-Z_]+$'){throw $_.Exception.Message}
  throw 'ADMIN_OPERATION_UNCONFIRMED: check Status before any retry'
}
finally{$admin=$null;$payload=$null;$keys=$null;$copy=$null;$data=$null;$uri=$null;$cfg=$null}
