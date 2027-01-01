$global:WdhdSignal = Join-Path $PSScriptRoot 'signal.cjs'
$global:WdhdOriginalPrompt = (Get-Item Function:\prompt).ScriptBlock
function global:prompt {
    if (Get-Command node -ErrorAction SilentlyContinue) {
        Start-Process -FilePath 'node' -ArgumentList @("`"$global:WdhdSignal`"", 'tick', "$PID") -WindowStyle Hidden -WorkingDirectory $PWD.Path -ErrorAction SilentlyContinue
    }
    & $global:WdhdOriginalPrompt
}
