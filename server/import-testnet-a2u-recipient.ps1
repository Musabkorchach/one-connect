$ErrorActionPreference = 'Stop'
$key = $env:ONECONNECT_A2U_UID_HANDOFF_KEY
if ($key -cnotmatch '^[a-f0-9]{64}$') {
    Write-Output 'OPERATOR_KEY_UNAVAILABLE'
    return
}

$code = (Read-Host 'One Connect operator handoff code').Trim()
if ($code -cnotmatch '^[A-Za-z0-9_-]{43}$') {
    Write-Output 'INVALID_CODE'
    return
}

try {
    $request = @{
        Uri = 'https://oneconnect-a2u-consent-testnet.onrender.com/api/pi-testnet/a2u/registration/handoff/redeem'
        Method = 'Post'
        Headers = @{ Authorization = "Bearer $key" }
        ContentType = 'application/json'
        Body = (@{ code = $code } | ConvertTo-Json -Compress)
        MaximumRedirection = 0
        TimeoutSec = 15
    }
    $result = Invoke-RestMethod @request
    if ($result.uid -isnot [string] -or $result.uid -cnotmatch '^[a-zA-Z0-9_-]{1,128}$' -or
        $result.proof -isnot [string] -or $result.proof -cnotmatch '^[A-Za-z0-9_-]{43}$') {
        throw 'Invalid handoff result'
    }
    $env:ONECONNECT_A2U_RECIPIENT_UIDS = $result.uid
    $env:ONECONNECT_A2U_RECIPIENT_PROOF = $result.proof
    Write-Output 'UID_LOADED'
} catch {
    Write-Output 'HANDOFF_FAILED'
}
