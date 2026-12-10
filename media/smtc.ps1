# 讀取 Windows「系統媒體傳輸控制」(SMTC)：YouTube Music（瀏覽器或 PWA）播放時，
# 標題、歌手、封面、播放進度都會出現在這裡。每 0.5 秒輸出一行 JSON 給 Electron。
# 從 stdin 接收指令：{"c":"toggle"|"next"|"prev"|"seek","arg":毫秒}
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, [Type]$type) {
    $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
    [void]$task.Wait(5000)
    return $task.Result
}

[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]

$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if (-not $mgr) { [Console]::Out.WriteLine('{"type":"error","message":"SMTC unavailable"}'); Start-Sleep 5; exit 1 }

$filter = $env:DI_SOURCE_FILTER

# 挑選要顯示的媒體來源：
# 1. 使用者在靈動島按「切換來源」釘選的來源（直到它從播放變成暫停為止）
# 2. 正在播放的來源中，最近才開始播放的那個（例如暫停 Twitch 後會自動切回 YouTube Music）
# 3. 都沒在播放時，維持上一次顯示的來源
$playStart = @{}
$script:pinned = $null
$script:pinnedPlayed = $false
$script:lastShown = $null
$script:sessionIds = @()
$script:lastSessionsSig = ''
$script:posSid = ''
$script:posModel = 'unknown'
$script:lastRaw = $null
$script:lastLut = $null
$script:rawSince = [DateTimeOffset]::Now

function Pick-Session {
    $sessions = @($mgr.GetSessions())
    $now = [DateTime]::UtcNow
    $playingIds = @()
    $sig = @()
    foreach ($x in $sessions) {
        $id = $x.SourceAppUserModelId
        $st = [int]$x.GetPlaybackInfo().PlaybackStatus
        $sig += "${id}:$($statusNames[$st])"
        if ($st -eq 4) {
            if (-not $playStart.ContainsKey($id)) { $playStart[$id] = $now }
            $playingIds += $id
        } else { $playStart.Remove($id) }
    }
    $script:sessionIds = @($sessions | ForEach-Object { $_.SourceAppUserModelId } | Select-Object -Unique)
    $sigText = $sig -join ', '
    if ($sigText -ne $script:lastSessionsSig) {
        $script:lastSessionsSig = $sigText
        [Console]::Out.WriteLine((@{ type = 'sessions'; list = $sigText } | ConvertTo-Json -Compress))
    }
    $byId = { param($id) $sessions | Where-Object { $_.SourceAppUserModelId -eq $id } | Select-Object -First 1 }

    if ($filter) {
        $m = $sessions | Where-Object { $_.SourceAppUserModelId -match [regex]::Escape($filter) } | Select-Object -First 1
        if ($m) { return $m }
    }
    if ($script:pinned) {
        $p = & $byId $script:pinned
        $pPlaying = $playingIds -contains $script:pinned
        if ($pPlaying) { $script:pinnedPlayed = $true }
        if ($p -and -not ($script:pinnedPlayed -and -not $pPlaying -and $playingIds.Count -gt 0)) {
            $script:lastShown = $script:pinned
            return $p
        }
        $script:pinned = $null
    }
    if ($playingIds.Count -gt 0) {
        $best = $playingIds | Sort-Object { $playStart[$_] } -Descending | Select-Object -First 1
        $script:lastShown = $best
        return (& $byId $best)
    }
    if ($script:lastShown) {
        $l = & $byId $script:lastShown
        if ($l) { return $l }
    }
    $cur = $mgr.GetCurrentSession()
    if ($cur) { $script:lastShown = $cur.SourceAppUserModelId; return $cur }
    return $null
}

function Cycle-Session {
    $ids = $script:sessionIds
    if ($ids.Count -lt 2) { return }
    $i = [array]::IndexOf($ids, $script:lastShown)
    $script:pinned = $ids[($i + 1) % $ids.Count]
    $script:pinnedPlayed = $false
    $script:lastShown = $script:pinned
}

function Get-Thumb($props) {
    if (-not $props.Thumbnail) { return $null }
    $bytes = $null
    try {
        $stream = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
        if (-not $stream) { return $null }
        try {
            $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead([Windows.Storage.Streams.IInputStream]$stream)
            $ms = New-Object System.IO.MemoryStream
            $net.CopyTo($ms)
            $bytes = $ms.ToArray()
            $net.Dispose()
        } catch {
            $size = [uint32]$stream.Size
            if ($size -gt 0 -and $size -lt 8MB) {
                $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
                [void](Await ($reader.LoadAsync($size)) ([uint32]))
                $bytes = New-Object byte[] $size
                $reader.ReadBytes($bytes)
                $reader.Dispose()
            }
        }
        try { $stream.Dispose() } catch { }
    } catch {
        [Console]::Out.WriteLine((@{ type = 'thumb-error'; message = "$($_.Exception.Message)" } | ConvertTo-Json -Compress))
        return $null
    }
    if (-not $bytes -or $bytes.Length -lt 16) { return $null }
    $ct = 'image/jpeg'
    if ($bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50) { $ct = 'image/png' }
    elseif ($bytes[0] -eq 0x52 -and $bytes[1] -eq 0x49) { $ct = 'image/webp' }
    return "data:$ct;base64," + [Convert]::ToBase64String($bytes)
}

