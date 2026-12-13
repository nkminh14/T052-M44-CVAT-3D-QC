param(
    [Parameter(Mandatory=$true)][string]$Project,
    [Parameter(Mandatory=$true)][int]$Port,
    [Parameter(Mandatory=$true)][string]$Out,
    [string]$ServerImage = 'cvat/server:v2.74.1',
    [string]$UIImage = 'cvat/ui:m44-kitti-checker-integration-local'
)

$ErrorActionPreference = 'Stop'
if ($Project -notmatch '^[a-z][a-z0-9-]{2,50}$') { throw 'Invalid QA project name' }
if ($Port -lt 1024 -or $Port -gt 65535) { throw 'QA port must be 1024..65535' }
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$target = [IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Out))
if (-not $target.StartsWith($repo + [IO.Path]::DirectorySeparatorChar,
        [StringComparison]::OrdinalIgnoreCase)) {
    throw 'QA output must stay inside this checkout'
}
if (Test-Path (Join-Path $target 'compose.qa.json')) { throw 'Refusing to overwrite existing QA config' }
New-Item -ItemType Directory -Force -Path $target | Out-Null

Push-Location $repo
try {
    $configText = (& docker compose -f docker-compose.yml config --format json | Out-String)
    if ($LASTEXITCODE -ne 0) { throw 'docker compose config failed' }
} finally { Pop-Location }
$config = $configText | ConvertFrom-Json
$config.name = $Project
foreach ($service in $config.services.PSObject.Properties) {
    $service.Value.PSObject.Properties.Remove('container_name') | Out-Null
    if ($service.Value.image -like 'cvat/server:*') { $service.Value.image = $ServerImage }
}
$config.services.cvat_ui.image = $UIImage
$config.services.traefik.ports = @(@{
    mode='ingress'; host_ip='127.0.0.1'; target=8080;
    published=[string]$Port; protocol='tcp'
})
$config.networks.cvat.name = "${Project}_cvat"
foreach ($volume in $config.volumes.PSObject.Properties) {
    $volume.Value.name = "${Project}_$($volume.Name)"
}
$config.services.traefik.environment | Add-Member -NotePropertyName TRAEFIK_PROVIDERS_FILE_FILENAME `
    -NotePropertyValue '/etc/traefik/m44.yml' -Force
$config.services.traefik.environment | Add-Member -NotePropertyName TRAEFIK_PROVIDERS_DOCKER_NETWORK `
    -NotePropertyValue "${Project}_cvat" -Force
$http = Join-Path $target 'http.qa.yml'
$config.services.traefik.volumes += @{
    type='bind'; source=$http; target='/etc/traefik/m44.yml'; read_only=$true
}
@'
http:
  routers:
    m44-api:
      rule: PathPrefix(`/api/`) || PathPrefix(`/static/`)
      service: m44-api
    m44-ui:
      rule: PathPrefix(`/`)
      service: m44-ui
  services:
    m44-api:
      loadBalancer:
        servers:
          - url: http://cvat_server:8080
    m44-ui:
      loadBalancer:
        servers:
          - url: http://cvat_ui:8000
'@ | Set-Content -LiteralPath $http -Encoding utf8
$config | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath (Join-Path $target 'compose.qa.json') -Encoding utf8
Write-Output "QA config: $(Join-Path $target 'compose.qa.json')"
Write-Output "QA URL: http://127.0.0.1:$Port"
