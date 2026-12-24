# Only open the synthetic output from the isolated browser test.
$ErrorActionPreference = 'Stop'
$file = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../test-results/synthetic-export.xlsx')).Path
$excel = New-Object -ComObject Excel.Application
try {
    $excel.Visible = $false
    $excel.DisplayAlerts = $false
    $excel.AutomationSecurity = 3
    $excel.EnableEvents = $false
    $book = $excel.Workbooks.Open($file, 0, $true)
    try {
        if ($book.RepairMode) {throw 'Excel opened the workbook in repair mode'}
        $sheet = $book.Worksheets.Item(2)
        $range = $sheet.Range('A1:J5')
        $values = $range.Value2
        if ($values[2,1] -ne '나코디' -or $values[2,2] -isnot [string] -or $values[2,2] -cne '000000') {throw 'Coordinator or leading zeros changed'}
        $prior = $false
        $corrected = $false
        foreach ($i in 3..5) {
            if ($values[$i,1] -ne '가멘토') {throw 'Unexpected participant or blank row'}
            if ($values[$i,6] -eq '20261010') {$prior = $true}
            if ($values[$i,6] -eq '20261105' -and $values[$i,7] -eq '1400') {$corrected = $true}
        }
        if (-not ($prior -and $corrected)) {throw 'Missing carryover or time correction'}
        if ($range.HorizontalAlignment -ne -4108 -or $range.VerticalAlignment -ne -4108) {throw 'Alignment mismatch'}
        if ($range.HasFormula -ne $false) {throw 'Unexpected formula'}
        $result = "Excel $($excel.Version) PASS (normal open, alignment, text, carryover, corrections)"
    } finally { $book.Close($false) }
} finally {
    $excel.Quit()
    foreach ($obj in @($range,$sheet,$book,$excel)) {
        if ($null -ne $obj) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($obj) }
    }
}
Write-Output $result
