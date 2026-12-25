# Run this script in PowerShell AS ADMINISTRATOR to allow inbound LAN/WAN traffic
# for the VandeTrack API, Web Portal, and AIS-140 / GT06 GPS Tracker TCP Ports.

$ErrorActionPreference = "Stop"

$rules = @(
  @{ Name = "VandeTrack API & WebSocket (4000)"; Ports = "4000" },
  @{ Name = "VandeTrack Web Portal (3005)"; Ports = "3005" },
  @{ Name = "VandeTrack GPS - AIS-140/NavIC (5170)"; Ports = "5170" },
  @{ Name = "VandeTrack GPS - GT06/Concox (5023)"; Ports = "5023" }
)

foreach ($r in $rules) {
  $existing = Get-NetFirewallRule -DisplayName $r.Name -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Host "Already exists: $($r.Name)" -ForegroundColor Yellow
  } else {
    New-NetFirewallRule -DisplayName $r.Name -Direction Inbound -Protocol TCP -LocalPort $r.Ports -Action Allow -Profile Any | Out-Null
    Write-Host "Opened TCP port $($r.Ports): $($r.Name)" -ForegroundColor Green
  }
}

Write-Host "`nAll VandeTrack inbound TCP rules configured!" -ForegroundColor Cyan
Write-Host "Next: For external SIM trackers over 4G/internet, forward TCP 5170, 5023, 4000 in your router or deploy infra/docker-compose.yml to a Cloud VPS with a Static Public IPv4." -ForegroundColor Gray
