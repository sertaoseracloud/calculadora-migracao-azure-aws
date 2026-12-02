# Registra (ou atualiza) uma tarefa no Agendador de Tarefas do Windows que atualiza os preços diariamente,
# mesmo quando o servidor NestJS não estiver rodando. Executa oculta (sem janela de console).
# Pré-requisito: npm run build  (gera dist/cli/update-prices.js)
# Uso:     powershell -ExecutionPolicy Bypass -File scripts\register-daily-task.ps1 [-Time 07:00]
# Remover: Unregister-ScheduledTask -TaskName "CalculadoraMigracao-AtualizarPrecos" -Confirm:$false
param(
  [string]$Time = "07:00",
  [string]$TaskName = "CalculadoraMigracao-AtualizarPrecos"
)

$root = Split-Path -Parent $PSScriptRoot
$cli  = Join-Path $root "dist\cli\update-prices.js"
if (-not (Test-Path $cli)) { throw "Não encontrado: $cli. Rode 'npm run build' antes." }
$node = (Get-Command node -ErrorAction Stop).Source
$log  = Join-Path $root "data\update-prices.log"

# NO_COLOR: log sem códigos ANSI; Out-File -Encoding utf8: evita o UTF-16 padrão do '>>' no PowerShell 5.1
$cmd = "`$env:NO_COLOR='1'; & '$node' '$cli' 2>&1 | Out-File -FilePath '$log' -Append -Encoding utf8"
$action = New-ScheduledTaskAction -Execute "powershell.exe" `
  -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$cmd`"" `
  -WorkingDirectory $root
$trigger  = New-ScheduledTaskTrigger -Daily -At $Time
# StartWhenAvailable: se o PC estiver desligado no horário, roda assim que ligar
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description "Atualiza preços Azure/AWS a partir das APIs oficiais (Calculadora de Migração - NestJS)" -Force | Out-Null

Write-Host "Tarefa '$TaskName' registrada: diariamente às $Time. Log: $log"
