# CI: instala o release\Diretor-Setup.exe como um usuário instalaria (sem perguntas, só para este usuário)
# e deixa o caminho do Diretor.exe em DIRETOR_APP para os passos seguintes.
$ErrorActionPreference = 'Stop'
$p = Start-Process -FilePath release\Diretor-Setup.exe -ArgumentList '/S' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "O instalador terminou com o código $($p.ExitCode)." }
Stop-Process -Name Diretor -ErrorAction SilentlyContinue
$exe = Get-ChildItem -Path "$env:LOCALAPPDATA\Programs" -Recurse -Depth 2 -Filter Diretor.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $exe) { throw 'O Diretor.exe não apareceu em %LOCALAPPDATA%\Programs depois de instalar.' }
Write-Host "Instalado em $($exe.FullName)"
"DIRETOR_APP=$($exe.FullName)" >> $env:GITHUB_ENV
