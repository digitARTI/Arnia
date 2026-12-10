# Stampa l'albero UI Automation della finestra di Arnia, cioè quello che vedono
# gli screen reader di Windows basati su UIA (Grillo, Assistente vocale, NVDA).
# Uso: avviare Arnia, poi  powershell -File scripts/dump-uia.ps1
param([string]$Title = 'Arnia', [int]$MaxDepth = 25)

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, $Title)
$window = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $condition)
if ($null -eq $window) { Write-Output "Finestra '$Title' non trovata."; exit 1 }

$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$script:count = 0

function Show-Element($element, [int]$depth) {
    if ($depth -gt $MaxDepth) { return }
    $c = $element.Current
    $type = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
    $extra = @()
    if ($c.LocalizedControlType -and $c.LocalizedControlType -ne $type.ToLower()) { $extra += "tipo='$($c.LocalizedControlType)'" }
    if ($c.AriaRole) { $extra += "aria='$($c.AriaRole)'" }
    if ($c.HasKeyboardFocus) { $extra += 'FOCUS' }
    if ($c.IsKeyboardFocusable) { $extra += 'focusable' }
    if ($c.HelpText) { $extra += "help='$($c.HelpText)'" }
    Write-Output (('  ' * $depth) + "$type '$($c.Name)' " + ($extra -join ' '))
    $script:count++
    $child = $walker.GetFirstChild($element)
    while ($null -ne $child) {
        Show-Element $child ($depth + 1)
        $child = $walker.GetNextSibling($child)
    }
}

Show-Element $window 0
Write-Output "Elementi: $script:count"
