# Abre una sesion aislada para probarla a mano.
# Ejemplo: .\pruebas\abrir-sesion.ps1 -Nombre Trabajo -Navegador chrome -Url https://mail.google.com
param(
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9_-]+$')][string]$Nombre,
    [ValidateSet('chrome', 'edge')][string]$Navegador = 'chrome',
    [ValidatePattern('^https?://\S+$')][string]$Url = 'https://www.google.com'
)
$exe = @{
    chrome = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
    edge   = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
}[$Navegador]
$datos = Join-Path $env:LOCALAPPDATA "MultiSesionNet\pruebas\$Navegador-$Nombre"
$opciones = @("--user-data-dir=`"$datos`"", '--no-first-run', '--no-default-browser-check', '--disable-background-mode')
# Sin esto, Edge inicia sesion solo con la cuenta de Windows y sincroniza la sesion nueva.
if ($Navegador -eq 'edge') { $opciones += '--disable-features=msImplicitSignin' }
Start-Process $exe -ArgumentList ($opciones + $Url)
"Sesion '$Nombre' abierta. Datos en: $datos"
