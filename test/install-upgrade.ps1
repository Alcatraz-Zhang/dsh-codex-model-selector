$ErrorActionPreference = 'Stop'
$installer = Join-Path $PSScriptRoot '../install-profile.ps1'
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixture = Join-Path $tempRoot ('cms-install-test-' + [guid]::NewGuid())
$profileDir = Join-Path $fixture 'profiles/desktop'
$plugin = 'dsh-codex-model-selector'
$link = Join-Path $profileDir "node_modules/$plugin"
$manifest = Join-Path $profileDir 'package.json'
$engine = (Get-Process -Id $PID).Path

try {
  New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
  Set-Content -LiteralPath $manifest -Value '{"dependencies":{"other-plugin":"1.0.0"},"dsh":{"profile":{"bundles":["other-plugin"]}}}'
  foreach ($name in @('old', 'new')) {
    $packageDir = Join-Path $fixture $name
    New-Item -ItemType Directory -Path $packageDir | Out-Null
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Destination $packageDir
    Set-Content -LiteralPath (Join-Path $packageDir 'marker') -Value $name
    & $engine -NoProfile -ExecutionPolicy Bypass -File $installer -DshHome $fixture -PluginDir $packageDir
    if ($LASTEXITCODE -ne 0 -or (Get-Content -LiteralPath (Join-Path $link 'marker')) -ne $name) {
      throw "Installed link does not load the expected package: $name"
    }
    $installed = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    if (($installed.dsh.profile.bundles -join ',') -ne "other-plugin,$plugin" -or
        $installed.dependencies.$plugin -ne ('link:' + ($packageDir -replace '\\', '/'))) {
      throw "Incorrect profile after installing $name"
    }
  }
  & $engine -NoProfile -ExecutionPolicy Bypass -File $installer -DshHome $fixture -Uninstall
  if ($LASTEXITCODE -ne 0 -or (Test-Path -LiteralPath $link)) { throw 'Uninstall failed' }
  $removed = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
  if (($removed.dsh.profile.bundles -join ',') -ne 'other-plugin' -or
      $removed.dependencies.'other-plugin' -ne '1.0.0' -or $removed.dependencies.PSObject.Properties[$plugin]) {
    throw 'Incorrect profile after uninstalling'
  }
  foreach ($name in @('old', 'new')) {
    if (!(Test-Path -LiteralPath (Join-Path $fixture "$name/marker"))) { throw 'Source directory changed' }
  }
  Write-Output 'Install, upgrade and uninstall passed'
} finally {
  if ((Test-Path -LiteralPath $link) -and (Get-Item -LiteralPath $link).LinkType) {
    [IO.Directory]::Delete($link)
  }
  if ((Split-Path -Parent ([IO.Path]::GetFullPath($fixture))) -eq $tempRoot.TrimEnd([IO.Path]::DirectorySeparatorChar)) {
    Remove-Item -LiteralPath $fixture -Recurse -Force
  }
}
