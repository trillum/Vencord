$items = Get-ChildItem -Path ".\themes"
$themePath = Join-Path $env:APPDATA "Vencord\themes"

foreach ($item in $items) {
    if ($item.Extension -eq ".css") {
        Write-Host "Processing theme: $($item.Name)"
        Copy-Item -Path $item.FullName -Destination $themePath -Recurse -Force
    }
}