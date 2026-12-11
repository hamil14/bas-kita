<#
.SYNOPSIS
  Mengonversi dan memvalidasi master CSV BAS Kita (Kas, Akrual, Referensi)
  menjadi file JSON ringkas di folder public\data\ serta memperbarui versi cache Service Worker.

.EXAMPLE
  .\scripts\update-data.ps1
#>

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Web.Extensions

$projectRoot = Split-Path -Parent $PSScriptRoot
$masterDir   = Join-Path $projectRoot "data-master"
$publicData  = Join-Path $projectRoot "public\data"
$swPath      = Join-Path $projectRoot "public\sw.js"

New-Item -ItemType Directory -Force -Path $publicData | Out-Null

$serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$serializer.MaxJsonLength = [int]::MaxValue
$utf8NoBom = New-Object System.Text.UTF8Encoding $false

function Detect-Delimiter([string]$csvPath) {
    $firstLine = [System.IO.File]::ReadLines($csvPath, [System.Text.Encoding]::UTF8) | Select-Object -First 1
    if (-not $firstLine) { throw "File CSV kosong: $csvPath" }
    $semi  = ($firstLine.ToCharArray() | Where-Object { $_ -eq ';' }).Count
    $comma = ($firstLine.ToCharArray() | Where-Object { $_ -eq ',' }).Count
    if ($semi -gt $comma) { return ';' }
    return ','
}

