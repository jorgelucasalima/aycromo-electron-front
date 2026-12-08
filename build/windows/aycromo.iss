; Instalador do Aycromo para Windows (Inno Setup 6).
;
; O Setup.exe do Squirrel não comporta o pacote do Aycromo (~1 GB com o motor
; Python embutido): o executável sai com poucas centenas de KB, sem o app dentro.
; Por isso o instalador do Windows é gerado com o Inno Setup, a partir da pasta
; que o `electron-forge make` deixa em out\aycromo-win32-x64.
;
; Uso (no CI): iscc /DAppVersion=1.0.0 build\windows\aycromo.iss

; SourceDir: pasta do app empacotado. No CI ela é mapeada numa unidade curta
; (subst), porque alguns arquivos de licença do PyTorch passam do limite de 260
; caracteres de caminho do Windows quando somados ao caminho do repositório.
#ifndef SourceDir
  #define SourceDir "..\..\out\aycromo-win32-x64"
#endif

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

[Setup]
AppId={{64CF6AA0-1599-4B42-9BEA-B6FF81523DF4}
AppName=Aycromo
AppVersion={#AppVersion}
AppPublisher=Jorge Lima
AppPublisherURL=https://github.com/jorgelucasalima/aycromo-electron-front
DefaultDirName={autopf}\Aycromo
DefaultGroupName=Aycromo
DisableProgramGroupPage=yes
; Instala para o usuário atual sem pedir administrador; o usuário pode escolher
; instalar para todos na tela inicial.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\..\out\make\inno
OutputBaseFilename=aycromo-setup-{#AppVersion}
SetupIconFile=..\icon.ico
UninstallDisplayIcon={app}\aycromo.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Aycromo"; Filename: "{app}\aycromo.exe"
Name: "{autodesktop}\Aycromo"; Filename: "{app}\aycromo.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\aycromo.exe"; Description: "{cm:LaunchProgram,Aycromo}"; Flags: nowait postinstall skipifsilent
