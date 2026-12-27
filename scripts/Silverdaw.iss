#if Ver < 0x06060000
  #error Silverdaw requires Inno Setup 6.6 or later.
#endif

#define Product "Silverdaw"
#define WindowsAppId "com.silverdaw.app"
#define Resources "..\frontend\resources"
#define WizardWelcome Resources + "\wizard-welcome.png"
#define WizardHeader Resources + "\wizard-header.png"
#define ProjectType "Silverdaw.Project"
#define WinMLDir AppSource + "\resources\backend\winml"

[Setup]
SignTool=SilverdawRelease
SignedUninstaller=yes
SignToolRetryCount=0
AppId={#WindowsAppId}
AppName={#Product}
AppVersion={#ProductVersion}
AppPublisher={#Product}
VersionInfoVersion={#ProductVersion}
DefaultDirName={userpf}\{#Product}
DefaultGroupName={#Product}
UsePreviousGroup=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
#if FileExists(WinMLDir + "\Microsoft.Windows.AI.MachineLearning.dll")
LicenseFile={#WinMLDir}\license.txt
#endif
SetupIconFile={#Resources}\icons\icon.ico
DisableWelcomePage=no
WizardStyle=modern dynamic polar
WizardImageFile={#WizardWelcome}
WizardImageFileDynamicDark={#WizardWelcome}
WizardSmallImageFile={#WizardHeader}
WizardSmallImageFileDynamicDark={#WizardHeader}
WizardImageBackColor=#eaf2f8
WizardImageBackColorDynamicDark=#203043
UninstallDisplayName={#Product}
UninstallDisplayIcon={app}\{#Product}.exe
ChangesAssociations=yes
SolidCompression=yes

[Messages]
WizardLicense=Microsoft Windows ML Runtime licence
LicenseLabel3=These terms apply to the bundled Microsoft Windows ML Runtime only. Silverdaw is licensed separately under the GNU AGPL v3 or later.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#AppSource}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Resources}\icons\silverdaw-file.ico"; DestDir: "{app}\resources"; Flags: ignoreversion

[Registry]
Root: HKCU; Subkey: "Software\Classes\.silverdaw\OpenWithProgids"; ValueType: string; ValueName: "{#ProjectType}"; ValueData: ""; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\{#ProjectType}"; ValueType: string; ValueData: "Silverdaw Project"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\{#ProjectType}\DefaultIcon"; ValueType: string; ValueData: """{app}\resources\silverdaw-file.ico"",0"
Root: HKCU; Subkey: "Software\Classes\{#ProjectType}\shell\open\command"; ValueType: string; ValueData: """{app}\{#Product}.exe"" ""%1"""

[Icons]
Name: "{group}\{#Product}"; Filename: "{app}\{#Product}.exe"; WorkingDir: "{app}"; AppUserModelID: "{#WindowsAppId}"
Name: "{group}\{cm:UninstallProgram,{#Product}}"; Filename: "{uninstallexe}"; Flags: preventpinning
Name: "{userdesktop}\{#Product}"; Filename: "{app}\{#Product}.exe"; WorkingDir: "{app}"; AppUserModelID: "{#WindowsAppId}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#Product}.exe"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,{#Product}}"; Flags: postinstall nowait skipifsilent; Check: IsFirstInstall

[Code]
const
  UninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#WindowsAppId}_is1';
  ElevatedSetupMessage = 'Silverdaw installs for your Windows account. Close Setup and open it again without using "Run as administrator".';

var
  MaintenancePage: TInputOptionWizardPage;
  InstalledDir: String;
  UninstallerStarted: Boolean;

function InitializeSetup: Boolean;
begin
  { Never run a per-user uninstaller or write to a user-controlled path elevated. }
  Result := not IsAdmin;
  if not Result then begin
    Log(ElevatedSetupMessage);
    if not WizardSilent then
      SuppressibleMsgBox(ElevatedSetupMessage, mbError, MB_OK, IDOK);
  end;
end;

function RegisteredInstallDir: String;
begin
  if not RegQueryStringValue(HKCU64, UninstallKey, 'Inno Setup: App Path', Result) then
    Result := '';
end;

function IsFirstInstall: Boolean;
begin
  Result := InstalledDir = '';
end;

function IsSameVersion: Boolean;
var
  Version: String;
begin
  Result := RegQueryStringValue(HKCU64, UninstallKey, 'DisplayVersion', Version) and
    (Version = '{#ProductVersion}');
end;

procedure InitializeWizard;
begin
  InstalledDir := RegisteredInstallDir;
  if WizardSilent or IsFirstInstall or not IsSameVersion then Exit;
  MaintenancePage := CreateInputOptionPage(wpWelcome,
    'Repair or remove Silverdaw',
    'Silverdaw {#ProductVersion} is already installed for this Windows account.',
    'Repair restores missing or damaged application files. Remove opens the uninstaller for confirmation. ' +
    'Both options keep your projects and preferences.', True, False);
  MaintenancePage.Add('&Repair Silverdaw');
  MaintenancePage.Add('Re&move Silverdaw');
  MaintenancePage.SelectedValueIndex := 0;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (MaintenancePage <> nil) and (PageID = wpSelectDir);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Uninstaller: String;
  ErrorCode: Integer;
begin
  Result := True;
  if MaintenancePage = nil then Exit;
  if CurPageID <> MaintenancePage.ID then Exit;
  Result := False;
  if not IsSameVersion or (CompareText(RegisteredInstallDir, InstalledDir) <> 0) then begin
    MsgBox('The installed copy has changed. Close Setup and run it again.', mbError, MB_OK);
    Exit;
  end;
  if MaintenancePage.SelectedValueIndex = 0 then begin
    WizardForm.DirEdit.Text := InstalledDir;
    Result := True;
    Exit;
  end;

  RegQueryStringValue(HKCU64, UninstallKey, 'UninstallString', Uninstaller);
  Uninstaller := RemoveQuotes(Uninstaller);
  if (CompareText(ExtractFileDir(Uninstaller), InstalledDir) <> 0) or
     not WildcardMatch(Lowercase(ExtractFileName(Uninstaller)), 'unins???.exe') or
     not FileExists(Uninstaller) then begin
    MsgBox('The uninstaller could not be found. Choose Repair first, then run Setup again to remove Silverdaw.', mbError, MB_OK);
    Exit;
  end;
  if not Exec(Uninstaller, '', InstalledDir, SW_SHOWNORMAL, ewNoWait, ErrorCode) then begin
    MsgBox('Could not open the uninstaller: ' + SysErrorMessage(ErrorCode), mbError, MB_OK);
    Exit;
  end;
  UninstallerStarted := True;
  WizardForm.Close;
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if UninstallerStarted then Confirm := False;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (MaintenancePage <> nil) and (CurPageID = wpReady) then begin
    WizardForm.PageNameLabel.Caption := 'Ready to repair';
    WizardForm.PageDescriptionLabel.Caption := 'Setup will restore the Silverdaw application files.';
    WizardForm.ReadyLabel.Caption := 'Choose Repair to reinstall Silverdaw in its existing folder.';
    WizardForm.NextButton.Caption := '&Repair';
  end;
end;