function Convert-BasCsv([string]$name) {
    $csvPath = Join-Path $masterDir "$name.csv"
    if (-not (Test-Path $csvPath)) {
        throw "File master tidak ditemukan: $csvPath"
    }

    $delim = Detect-Delimiter $csvPath
    $rows = Import-Csv -Path $csvPath -Delimiter $delim -Encoding UTF8

    if (-not $rows -or $rows.Count -eq 0) {
        throw "Tidak ada data pada file: $csvPath"
    }

    # Validasi nama kolom wajib
    $cols = $rows[0].PSObject.Properties.Name
    foreach ($req in @("kode", "uraian", "grup", "penjelasan", "status")) {
        if ($cols -notcontains $req) {
            throw "Kolom wajib '$req' tidak ditemukan di $name.csv (kolom terdeteksi: $($cols -join ', '))"
        }
    }

    $hasBcCol = $cols -contains "budget_control"
    $seen = @{}
    $errors = New-Object System.Collections.Generic.List[string]
    $warnings = New-Object System.Collections.Generic.List[string]
    $records = New-Object System.Collections.Generic.List[object]
    $stats = @{ baru = 0; ubah = 0; nonaktif = 0; bcAdv = 0; bcAbs = 0 }

    $rowNum = 1 # Baris 1 = header
    foreach ($r in $rows) {
        $rowNum++
        $rawKode = if ($null -ne $r.kode) { [string]$r.kode } else { "" }
        $rawUraian = if ($null -ne $r.uraian) { [string]$r.uraian } else { "" }
        $rawGrup = if ($null -ne $r.grup) { [string]$r.grup } else { "" }
        $rawPenj = if ($null -ne $r.penjelasan) { [string]$r.penjelasan } else { "" }
        $rawStatus = if ($null -ne $r.status) { [string]$r.status } else { "" }
        $rawBc = if ($hasBcCol -and $null -ne $r.budget_control) { [string]$r.budget_control } else { "" }

        # Lewati baris kosong total
        if ([string]::IsNullOrWhiteSpace($rawKode) -and [string]::IsNullOrWhiteSpace($rawUraian)) {
            continue
        }

        # Bersihkan kode dari spasi, titik, atau tanda kutip awal Excel
        $kode = $rawKode.Trim().TrimStart("'").Replace(".", "").Replace(" ", "")
        if ($kode -notmatch '^\d{1,6}$') {
            $errors.Add("[$name.csv baris $rowNum] Kode tidak valid ('$rawKode') — harus 1 sampai 6 digit angka.")
            continue
        }

        if ($seen.ContainsKey($kode)) {
            $errors.Add("[$name.csv baris $rowNum] Kode duplikat '$kode' (sudah ada di baris $($seen[$kode])).")
            continue
        }
        $seen[$kode] = $rowNum

        $uraian = $rawUraian.Trim()
        if ([string]::IsNullOrWhiteSpace($uraian)) {
            $warnings.Add("[$name.csv baris $rowNum] Uraian kosong untuk kode '$kode'.")
        }

        $rec = [ordered]@{
            k = $kode
            u = $uraian
            l = $kode.Length
        }

        $grup = $rawGrup.Trim()
        if (-not [string]::IsNullOrWhiteSpace($grup)) {
            $rec["g"] = $grup
        }

        $penj = $rawPenj.Trim()
        if (-not [string]::IsNullOrWhiteSpace($penj) -and $penj -ne "-") {
            $rec["p"] = $penj
        }

        $st = $rawStatus.Trim().ToLowerInvariant()
        switch ($st) {
            ""                { }
            "aktif"           { }
            "baru"            { $rec["nw"] = 1; $stats.baru++ }
            "baru 2025"       { $rec["nw"] = 1; $stats.baru++ }
            "nw"              { $rec["nw"] = 1; $stats.baru++ }
            "ubah"            { $rec["rv"] = 1; $stats.ubah++ }
            "diperbarui"      { $rec["rv"] = 1; $stats.ubah++ }
            "diperbarui 2025" { $rec["rv"] = 1; $stats.ubah++ }
            "rv"              { $rec["rv"] = 1; $stats.ubah++ }
            "nonaktif"        { $rec["x"]  = 1; $stats.nonaktif++ }
            "x"               { $rec["x"]  = 1; $stats.nonaktif++ }
            default           {
                $errors.Add("[$name.csv baris $rowNum] Status tidak dikenal ('$rawStatus') untuk kode '$kode'. Gunakan: aktif, baru, ubah, atau nonaktif.")
            }
        }

        $bcVal = $rawBc.Trim().ToLowerInvariant()
        switch ($bcVal) {
            ""         { }
            "advisory" { $rec["bc"] = "advisory"; $stats.bcAdv++ }
            "absolut"  { $rec["bc"] = "absolut";  $stats.bcAbs++ }
            default    {
                $errors.Add("[$name.csv baris $rowNum] Budget Control tidak dikenal ('$rawBc') untuk kode '$kode'. Gunakan: advisory, absolut, atau kosong.")
            }
        }

        $records.Add($rec)
    }

    if ($errors.Count -gt 0) {
        Write-Host ""
        Write-Host "GAGAL VALIDASI pada $name.csv ($($errors.Count) kesalahan):" -ForegroundColor Red
        $errors | Select-Object -First 20 | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
        if ($errors.Count -gt 20) {
            Write-Host "  ... dan $($errors.Count - 20) kesalahan lainnya." -ForegroundColor Yellow
        }
        throw "Perbaiki kesalahan di $name.csv lalu jalankan ulang script ini."
    }

    # Urutkan hierarkis berdasarkan string kode (Ordinal: 1, 11, 111, 1111, ...) tanpa PSObject wrapper
    $ordered = New-Object 'System.Collections.Generic.SortedDictionary[string, object]' ([System.StringComparer]::Ordinal)
    foreach ($recItem in $records) { $ordered[[string]$recItem["k"]] = $recItem }
    $arr = New-Object object[] $ordered.Count
    $ordered.Values.CopyTo($arr, 0)

    $jsonOut = $serializer.Serialize($arr)
    $destPath = Join-Path $publicData "$name.json"
    [System.IO.File]::WriteAllText($destPath, $jsonOut, $utf8NoBom)

    $sizeKb = [math]::Round((Get-Item $destPath).Length / 1KB, 1)
    Write-Host ("  [OK] {0,-8} : {1,5} akun | Baru: {2,2} | Diperbarui: {3,2} | Nonaktif: {4,2} | BC Adv/Abs: {5}/{6} | {7} KB (delimiter '{8}')" -f `
        $name.ToUpper(), $arr.Length, $stats.baru, $stats.ubah, $stats.nonaktif, $stats.bcAdv, $stats.bcAbs, $sizeKb, $delim) -ForegroundColor Green
    if ($warnings.Count -gt 0) {
        Write-Host ("       (Peringatan: {0} baris memiliki uraian kosong, mis. {1})" -f $warnings.Count, $warnings[0]) -ForegroundColor DarkYellow
    }
}

function Convert-ReferensiCsv {
    $csvPath = Join-Path $masterDir "referensi.csv"
    if (-not (Test-Path $csvPath)) {
        Write-Host "  [SKIP] referensi.csv tidak ditemukan." -ForegroundColor DarkYellow
        return
    }
    $delim = Detect-Delimiter $csvPath
    $rows = Import-Csv -Path $csvPath -Delimiter $delim -Encoding UTF8
    $items = New-Object System.Collections.Generic.List[object]

    foreach ($r in $rows) {
        $judul = if ($null -ne $r.judul) { ([string]$r.judul).Trim() } else { "" }
        if ([string]::IsNullOrWhiteSpace($judul)) { continue }
        $kodeDok = if ($null -ne $r.kode_dokumen) { ([string]$r.kode_dokumen).Trim() } else { "" }
        $ket = if ($null -ne $r.keterangan) { ([string]$r.keterangan).Trim() } else { "" }
        $entry = [ordered]@{ judul = $judul }
        if ($kodeDok) { $entry["kode"] = $kodeDok }
        if ($ket)     { $entry["keterangan"] = $ket }
        $items.Add($entry)
    }

    $destPath = Join-Path $publicData "referensi.json"
    $jsonOut = $serializer.Serialize($items.ToArray())
    [System.IO.File]::WriteAllText($destPath, $jsonOut, $utf8NoBom)
    Write-Host ("  [OK] REFERENSI: {0,5} dokumen regulasi -> public\data\referensi.json" -f $items.Count) -ForegroundColor Green
}

function Bump-ServiceWorkerVersion {
    if (-not (Test-Path $swPath)) { return }
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $newCache = "bas-kita-v$stamp"
    $swText = [System.IO.File]::ReadAllText($swPath, [System.Text.Encoding]::UTF8)
    $updated = [regex]::Replace($swText, "const CACHE_NAME = '[^']+';", "const CACHE_NAME = '$newCache';")
    if ($updated -ne $swText) {
        [System.IO.File]::WriteAllText($swPath, $updated, $utf8NoBom)
        Write-Host "  [OK] SW CACHE : $newCache" -ForegroundColor Cyan
    }
}

Write-Host ""
Write-Host "=== BAS Kita — Konversi & Validasi Data Master ===" -ForegroundColor Cyan
Convert-BasCsv "kas"
Convert-BasCsv "akrual"
Convert-ReferensiCsv
Bump-ServiceWorkerVersion

Write-Host ""
Write-Host "Selesai! Data siap di-deploy ke Cloudflare Pages:" -ForegroundColor White
Write-Host "  npx wrangler pages deploy public --project-name bas-kita" -ForegroundColor Gray
Write-Host ""
