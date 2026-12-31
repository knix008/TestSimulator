; The Windows installer. `cargo xtask build win` compiles it with /DVERSION, /DPROGRAM, /DICON
; and /DOUTPUT. It installs for the current user only and never asks for more rights.
;
; 1. The language is asked every time, before anything else.
; 2. A copy that is already installed is removed first, and the reader is asked whether its
;    settings go too. The answer "no" is the default.
; 3. Shortcuts on the desktop and in the Start menu are two checkboxes.
; 4. Uninstalling also removes the start-with-Windows entry and the search index.
; 5. Only files this installer wrote are removed; a folder goes only when it is empty.

Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
RequestExecutionLevel user

!include MUI2.nsh
!include nsDialogs.nsh
!include LogicLib.nsh
!include FileFunc.nsh

!define NAME "MyFileExplorer"
!define EXE "myfileexplorer.exe"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NAME}"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
; Earlier versions kept the data of their built-in browser here.
!define OLDDATA "$LOCALAPPDATA\com.shkwon.myfileexplorer"

Name "${NAME}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\${NAME}"
InstallDirRegKey HKCU "${UNINSTKEY}" "InstallLocation"
BrandingText "${NAME} ${VERSION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "${NAME} Setup"
VIAddVersionKey "CompanyName" "SHKWON"
VIAddVersionKey "LegalCopyright" "SHKWON"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_LANGDLL_ALWAYSSHOW
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"

Var DeleteData
Var OnDesktop
Var OnStartMenu
Var DesktopBox
Var StartMenuBox
Var DataBox

; The first page only asks, in message boxes, and then skips itself.
Page custom RemovePreviousPage
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
Page custom ShortcutsPage LeaveShortcuts
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
UninstPage custom un.DataPage un.LeaveData
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Korean"

LangString AlreadyThere ${LANG_ENGLISH} "${NAME} is already installed. It will be removed first and then installed again."
LangString AlreadyThere ${LANG_KOREAN} "이미 설치된 ${NAME}가 있습니다. 먼저 제거한 뒤 다시 설치합니다."
LangString OldSettings ${LANG_ENGLISH} "Settings from before were found (theme, favorites, window places). Do you want to delete them?"
LangString OldSettings ${LANG_KOREAN} "이전 설정(테마, 즐겨찾기, 창 위치)이 남아 있습니다. 삭제하시겠습니까?"
LangString NotRemoved ${LANG_ENGLISH} "The installed ${NAME} could not be removed. Exit it from its tray menu and run this installer again."
LangString NotRemoved ${LANG_KOREAN} "설치된 ${NAME}를 제거하지 못했습니다. 트레이 메뉴에서 종료한 뒤 다시 실행해 주세요."
LangString ShortcutsTitle ${LANG_ENGLISH} "Shortcuts"
LangString ShortcutsTitle ${LANG_KOREAN} "바로가기"
LangString ShortcutsText ${LANG_ENGLISH} "Choose the shortcuts to create."
LangString ShortcutsText ${LANG_KOREAN} "만들 바로가기를 선택하세요."
LangString DesktopText ${LANG_ENGLISH} "Desktop shortcut"
LangString DesktopText ${LANG_KOREAN} "바탕 화면 바로가기"
LangString StartMenuText ${LANG_ENGLISH} "Start menu shortcut"
LangString StartMenuText ${LANG_KOREAN} "시작 메뉴 바로가기"
LangString RemoveTitle ${LANG_ENGLISH} "Remove ${NAME}"
LangString RemoveTitle ${LANG_KOREAN} "${NAME} 제거"
LangString RemoveText ${LANG_ENGLISH} "${NAME} will be removed from this computer. Your own files stay as they are."
LangString RemoveText ${LANG_KOREAN} "이 컴퓨터에서 ${NAME}를 제거합니다. 내 파일은 그대로 남습니다."
LangString DataText ${LANG_ENGLISH} "Also delete the settings (theme, favorites, window places)"
LangString DataText ${LANG_KOREAN} "설정(테마, 즐겨찾기, 창 위치)도 삭제"

; Lets the running program save and end. Its exe is free when it can be renamed.
!macro EndProgram un
Function ${un}EndProgram
  ${IfNot} ${FileExists} "$INSTDIR\${EXE}"
    Return
  ${EndIf}
  ExecWait '"$INSTDIR\${EXE}" --quit'
  ${For} $R1 1 20
    ClearErrors
    Rename "$INSTDIR\${EXE}" "$INSTDIR\${EXE}.old"
    ${IfNot} ${Errors}
      Rename "$INSTDIR\${EXE}.old" "$INSTDIR\${EXE}"
      ClearErrors
      Return
    ${EndIf}
    Sleep 200
  ${Next}
  ClearErrors
FunctionEnd
!macroend
!insertmacro EndProgram ""
!insertmacro EndProgram "un."

Function .onInit
  StrCpy $DeleteData 0
  StrCpy $OnDesktop ${BST_CHECKED}
  StrCpy $OnStartMenu ${BST_CHECKED}
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd

Function RemovePreviousPage
  ReadRegStr $R3 HKCU "${UNINSTKEY}" "UninstallString"
  ${If} $R3 != ""
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "$(AlreadyThere)" IDOK ask
    Quit
  ${EndIf}
  ask:
  ${If} ${FileExists} "$APPDATA\${NAME}\settings.json"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(OldSettings)" IDNO remove
    StrCpy $DeleteData 1
  ${EndIf}
  remove:
  Call RemovePrevious
  ${If} ${Errors}
    MessageBox MB_ICONEXCLAMATION "$(NotRemoved)"
    Quit
  ${EndIf}
  Abort
FunctionEnd

; Runs the installed copy's own uninstaller and waits. The start-with-Windows entry is kept,
; because the new copy takes it over.
Function RemovePrevious
  ClearErrors
  ReadRegStr $R5 HKCU "${UNINSTKEY}" "UninstallString"
  ${If} $R5 != ""
    StrCpy $R7 $R5 1
    ${If} $R7 == '"'
      StrCpy $R5 $R5 -1 1
    ${EndIf}
    ${GetParent} $R5 $R8
    ReadRegStr $R6 HKCU "${RUNKEY}" "${NAME}"
    ClearErrors
    ExecWait '"$R5" /S _?=$R8'
    ClearErrors
    ${If} ${FileExists} "$R8\${EXE}"
      SetErrors
      Return
    ${EndIf}
    Delete "$R5"
    RMDir "$R8"
    ${If} $R6 != ""
      WriteRegStr HKCU "${RUNKEY}" "${NAME}" $R6
    ${EndIf}
  ${EndIf}
  ${If} $DeleteData = 1
    RMDir /r "$APPDATA\${NAME}"
    DeleteRegValue HKCU "${RUNKEY}" "${NAME}"
  ${EndIf}
  RMDir /r "${OLDDATA}"
  ClearErrors
FunctionEnd

Function ShortcutsPage
  !insertmacro MUI_HEADER_TEXT "$(ShortcutsTitle)" "$(ShortcutsText)"
  nsDialogs::Create 1018
  Pop $R0
  ${If} $R0 == error
    Abort
  ${EndIf}
  ${NSD_CreateCheckbox} 0 8u 100% 12u "$(DesktopText)"
  Pop $DesktopBox
  ${NSD_CreateCheckbox} 0 26u 100% 12u "$(StartMenuText)"
  Pop $StartMenuBox
  ${NSD_SetState} $DesktopBox $OnDesktop
  ${NSD_SetState} $StartMenuBox $OnStartMenu
  nsDialogs::Show
FunctionEnd

Function LeaveShortcuts
  ${NSD_GetState} $DesktopBox $OnDesktop
  ${NSD_GetState} $StartMenuBox $OnStartMenu
FunctionEnd

Section
  ; A silent install shows no page, so the copy before it is removed here and settings stay.
  ${If} ${Silent}
    Call RemovePrevious
    ${If} ${Errors}
      SetErrorLevel 2
      Abort
    ${EndIf}
  ${EndIf}
  Call EndProgram
  SetOutPath "$INSTDIR"
  File "/oname=${EXE}" "${PROGRAM}"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  ${If} $OnDesktop = ${BST_CHECKED}
    CreateShortCut "$DESKTOP\${NAME}.lnk" "$INSTDIR\${EXE}"
  ${EndIf}
  ${If} $OnStartMenu = ${BST_CHECKED}
    CreateShortCut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${EXE}"
  ${EndIf}
  ; An entry kept from the copy before may name another folder.
  ReadRegStr $R6 HKCU "${RUNKEY}" "${NAME}"
  ${If} $R6 != ""
    WriteRegStr HKCU "${RUNKEY}" "${NAME}" '"$INSTDIR\${EXE}" --login'
  ${EndIf}
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "SHKWON"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/M=*.exe /S=0K /G=0" $0 $1 $2
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" $0
SectionEnd

Function un.onInit
  StrCpy $DeleteData 0
FunctionEnd

Function un.DataPage
  !insertmacro MUI_HEADER_TEXT "$(RemoveTitle)" ""
  nsDialogs::Create 1018
  Pop $R0
  ${If} $R0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 24u "$(RemoveText)"
  Pop $R0
  ${NSD_CreateCheckbox} 0 32u 100% 12u "$(DataText)"
  Pop $DataBox
  nsDialogs::Show
FunctionEnd

Function un.LeaveData
  ${NSD_GetState} $DataBox $DeleteData
FunctionEnd

Section "Uninstall"
  Call un.EndProgram
  Delete "$INSTDIR\${EXE}"
  ${If} ${FileExists} "$INSTDIR\${EXE}"
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION "$(NotRemoved)"
    ${EndIf}
    SetErrorLevel 2
    Abort
  ${EndIf}
  Delete "$INSTDIR\uninstall.exe"
  Delete "$DESKTOP\${NAME}.lnk"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  DeleteRegValue HKCU "${RUNKEY}" "${NAME}"
  DeleteRegKey HKCU "${UNINSTKEY}"
  RMDir /r "$LOCALAPPDATA\${NAME}\index"
  RMDir "$LOCALAPPDATA\${NAME}"
  RMDir "$INSTDIR"
  ${If} $DeleteData = 1
    RMDir /r "$APPDATA\${NAME}"
  ${EndIf}
SectionEnd
