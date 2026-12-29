#define Product "Hermes Agent Standalone"
#define Bundle "..\release\win-unpacked"

[Setup]
AppId=com.nousresearch.hermes-bundled-standalone
AppName={#Product}
AppVersion={#Version} ({#Commit})
VersionInfoVersion={#Version}
DefaultDirName={localappdata}\Programs\HermesStandalone
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
WizardStyle=modern
SetupIconFile={#Bundle}\resources\icon.ico
UninstallDisplayIcon={app}\{#AppExe}
; The bundled CLI identifies Desktop by the single executable at the app root.
UninstallFilesDir={app}\uninstall
OutputDir=..\release\standalone
OutputBaseFilename=Hermes-Agent-{#Version}-{#Commit}-win-x64-Setup
Compression=lzma2/normal
SolidCompression=yes

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "{#Bundle}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\{#Product}"; Filename: "{app}\{#AppExe}"
Name: "{userdesktop}\{#Product}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,{#Product}}"; Flags: nowait postinstall skipifsilent
