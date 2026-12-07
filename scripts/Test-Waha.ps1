[CmdletBinding()]
param()

# Read-only diagnostics. Never prints keys, phone numbers, session names or messages.
$ErrorActionPreference = 'Stop'
$wahaBaseUrl = 'https://waha.idevs.com.br'
$wahaSecureKey = Read-Host 'Chave de API do WAHA (entrada oculta)' -AsSecureString
$wahaCredential = [System.Net.NetworkCredential]::new('', $wahaSecureKey)
$wahaHeaders = @{ 'X-Api-Key' = $wahaCredential.Password; Accept = 'application/json' }

function Get-WahaDiagnostic {
    param([string]$Path)
    try {
        $wahaData = Invoke-RestMethod -Uri ($wahaBaseUrl + $Path) -Method Get `
            -Headers $wahaHeaders -TimeoutSec 20 -MaximumRedirection 0
        return [pscustomobject]@{ Status = 200; Data = $wahaData }
    }
    catch {
        $wahaStatus = $null
        if ($null -ne $_.Exception.Response) {
            $wahaStatus = [int]$_.Exception.Response.StatusCode
        }
        # Do not include response bodies or exception text: these may contain secrets.
        return [pscustomobject]@{ Status = $wahaStatus; Data = $null }
    }
}

try {
    $wahaVersion = Get-WahaDiagnostic '/api/server/version'
    if ($wahaVersion.Status -eq 404) {
        $wahaVersion = Get-WahaDiagnostic '/api/version'
    }
    $wahaReport = [ordered]@{
        server = $wahaBaseUrl
        versionHttpStatus = $wahaVersion.Status
        version = $null
        engine = $null
        tier = $null
        sessionsHttpStatus = $null
        sessions = @()
    }
    if ($wahaVersion.Status -eq 200) {
        $wahaReport.version = $wahaVersion.Data.version
        $wahaReport.engine = $wahaVersion.Data.engine
        $wahaReport.tier = $wahaVersion.Data.tier
        $wahaSessions = Get-WahaDiagnostic '/api/sessions?all=true'
        $wahaReport.sessionsHttpStatus = $wahaSessions.Status
        if ($wahaSessions.Status -eq 200) {
            $wahaIndex = 0
            $wahaReport.sessions = @(foreach ($wahaSession in $wahaSessions.Data) {
                $wahaIndex++
                [pscustomobject]@{
                    index = $wahaIndex
                    status = $wahaSession.status
                    engine = $wahaSession.engine.engine
                    nowebStoreEnabled = $wahaSession.config.noweb.store.enabled
                    nowebFullSync = $wahaSession.config.noweb.store.fullSync
                }
            })
        }
    }
    $wahaReport | ConvertTo-Json -Depth 5
}
finally {
    $wahaHeaders.Clear()
    $wahaCredential = $null
    $wahaSecureKey.Dispose()
}
