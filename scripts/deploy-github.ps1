# language: PowerShell, file: scripts/deploy-github.ps1
# Creates the GitHub repo (if missing) and pushes the current branch.
# Reads the token from the GITHUB_TOKEN environment variable. Never hardcode it here.

param(
  [string]$Owner = 'guwahatiteerresut-create',
  [string]$Repo  = 'guwahatiteerresult.in',
  [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'

$token = $env:GITHUB_TOKEN
if (-not $token) { $token = [System.Environment]::GetEnvironmentVariable('GITHUB_TOKEN','User') }
if (-not $token) { throw 'GITHUB_TOKEN is not set. Set it as a user environment variable and reopen the shell.' }

$headers = @{
  Authorization = "Bearer $token"
  'User-Agent'  = 'guwahatiteerresult-deploy'
  Accept        = 'application/vnd.github+json'
}

# 1. who are we
$me = Invoke-RestMethod 'https://api.github.com/user' -Headers $headers
Write-Host "authenticated as $($me.login)"

# 2. ensure the repo exists
$full = "$Owner/$Repo"
$exists = $true
try {
  $info = Invoke-RestMethod "https://api.github.com/repos/$full" -Headers $headers
} catch {
  $exists = $false
}

if (-not $exists) {
  Write-Host "creating $full ..."
  $body = @{
    name        = $Repo
    description = 'Guwahati Teer result site - public pages, full 2020-2026 history, admin panel and blog CMS'
    private     = $false
    has_issues  = $true
    has_wiki    = $false
  } | ConvertTo-Json
  $info = Invoke-RestMethod 'https://api.github.com/user/repos' -Method Post -Headers $headers -ContentType 'application/json' -Body $body
  Write-Host "created $($info.full_name)"
} else {
  Write-Host "repo exists: $($info.full_name)"
}

# 3. wire the remote (token embedded only for this push, then scrubbed from config)
$pushUrl = "https://x-access-token:$token@github.com/$full.git"
git remote remove origin 2>$null
git remote add origin $pushUrl
git push -u origin $Branch
git remote set-url origin "https://github.com/$full.git"

Write-Host ""
Write-Host "pushed to https://github.com/$full"
Write-Host "remote scrubbed of token - origin is now the plain HTTPS URL"
