#define Product "Hermes Light"
#define Bundle "apps\desktop\release\win-unpacked"
; Match the Electron light variant for Windows notifications.
#define ModelId "com.nousresearch.hermes-light"

[Setup]
AppId=io.github.levonlu.hermes-light
AppName={#Product}
AppVersion={#Version}
VersionInfoVersion={#Version}
SourceDir={#SourceRoot}
DefaultDirName={localappdata}\Programs\HermesLight
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
WizardStyle=modern
SetupIconFile={#Bundle}\resources\icon.ico
UninstallDisplayIcon={app}\{#Product}.exe
CloseApplications=no
RestartApplications=no
OutputDir=artifacts
OutputBaseFilename=Hermes-Light-{#Version}-win-x64-Setup
Compression=lzma2/max
SolidCompression=yes

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "{#Bundle}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "RUNNING.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "Start-Debian.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "scripts\debian.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "scripts\debian-ssh.sh"; DestDir: "{app}\scripts"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\{#Product}"; Filename: "{app}\{#Product}.exe"; AppUserModelID: "{#ModelId}"
Name: "{userdesktop}\{#Product}"; Filename: "{app}\{#Product}.exe"; AppUserModelID: "{#ModelId}"; Tasks: desktopicon
