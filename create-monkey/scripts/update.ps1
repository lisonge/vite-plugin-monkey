$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Parent $PSScriptRoot
$plugin = Join-Path $root '../vite-plugin-monkey'

node (Join-Path $PSScriptRoot 'update_template_dependency.ts')
pnpm --dir $plugin build
$work = [IO.Directory]::CreateTempSubdirectory('monkey-templates-')
pnpm --dir $plugin pack --pack-destination $work.FullName
$archive = Get-ChildItem -LiteralPath $work.FullName -Filter '*.tgz'
$templates = (Get-ChildItem -LiteralPath $root -Directory -Filter 'template-*').Name -replace '^template-', ''

# Test generated projects against the local package, including unpublished versions.
Push-Location -LiteralPath $work.FullName
try {
  Set-Content -LiteralPath 'package.json' -Value '{"private":true,"workspaces":["case-*"]}'
  foreach ($name in $templates + @('react-swc', 'react-swc-ts')) {
    node (Join-Path $root 'src/index.ts') "case-$name" -t $name
    $manifest = "case-$name/package.json"
    $pkg = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    $pkg.devDependencies.'vite-plugin-monkey' = "file:../$($archive.Name)"
    $pkg | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $manifest
  }
  npm install --ignore-scripts --no-audit --no-fund
  npm run build --workspaces
  npm run check --workspaces --if-present
} finally {
  Pop-Location
  if ($work.Parent.FullName -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -and $work.Name.StartsWith('monkey-templates-')) {
    Remove-Item -LiteralPath $work.FullName -Recurse -Force
  }
}
