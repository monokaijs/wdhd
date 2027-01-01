$ErrorActionPreference = "Stop"
if (!$env:WINDOWS_CERTIFICATE -and !$env:WINDOWS_CERTIFICATE_PASSWORD) {
  Write-Host 'Windows Authenticode is not configured. The OTA package still requires a Tauri signature.'
  exit 0
}
if (!$env:WINDOWS_CERTIFICATE -or !$env:WINDOWS_CERTIFICATE_PASSWORD) {
  throw 'Both Windows signing secrets are required for Authenticode.'
}
$pfx = Join-Path $env:RUNNER_TEMP "wdhd.pfx"
try {
  [IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($env:WINDOWS_CERTIFICATE))
  $password = ConvertTo-SecureString $env:WINDOWS_CERTIFICATE_PASSWORD -AsPlainText -Force
  $certs = Import-PfxCertificate -FilePath $pfx -CertStoreLocation Cert:\CurrentUser\My -Password $password
  $cert = $certs | Where-Object HasPrivateKey | Select-Object -First 1
  if (!$cert) { throw 'No Windows signing identity in the certificate' }
  "WINDOWS_THUMBPRINT=$($cert.Thumbprint)" >> $env:GITHUB_ENV
} finally {
  Remove-Item $pfx -Force -ErrorAction SilentlyContinue
}
