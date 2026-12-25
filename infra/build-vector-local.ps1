# Run in PowerShell with the C++ workload of Visual Studio 2022 installed.
# Builds a private PostgreSQL distribution. The system installation is read-only.
param(
  [string]$PgRoot = 'C:\Program Files\PostgreSQL\19',
  [string]$VcVars = 'C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat'
)
$ErrorActionPreference = 'Stop'
$local = Join-Path (Split-Path -Parent $PSScriptRoot) '.local'
$destination = Join-Path $local 'pgsql19'
$source = Join-Path $local 'pgvector-src'
if (Test-Path -LiteralPath $destination) { throw 'Local PostgreSQL directory already exists. Refusing to overwrite.' }
if (!(Test-Path -LiteralPath $VcVars) -or !(Test-Path -LiteralPath "$PgRoot\include\server\postgres.h")) {
  throw 'Missing VS C++ tools or PostgreSQL server headers'
}
if (!(Test-Path -LiteralPath $local)) { New-Item -ItemType Directory -Path $local | Out-Null }
if (!(Test-Path -LiteralPath $source)) {
  git clone --depth 1 --branch v1.0.0 https://github.com/pgvector/pgvector.git $source
  if ($LASTEXITCODE) { throw 'Cannot download pgvector' }
}
if ((git -C $source rev-parse HEAD) -ne '5ffa949c3f286ec8fe3b37ec4c17dd24d2522afc' -or
    (git -C $source status --porcelain)) { throw 'Unexpected pgvector source or local changes' }
$previousRoot = $env:PGROOT
Push-Location -LiteralPath $source
try {
  $env:PGROOT = (Resolve-Path -LiteralPath $PgRoot).Path
  cmd.exe /d /c "call ""$VcVars"" && nmake /F Makefile.win"
  if ($LASTEXITCODE) { throw 'pgvector build failed' }
  New-Item -ItemType Directory -Path $destination | Out-Null
  foreach ($dir in 'lib','share','bin') {
    Copy-Item -LiteralPath (Join-Path $env:PGROOT $dir) -Destination $destination -Recurse
  }
  Copy-Item -LiteralPath vector.dll -Destination "$destination\lib"
  Copy-Item -LiteralPath vector.control,sql/vector--1.0.0.sql -Destination "$destination\share\extension"
} finally {
  Pop-Location
  $env:PGROOT = $previousRoot
}
