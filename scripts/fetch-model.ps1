param(
    [string]$OutFile = "$PSScriptRoot\..\deps\Qwen3.5-0.8B-Q4_K_M.gguf",
    [string]$Url = "https://www.modelscope.cn/models/unsloth/Qwen3.5-0.8B-GGUF/resolve/master/Qwen3.5-0.8B-Q4_K_M.gguf"
)
$ErrorActionPreference = 'Stop'
$expected = 'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517'
$expectedBytes = 532517120
New-Item -ItemType Directory -Path (Split-Path -Parent $OutFile) -Force | Out-Null
if (Test-Path $OutFile) {
    $len = (Get-Item $OutFile).Length
    if ($len -eq $expectedBytes -and (Get-FileHash $OutFile -Algorithm SHA256).Hash.ToLower() -eq $expected) {
        Write-Host "Model already present and verified: $OutFile"
        exit 0
    }
}
Write-Host "Downloading Qwen3.5-0.8B Q4_K_M from ModelScope (about 508 MB)..."
& "$env:SystemRoot\System32\curl.exe" -sSL --fail --retry 4 --connect-timeout 30 -o $OutFile $Url
if ($LASTEXITCODE -ne 0) { throw "curl failed with exit code $LASTEXITCODE" }
$len = (Get-Item $OutFile).Length
$hash = (Get-FileHash $OutFile -Algorithm SHA256).Hash.ToLower()
if ($len -ne $expectedBytes -or $hash -ne $expected) {
    Remove-Item $OutFile -Force -ErrorAction SilentlyContinue
    throw "Model size/hash mismatch: bytes=$len sha256=$hash"
}
Write-Host "Model verified: $len bytes, SHA-256 $hash"
