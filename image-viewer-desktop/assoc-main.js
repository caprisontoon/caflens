// 파일 연결: 사용자가 고른 이미지 형식만 CafLens로 열리게 등록 (HKCU — 관리자 권한 필요 없음)
//  - ProgID CafLens.Image. 예전 이름 ImageViewer.Image 도 CafLens를 가리키게 같이 써 둠
//    (Windows 기본 앱으로 예전 이름을 골라 둔 형식이 백지 아이콘·열리지 않음이 되지 않게)
//  - .확장자\OpenWithProgids 에 등록 → "연결 프로그램" 목록에 나오고, Windows 가 다음 더블 클릭 때 고르라고 물어봄
//  - .확장자 기본값 → 다른 앱이 Windows 에서 '항상'으로 지정돼 있지 않으면 바로 CafLens로 열림
//  - 기본 앱 설정(Capabilities)에는 고른 형식만 나오게
// 레지스트리는 PowerShell 한 번 실행으로 읽고 씀 (형식마다 reg.exe 를 여러 번 부르면 느림)
const { app } = require('electron');
const { execFile } = require('child_process');
const path = require('path');

const PROGID = 'CafLens.Image';
const LEGACY_PROGID = 'ImageViewer.Image';
const EXTS = ['jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp', 'png', 'apng', 'gif', 'webp', 'avif', 'bmp', 'ico', 'cur', 'svg', 'tif', 'tiff', 'heic', 'heif'];

// 설치된 앱에서만 실제로 등록 (개발 실행은 IV_TEST_ASSOC=1 일 때만 — 개발용 electron.exe 가 등록되지 않게)
const supported = () => process.platform === 'win32' && (app.isPackaged || process.env.IV_TEST_ASSOC === '1');

function openCommand() {
  return app.isPackaged ? `"${process.execPath}" "%1"` : `"${process.execPath}" "${path.join(__dirname)}" "%1"`;
}
function iconPath() {
  return app.isPackaged ? path.join(process.resourcesPath, 'file-icon.ico') : path.join(__dirname, 'build', 'file-icon.ico');
}

function runPs(script, env) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(`$ErrorActionPreference='Stop'\n${script}`, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      env: { ...process.env, ...env }, windowsHide: true, timeout: 30000, maxBuffer: 1 << 20,
    }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n')[0]));
      else resolve(stdout);
    });
  });
}

// 확장자마다 { ours: CafLens가 등록돼 있음, def: 'ours' | 'other' | 'none' (지금 더블 클릭하면 여는 앱) }
const READ_PS = String.raw`
$p = $env:IV_PROGID; $r = @{}
foreach ($x in ($env:IV_EXTS -split ',')) {
  $cls = "HKCU:\Software\Classes\.$x"
  $ours = $false
  $ow = Get-ItemProperty -LiteralPath "$cls\OpenWithProgids" -ErrorAction SilentlyContinue
  if ($ow -and ($ow.PSObject.Properties.Name -contains $p)) { $ours = $true }
  $fe = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$x"
  $uc = $null
  # 최신 Windows 11은 사용자가 고른 기본 앱을 UserChoiceLatest\ProgId 하위 키에 저장하고,
  # 옛 UserChoice에는 예전 값(예: 사진 앱)이 남아 있을 수 있어 새 자리를 먼저 본다 (1.0.23)
  foreach ($k in 'UserChoiceLatest\ProgId', 'UserChoiceLatest', 'UserChoice') {
    $v = Get-ItemProperty -LiteralPath "$fe\$k" -ErrorAction SilentlyContinue
    if ($v -and $v.ProgId) { $uc = $v.ProgId; break }
  }
  $dk = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Software\Classes\.$x")
  $dv = if ($dk) { $dk.GetValue('') } else { $null }; if ($dk) { $dk.Close() }
  if ($uc) { $def = if ($uc -eq $p -or $uc -eq $env:IV_LEGACY -or $uc -like 'Applications\CafLens.exe') { 'ours' } else { 'other' } }
  elseif ($dv -eq $p) { $def = 'ours' } else { $def = 'none' }
  $r[$x] = @{ ours = $ours; def = $def }
}
$r | ConvertTo-Json -Compress
`;

