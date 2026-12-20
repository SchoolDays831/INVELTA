param(
    [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot),
    [string]$WorkDir = "D:\dsh-go-lite-build",
    [string]$SdkRoot = "",
    [string]$LibFile = "",
    [string]$ModelFile = "",
    [string]$PythonExe = "python",
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$OutputDir = ""
)
# Reproducible direct build for DSH Go Lite (no Gradle / no Flutter / no NDK needed).
# Requirements: JDK 17+ (javac/keytool), Android SDK build-tools 34+ and platform android-35,
# Python 3 with Pillow (icons only; icons are already generated in the repo).
# The bundled llama.cpp JNI library is prebuilt from the paired source in
# app/src/main/cpp + deps/llama.cpp-v1.2.0.tar.gz (see docs/VERIFICATION.md).
$ErrorActionPreference = 'Stop'
if (-not $SdkRoot) {
    if ($env:ANDROID_SDK_ROOT) { $SdkRoot = $env:ANDROID_SDK_ROOT }
    elseif ($env:ANDROID_HOME) { $SdkRoot = $env:ANDROID_HOME }
    else { $SdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
}
if (-not (Test-Path $SdkRoot)) { throw "Android SDK not found: $SdkRoot (pass -SdkRoot)" }
if ($WorkDir -match '[^\x00-\x7F]') { throw "WorkDir must be an ASCII path (aapt2 can fail on Unicode paths): $WorkDir" }
if ($JavaHome) { $env:JAVA_HOME = $JavaHome; $env:PATH = (Join-Path $JavaHome 'bin') + ';' + $env:PATH }
$btRoot = Join-Path $SdkRoot 'build-tools'
if (-not (Test-Path $btRoot)) { throw "build-tools not found under $SdkRoot" }
$btVersion = '35.0.0'
if (-not (Test-Path (Join-Path $btRoot $btVersion))) {
    $btVersion = (Get-ChildItem $btRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1).Name
}
$bt = Join-Path $btRoot $btVersion
$aapt2 = Join-Path $bt 'aapt2.exe'
$zipalign = Join-Path $bt 'zipalign.exe'
$apksigner = Join-Path $bt 'apksigner.bat'
$d8 = Join-Path $bt 'd8.bat'
$androidJarSrc = Join-Path $SdkRoot 'platforms\android-35\android.jar'
if (-not (Test-Path $androidJarSrc)) {
    $androidJarSrc = (Get-ChildItem (Join-Path $SdkRoot 'platforms') -Recurse -Filter 'android.jar' | Sort-Object FullName -Descending | Select-Object -First 1).FullName
}
if (-not $androidJarSrc) { throw "android.jar not found; install platforms;android-35" }
if (-not $LibFile) { $LibFile = Join-Path $ProjectRoot 'prebuilt\arm64-v8a\libstarbell.so' }
if (-not (Test-Path $LibFile)) { throw "Prebuilt native library not found: $LibFile" }
if (-not $ModelFile) { $ModelFile = Join-Path $ProjectRoot 'deps\Qwen3.5-0.8B-Q4_K_M.gguf' }
if (-not (Test-Path $ModelFile)) { throw "Model not found: $ModelFile" }
if (-not $OutputDir) { $OutputDir = Join-Path $ProjectRoot 'dist' }
$versionName = '2.0.0'
$versionCode = 24
$apkName = "INVELTA-v$versionName-arm32-arm64.apk"

Write-Host "Project: $ProjectRoot"
Write-Host "SDK: $SdkRoot | build-tools: $btVersion"
Write-Host "Work: $WorkDir"
Write-Host "Native: $LibFile"
Write-Host "Model: $ModelFile"

New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null
$stage = Join-Path $WorkDir 'stage'
$work = Join-Path $WorkDir 'apk'
$tools = Join-Path $work 'tools'
$dexDir = Join-Path $work 'dex'
$classesDir = Join-Path $work 'classes'
$libDir = Join-Path $work 'lib'
foreach ($d in @($stage, $work, $tools, $dexDir, $classesDir, $libDir)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
# Drop native libs left over from earlier builds so only libstarbell.so ships.
Remove-Item (Join-Path $libDir '*') -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item $androidJarSrc (Join-Path $tools 'android.jar') -Force
$androidJar = Join-Path $tools 'android.jar'

# 1. Stage sources in an ASCII-only build directory.
foreach ($rel in @('app\src\main\assets', 'app\src\main\java', 'app\src\main\res')) {
    $dst = Join-Path $stage $rel
    if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
    $dstParent = Split-Path -Parent $dst
    New-Item -ItemType Directory -Path $dstParent -Force | Out-Null
    Copy-Item (Join-Path $ProjectRoot $rel) $dst -Recurse -Force
}
Copy-Item (Join-Path $ProjectRoot 'app\src\main\AndroidManifest.xml') (Join-Path $stage 'app\src\main\AndroidManifest.xml') -Force
# The GGUF must stay UNCOMPRESSED in the APK, so it is added by package_apk.py after aapt2.
Remove-Item (Join-Path $stage 'app\src\main\assets\model') -Recurse -Force -ErrorAction SilentlyContinue
# Preview-only files (mock bridge + demo character cards) must never ship in the APK.
$uiStage = Join-Path $stage 'app\src\main\assets\ui'
foreach ($preview in @('mock-bridge.js', 'preview-cards.js')) {
    $pp = Join-Path $uiStage $preview
    if (Test-Path $pp) { Remove-Item $pp -Force }
}
$stagedIndex = Join-Path $uiStage 'index.html'
$indexText = Get-Content -Raw -Encoding utf8 $stagedIndex
$indexText = $indexText -replace '(?m)^[ \t]*<script src="mock-bridge\.js"></script>\r?\n?', ''
$indexText = $indexText -replace '(?m)^[ \t]*<script src="preview-cards\.js"></script>\r?\n?', ''
Set-Content -Path $stagedIndex -Value $indexText -Encoding utf8 -NoNewline
if ((Get-Content -Raw $stagedIndex) -match 'mock-bridge|preview-cards') { throw "Preview-only scripts are still referenced by the staged index.html" }
# Copy both ABI libraries so the APK installs on 32-bit and 64-bit ARM devices.
# prebuilt/ holds the verified libs; -LibFile (if given) overrides the arm64-v8a one.
foreach ($abiDir in @(Get-ChildItem (Join-Path $ProjectRoot 'prebuilt') -Directory -ErrorAction SilentlyContinue)) {
    $abiSo = Join-Path $abiDir.FullName 'libstarbell.so'
    if (Test-Path $abiSo) {
        New-Item -ItemType Directory -Path (Join-Path $libDir $abiDir.Name) -Force | Out-Null
        Copy-Item $abiSo (Join-Path $libDir "$($abiDir.Name)\libstarbell.so") -Force
    }
}
Copy-Item $LibFile (Join-Path $libDir 'arm64-v8a\libstarbell.so') -Force
foreach ($abi in @('arm64-v8a', 'armeabi-v7a')) {
    if (-not (Test-Path (Join-Path $libDir "$abi\libstarbell.so"))) { throw "Missing native library for ABI $abi — expected prebuilt\$abi\libstarbell.so" }
}

# 2. Resources + manifest.
Write-Host '== Compiling resources =='
$resZip = Join-Path $work 'res.zip'
$baseApk = Join-Path $work 'base.apk'
& $aapt2 compile --dir (Join-Path $stage 'app\src\main\res') -o $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }
$rJava = Join-Path $work 'rjava'
New-Item -ItemType Directory -Path $rJava -Force | Out-Null
& $aapt2 link -o $baseApk -I $androidJar --manifest (Join-Path $stage 'app\src\main\AndroidManifest.xml') `
    -A (Join-Path $stage 'app\src\main\assets') --min-sdk-version 26 --target-sdk-version 34 `
    --version-code $versionCode --version-name $versionName --auto-add-overlay --java $rJava $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# 3. Java + DEX.
Write-Host '== Compiling Java + DEX =='
Remove-Item (Join-Path $classesDir '*') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $dexDir '*') -Recurse -Force -ErrorAction SilentlyContinue
$javas = @(Get-ChildItem (Join-Path $stage 'app\src\main\java') -Recurse -Filter '*.java' | ForEach-Object FullName)
& javac -encoding UTF-8 -source 17 -target 17 -Xlint:-options -classpath $androidJar -d $classesDir @javas
if ($LASTEXITCODE -ne 0) { throw "javac failed" }
$classes = @(Get-ChildItem $classesDir -Recurse -Filter '*.class' | ForEach-Object FullName)
& $d8 --release --lib $androidJar --min-api 26 --output $dexDir @classes
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# 4. Assemble + align + sign.
Write-Host '== Packaging APK =='
$unaligned = Join-Path $work 'unaligned.apk'
$aligned = Join-Path $work 'aligned.apk'
& $PythonExe (Join-Path $PSScriptRoot 'package_apk.py') $baseApk $dexDir $libDir $ModelFile $unaligned
if ($LASTEXITCODE -ne 0) { throw "package_apk.py failed" }
& $zipalign -p -f 4 $unaligned $aligned
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }
& $zipalign -c -p 4 $aligned | Out-Null
if ($LASTEXITCODE -ne 0) { throw "zipalign verification failed" }
$ks = Join-Path $work 'dshgo-release.jks'
if (-not (Test-Path $ks)) {
    & keytool -genkeypair -keystore $ks -storepass dshgo-local -keypass dshgo-local -alias dshgo -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=DSH Go Lite, OU=Local Build, O=DSH Go Lite, L=Local, ST=Local, C=CN"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
$signed = Join-Path $OutputDir $apkName
& $apksigner sign --ks $ks --ks-key-alias dshgo --ks-pass pass:dshgo-local --key-pass pass:dshgo-local --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --out $signed $aligned
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }
& $apksigner verify --verbose --print-certs $signed
if ($LASTEXITCODE -ne 0) { throw "apksigner verification failed" }
$hash = (Get-FileHash $signed -Algorithm SHA256).Hash.ToLower()
Set-Content -Path ($signed + '.sha256') -Value "$hash  $apkName" -Encoding ascii
Write-Host "Built: $signed"
Write-Host "Size: $((Get-Item $signed).Length) bytes | SHA-256: $hash"
Write-Host "Keystore: $ks (keep it if you want to ship updates accepted as the same app)"