$statusNames = @{ 0 = 'closed'; 1 = 'opened'; 2 = 'changing'; 3 = 'stopped'; 4 = 'playing'; 5 = 'paused' }
$lastKey = ''
$thumb = $null
$keySince = [DateTime]::UtcNow
$thumbChecks = @(0, 1, 2, 3, 5, 8, 12, 20, 30)   # 換歌後第幾秒去讀封面
$thumbNext = 0
$current = $null
# 注意：Windows PowerShell 5.1 的 [Console]::In.ReadLineAsync() 其實是同步的，會卡住整個迴圈，
# 所以改用原始 stdin 串流的 ReadAsync（在背景執行緒讀取）。
$stdinStream = [Console]::OpenStandardInput()
$inBuf = New-Object byte[] 4096
$pending = ''
$readTask = $stdinStream.ReadAsync($inBuf, 0, $inBuf.Length)
$tick = 0
[Console]::Out.WriteLine('{"type":"ready"}')

while ($true) {
    # 指令
    while ($readTask.IsCompleted) {
        if ($readTask.IsFaulted -or $readTask.Result -le 0) { exit 0 }
        $pending += [System.Text.Encoding]::UTF8.GetString($inBuf, 0, $readTask.Result)
        $readTask = $stdinStream.ReadAsync($inBuf, 0, $inBuf.Length)
        while (($nl = $pending.IndexOf("`n")) -ge 0) {
            $line = $pending.Substring(0, $nl).Trim()
            $pending = $pending.Substring($nl + 1)
            if (-not $line) { continue }
            try {
                $cmd = $line | ConvertFrom-Json
                $s = $current
                if ($s) {
                    switch ($cmd.c) {
                        'toggle' { [void]$s.TryTogglePlayPauseAsync() }
                        'next'   { [void]$s.TrySkipNextAsync() }
                        'prev'   { [void]$s.TrySkipPreviousAsync() }
                        'seek'   { [void]$s.TryChangePlaybackPositionAsync([int64]([double]$cmd.arg * 10000)) }
                        'cycle'  { Cycle-Session; $tick = 0 }
                    }
                }
            } catch { }
        }
    }

    if ($tick % 5 -eq 0) {
        try {
            $s = Pick-Session
            $current = $s
            if (-not $s) {
                [Console]::Out.WriteLine('{"type":"state","has":false}')
                $lastKey = ''
            } else {
                $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
                $info = $s.GetPlaybackInfo()
                $tl = $s.GetTimelineProperties()
                $status = $statusNames[[int]$info.PlaybackStatus]
                $dur = $tl.EndTime.TotalMilliseconds - $tl.StartTime.TotalMilliseconds
                # 推算目前播放位置。瀏覽器回報進度的方式有兩種：
                #  A. 只在播放/暫停/跳轉時更新 Position，並附上更新時間 LastUpdatedTime → 位置 = Position + (現在 - 更新時間)
                #  B. 每秒都更新 Position，但 LastUpdatedTime 沒跟著更新 → 若照 A 算會重複加時間，歌詞就會跑太快
                # 所以先觀察：Position 自己在動而更新時間不變 → 判定為 B，改用「Position 最後一次變動的時間」來推算。
                $now = [DateTimeOffset]::Now
                $raw = $tl.Position.TotalMilliseconds
                $lut = $tl.LastUpdatedTime
                $sid = "$($s.SourceAppUserModelId)|$($props.Title)"
                if ($sid -ne $script:posSid) {
                    $script:posSid = $sid; $script:posModel = 'unknown'
                    $script:lastRaw = $null; $script:lastLut = $null; $script:rawSince = $now
                }
                if ($raw -ne $script:lastRaw) {
                    if ($null -ne $script:lastRaw -and $lut -eq $script:lastLut -and $status -eq 'playing') { $script:posModel = 'continuous' }
                    $script:lastRaw = $raw; $script:rawSince = $now
                } elseif ($status -eq 'playing' -and $script:posModel -eq 'unknown' -and ($now - $script:rawSince).TotalMilliseconds -gt 1500) {
                    $script:posModel = 'lut'
                }
                $script:lastLut = $lut
                $pos = $raw
                if ($status -eq 'playing') {
                    if ($script:posModel -eq 'continuous') {
                        $delta = ($now - $script:rawSince).TotalMilliseconds
                    } else {
                        $delta = ($now - $lut).TotalMilliseconds
                        if ($script:posModel -eq 'unknown' -and $delta -gt 1500) { $delta = 0 }  # 還沒判斷出來前，不亂加
                    }
                    if ($delta -gt 0 -and $delta -lt 3600000) { $pos += $delta }
                }
                if ($dur -gt 0 -and $pos -gt $dur) { $pos = $dur }

                $key = "$($props.Title)|$($props.Artist)"
                $out = [ordered]@{
                    type       = 'state'
                    has        = $true
                    app        = $s.SourceAppUserModelId
                    title      = $props.Title
                    artist     = $props.Artist
                    album      = $props.AlbumTitle
                    status     = $status
                    positionMs = [int64]$pos
                    durationMs = [int64]$dur
                    sessions   = $script:sessionIds.Count
                    posModel   = $script:posModel
                }
                # 瀏覽器常常先換歌名、過幾秒才換封面（甚至先給上一首的封面），
                # 所以換歌後 30 秒內會重讀幾次，封面有變就重新送出。
                if ($key -ne $lastKey) { $lastKey = $key; $thumb = $null; $keySince = [DateTime]::UtcNow; $thumbNext = 0 }
                $elapsed = ([DateTime]::UtcNow - $keySince).TotalSeconds
                if ($thumbNext -lt $thumbChecks.Count -and $elapsed -ge $thumbChecks[$thumbNext]) {
                    $thumbNext++
                    $t = Get-Thumb $props
                    if ($t -and $t -ne $thumb) { $thumb = $t; $out.thumb = $t }
                }
                [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress))
            }
        } catch {
            [Console]::Out.WriteLine((@{ type = 'state'; has = $false; error = "$($_.Exception.Message)" } | ConvertTo-Json -Compress))
        }
    }
    $tick++
    Start-Sleep -Milliseconds 100
}