const WRITE_PS = String.raw`
$p = $env:IV_PROGID; $root = 'HKCU:\Software\Classes'
$on = @($env:IV_ON -split ',' | Where-Object { $_ })
function Ensure($k) { if (-not (Test-Path -LiteralPath $k)) { New-Item -Path $k -Force | Out-Null } }
# 프로그램 정보 (ProgID · 연결 프로그램 · 기본 앱 설정)
Ensure "$root\$p\DefaultIcon"; Ensure "$root\$p\shell\open\command"
function SetDefault($sub, $v) { $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($sub); $k.SetValue('', $v); $k.Close() }
SetDefault "Software\Classes\$p" $env:IV_DESC
Set-ItemProperty -LiteralPath "$root\$p" -Name 'FriendlyTypeName' -Value $env:IV_DESC
SetDefault "Software\Classes\$p\DefaultIcon" $env:IV_ICON
SetDefault "Software\Classes\$p\shell\open\command" $env:IV_CMD
# 예전 ProgID도 CafLens를 가리키게 (연결 프로그램 목록에는 넣지 않음)
$l = $env:IV_LEGACY
SetDefault "Software\Classes\$l" $env:IV_DESC
SetDefault "Software\Classes\$l\DefaultIcon" $env:IV_ICON
SetDefault "Software\Classes\$l\shell\open\command" $env:IV_CMD
$cap = 'HKCU:\Software\CafLens\Capabilities'
Ensure "$cap\FileAssociations"
Set-ItemProperty -LiteralPath $cap -Name 'ApplicationName' -Value $env:IV_NAME
$app = "$root\Applications\CafLens.exe"
Ensure "$app\SupportedTypes"; Ensure "$app\shell\open\command"
Set-ItemProperty -LiteralPath $app -Name 'FriendlyAppName' -Value $env:IV_NAME
SetDefault "Software\Classes\Applications\CafLens.exe\shell\open\command" $env:IV_CMD
Ensure 'HKCU:\Software\RegisteredApplications'
Set-ItemProperty -LiteralPath 'HKCU:\Software\RegisteredApplications' -Name 'CafLens' -Value 'Software\CafLens\Capabilities'
foreach ($x in ($env:IV_EXTS -split ',')) {
  $cls = "$root\.$x"
  if ($on -contains $x) {
    Ensure "$cls\OpenWithProgids"
    New-ItemProperty -LiteralPath "$cls\OpenWithProgids" -Name $p -PropertyType String -Value '' -Force | Out-Null
    $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Software\Classes\.$x"); $k.SetValue('', $p); $k.Close()
    Set-ItemProperty -LiteralPath "$cap\FileAssociations" -Name ".$x" -Value $p
    Set-ItemProperty -LiteralPath "$app\SupportedTypes" -Name ".$x" -Value ''
  } else {
    Remove-ItemProperty -LiteralPath "$cls\OpenWithProgids" -Name $p -ErrorAction SilentlyContinue
    # 기본값(이름 없는 값)은 PowerShell 속성으로는 지워지지 않아 .NET 으로 직접
    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Software\Classes\.$x", $true)
    if ($k) { if ($k.GetValue('') -eq $p) { $k.DeleteValue('', $false) }; $k.Close() }
    Remove-ItemProperty -LiteralPath "$cap\FileAssociations" -Name ".$x" -ErrorAction SilentlyContinue
    Remove-ItemProperty -LiteralPath "$app\SupportedTypes" -Name ".$x" -ErrorAction SilentlyContinue
  }
}
# 탐색기 아이콘·연결 새로 고침
Add-Type -Namespace IV -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, uint f, System.IntPtr a, System.IntPtr b);'
[IV.Shell]::SHChangeNotify(0x08000000, 0, [System.IntPtr]::Zero, [System.IntPtr]::Zero)
`;

async function getAssoc() {
  if (!supported()) return { supported: false, exts: {} };
  const out = await runPs(READ_PS, { IV_PROGID: PROGID, IV_LEGACY: LEGACY_PROGID, IV_EXTS: EXTS.join(',') });
  return { supported: true, exts: JSON.parse(out || '{}') };
}

async function setAssoc(list) {
  if (!supported()) return { supported: false, exts: {} };
  const on = (Array.isArray(list) ? list : []).filter((x) => EXTS.includes(x));
  await runPs(WRITE_PS, {
    IV_PROGID: PROGID, IV_LEGACY: LEGACY_PROGID, IV_EXTS: EXTS.join(','), IV_ON: on.join(','),
    IV_CMD: openCommand(), IV_ICON: iconPath(), IV_NAME: 'CafLens', IV_DESC: '이미지 파일 (CafLens)',
  });
  return getAssoc();
}

module.exports = { getAssoc, setAssoc, EXTS };
