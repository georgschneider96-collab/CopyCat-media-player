# CopyCat media player - Undo everything register_associations.ps1 set up for the current user.
#
# Removes: file associations and context-menu entries, the CopyCat ProgIDs, the Default Apps registration,
# per-user VLC overrides that point at CopyCat (VLC's own registration applies again), the old copycat://
# URL protocol, the "LaunchCopyCat" scheduled task, the global "copycat" command and the Antigravity skill.
# Only touches entries that belong to CopyCat. Your media files and settings inside the app are not touched.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File bin\unregister_associations.ps1
#         add -KeepDesktopShortcut to leave the desktop shortcut in place

param(
    [switch]$KeepDesktopShortcut
)

$ErrorActionPreference = 'SilentlyContinue'

function Remove-KeyIfPresent([string]$keyPath) {
    if (Test-Path $keyPath) {
        Remove-Item -Path $keyPath -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "Removed $keyPath" -ForegroundColor DarkGray
    }
}

function Get-DefaultValue([string]$keyPath) {
    return (Get-ItemProperty -Path $keyPath -ErrorAction SilentlyContinue).'(default)'
}

Write-Host "Removing CopyCat media player integration for $env:USERNAME..." -ForegroundColor Cyan

$extensions = @(
    '.mp4', '.mkv', '.avi', '.mov', '.webm', '.wmv', '.flv', '.m4v', '.ts', '.m2ts',
    '.mpg', '.mpeg', '.vob', '.ogv', '.3gp',
    '.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus'
)
$copycatProgIds = @('CopyCat.Video', 'CopyCat.Audio')

# 1. ProgIDs, context menus, Default Apps registration
foreach ($progId in $copycatProgIds) {
    Remove-KeyIfPresent "HKCU:\Software\Classes\$progId"
}
Remove-KeyIfPresent "HKCU:\Software\Classes\SystemFileAssociations\video\shell\CopyCat"
Remove-KeyIfPresent "HKCU:\Software\Classes\SystemFileAssociations\audio\shell\CopyCat"
Remove-KeyIfPresent "HKCU:\Software\Classes\Directory\shell\CopyCat"
Remove-KeyIfPresent "HKCU:\Software\Classes\Directory\Background\shell\CopyCat"
Remove-KeyIfPresent "HKCU:\Software\CopyCat Media Player"
Remove-ItemProperty -Path "HKCU:\Software\RegisteredApplications" -Name 'CopyCat Media Player' -ErrorAction SilentlyContinue

# 2. Applications\<exe> keys and "Open with" lists
foreach ($parent in @(
    "HKCU:\Software\Classes\Applications",
    "HKCU:\Software\Classes\SystemFileAssociations\video\OpenWithList",
    "HKCU:\Software\Classes\SystemFileAssociations\audio\OpenWithList"
)) {
    if (Test-Path $parent) {
        Get-ChildItem -Path $parent -ErrorAction SilentlyContinue |
            Where-Object { $_.PSChildName -like '*CopyCat*' } |
            ForEach-Object { Remove-KeyIfPresent $_.PSPath }
    }
}

# 3. Per-extension entries
foreach ($ext in $extensions) {
    $extKey = "HKCU:\Software\Classes\$ext"
    if (Test-Path $extKey) {
        if ($copycatProgIds -contains (Get-DefaultValue $extKey)) {
            Remove-ItemProperty -Path $extKey -Name '(default)' -ErrorAction SilentlyContinue
        }
        foreach ($progId in $copycatProgIds) {
            Remove-ItemProperty -Path "$extKey\OpenWithProgids" -Name $progId -ErrorAction SilentlyContinue
        }
    }

    $explorerExt = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$ext"
    foreach ($progId in $copycatProgIds) {
        Remove-ItemProperty -Path "$explorerExt\OpenWithProgids" -Name $progId -ErrorAction SilentlyContinue
    }
    $owl = "$explorerExt\OpenWithList"
    if (Test-Path $owl) {
        $props = (Get-ItemProperty -Path $owl -ErrorAction SilentlyContinue).PSObject.Properties |
            Where-Object { $_.Name -match '^[a-z]$' }
        $removed = @()
        foreach ($p in $props) {
            if ([string]$p.Value -like '*CopyCat*') {
                Remove-ItemProperty -Path $owl -Name $p.Name -ErrorAction SilentlyContinue
                $removed += $p.Name
            }
        }
        if ($removed.Count -gt 0) {
            $mru = (Get-ItemProperty -Path $owl -ErrorAction SilentlyContinue).MRUList
            if ($mru) {
                foreach ($letter in $removed) { $mru = $mru.Replace($letter, '') }
                Set-ItemProperty -Path $owl -Name 'MRUList' -Value $mru
            }
        }
    }

    # Per-user VLC override that an earlier CopyCat version wrote: remove only if it points at CopyCat
    $vlcProgId = "HKCU:\Software\Classes\VLC.$($ext.TrimStart('.'))"
    if (Test-Path $vlcProgId) {
        $vlcCmd = Get-DefaultValue "$vlcProgId\shell\open\command"
        $vlcName = Get-DefaultValue $vlcProgId
        if (($vlcCmd -and $vlcCmd -match 'CopyCat') -or ($vlcName -and $vlcName -match '^CopyCat')) {
            Remove-KeyIfPresent $vlcProgId
        }
    }
}

# 4. copycat:// URL protocol (only if it belongs to CopyCat)
$urlKey = "HKCU:\Software\Classes\copycat"
if ((Get-DefaultValue "$urlKey\shell\open\command") -match 'CopyCat') {
    Remove-KeyIfPresent $urlKey
}

# 5. Scheduled task
if (Get-ScheduledTask -TaskName 'LaunchCopyCat' -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName 'LaunchCopyCat' -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed scheduled task LaunchCopyCat" -ForegroundColor DarkGray
}

# 6. Global "copycat" command
$winAppsDir = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps"
foreach ($f in @('copycat.cmd', 'copycat.ps1')) {
    $target = Join-Path $winAppsDir $f
    if ((Test-Path $target) -and ((Get-Content -Path $target -Raw -ErrorAction SilentlyContinue) -match 'copycat|CopyCat')) {
        Remove-Item -Path $target -Force -ErrorAction SilentlyContinue
        Write-Host "Removed $target" -ForegroundColor DarkGray
    }
}

# 7. Antigravity skill
$skillDir = Join-Path $env:USERPROFILE ".gemini\config\skills\copycat-player"
if (Test-Path (Join-Path $skillDir "SKILL.md")) {
    Remove-Item -Path $skillDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "Removed $skillDir" -ForegroundColor DarkGray
}

# 8. Desktop shortcut (optional)
if (-not $KeepDesktopShortcut) {
    $desktopPath = [System.Environment]::GetFolderPath('Desktop')
    $lnk = Join-Path $desktopPath "CopyCat Media Player.lnk"
    if (Test-Path $lnk) {
        Remove-Item -Path $lnk -Force -ErrorAction SilentlyContinue
        Write-Host "Removed $lnk" -ForegroundColor DarkGray
    }
}

# 9. Tell Explorer that associations changed
try {
    $code = @"
using System;
using System.Runtime.InteropServices;
public class ShellNotifyUndo {
    [DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@
    Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue
    [ShellNotifyUndo]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
} catch {}

Write-Host "Done. If Windows still opens a file type with CopyCat, pick another app once via 'Open with'." -ForegroundColor Green
