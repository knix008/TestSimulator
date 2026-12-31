; What this installer does beyond Tauri's own:
; 1. The language is asked every time, before anything else.
; 2. A copy that is already installed is removed first, and the reader is asked whether its
;    settings go too. The answer "no" is the default.
; 3. Shortcuts on the desktop and in the Start menu are two checkboxes.
; 4. Uninstalling also removes the start-with-Windows entry and the search index.
;
; Tauri includes this file before it defines its own names, so they are spelled out here.
; test/suites/pages.js compares them with tauri.conf.json.

!define MUI_LANGDLL_ALWAYSSHOW
!include nsDialogs.nsh

!define MFE_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MyFileExplorer"
!define MFE_IDENTIFIER "com.shkwon.myfileexplorer"
!define MFE_RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"

Var MFE_DeleteData
Var MFE_Chosen
Var MFE_Desktop
Var MFE_StartMenu
Var MFE_DesktopBox
Var MFE_StartMenuBox

; Both come before the welcome page. The first only asks, in message boxes, and then skips itself.
Page custom MFE_PageRemovePrevious
Page custom MFE_PageShortcuts MFE_LeaveShortcuts

Function MFE_PageRemovePrevious
  StrCpy $MFE_DeleteData 0
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/UPDATE" $R1
  ${IfNot} ${Errors}
    Abort
  ${EndIf}
  ReadRegStr $R3 HKCU "${MFE_UNINSTKEY}" "UninstallString"
  ${If} $R3 != ""
    ${If} $LANGUAGE = 1042
      MessageBox MB_OKCANCEL|MB_ICONINFORMATION "이미 설치된 MyFileExplorer가 있습니다. 먼저 제거한 뒤 다시 설치합니다." IDOK mfe_ask
    ${Else}
      MessageBox MB_OKCANCEL|MB_ICONINFORMATION "MyFileExplorer is already installed. It will be removed first and then installed again." IDOK mfe_ask
    ${EndIf}
    Quit
  ${EndIf}
  mfe_ask:
  IfFileExists "$APPDATA\MyFileExplorer\settings.json" 0 mfe_remove
    ${If} $LANGUAGE = 1042
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "이전 설정(테마, 즐겨찾기, 창 위치)이 남아 있습니다. 삭제하시겠습니까?" IDNO mfe_remove
    ${Else}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Settings from before were found (theme, favorites, window places). Do you want to delete them?" IDNO mfe_remove
    ${EndIf}
    StrCpy $MFE_DeleteData 1
  mfe_remove:
  Call MFE_RemovePrevious
  ${If} ${Errors}
    ${If} $LANGUAGE = 1042
      MessageBox MB_ICONEXCLAMATION "설치된 MyFileExplorer를 제거하지 못했습니다. 트레이 메뉴에서 종료한 뒤 다시 실행해 주세요."
    ${Else}
      MessageBox MB_ICONEXCLAMATION "The installed MyFileExplorer could not be removed. Exit it from its tray menu and run this installer again."
    ${EndIf}
    Quit
  ${EndIf}
  Abort
FunctionEnd

; Runs the installed copy's own uninstaller and waits. Only files that installer wrote are
; removed; the folder itself goes only when nothing else is in it.
Function MFE_RemovePrevious
  ClearErrors
  ReadRegStr $R5 HKCU "${MFE_UNINSTKEY}" "UninstallString"
  ${If} $R5 != ""
    StrCpy $R7 $R5 1
    ${If} $R7 == '"'
      StrCpy $R5 $R5 "" 1
      ${StrLoc} $R7 $R5 '"' ">"
      StrCpy $R5 $R5 $R7
    ${EndIf}
    ${GetParent} $R5 $R8
    ; Keeps the start-with-Windows entry: the new copy takes it over.
    ReadRegStr $R6 HKCU "${MFE_RUNKEY}" "MyFileExplorer"
    ClearErrors
    ExecWait '"$R5" /S _?=$R8' $R9
    ClearErrors
    Delete "$R5"
    RMDir "$R8"
    ClearErrors
    ${If} ${FileExists} "$R8\myfileexplorer.exe"
      SetErrors
      Return
    ${EndIf}
    ${If} $R6 != ""
      WriteRegStr HKCU "${MFE_RUNKEY}" "MyFileExplorer" $R6
    ${EndIf}
  ${EndIf}
  ${If} $MFE_DeleteData = 1
    RMDir /r "$APPDATA\MyFileExplorer"
    RMDir /r "$LOCALAPPDATA\${MFE_IDENTIFIER}"
    DeleteRegValue HKCU "${MFE_RUNKEY}" "MyFileExplorer"
  ${EndIf}
  ClearErrors
FunctionEnd

Function MFE_PageShortcuts
  ${If} $MFE_Chosen != 1
    StrCpy $MFE_Desktop ${BST_CHECKED}
    StrCpy $MFE_StartMenu ${BST_CHECKED}
  ${EndIf}
  nsDialogs::Create 1018
  Pop $R0
  ${If} $R0 == error
    Abort
  ${EndIf}
  ${If} $LANGUAGE = 1042
    ${NSD_CreateLabel} 0 0 100% 12u "만들 바로가기를 선택하세요."
    Pop $R0
    ${NSD_CreateCheckbox} 0 20u 100% 12u "바탕 화면 바로가기"
    Pop $MFE_DesktopBox
    ${NSD_CreateCheckbox} 0 36u 100% 12u "시작 메뉴 바로가기"
    Pop $MFE_StartMenuBox
  ${Else}
    ${NSD_CreateLabel} 0 0 100% 12u "Choose the shortcuts to create."
    Pop $R0
    ${NSD_CreateCheckbox} 0 20u 100% 12u "Desktop shortcut"
    Pop $MFE_DesktopBox
    ${NSD_CreateCheckbox} 0 36u 100% 12u "Start menu shortcut"
    Pop $MFE_StartMenuBox
  ${EndIf}
  ${NSD_SetState} $MFE_DesktopBox $MFE_Desktop
  ${NSD_SetState} $MFE_StartMenuBox $MFE_StartMenu
  nsDialogs::Show
FunctionEnd

Function MFE_LeaveShortcuts
  ${NSD_GetState} $MFE_DesktopBox $MFE_Desktop
  ${NSD_GetState} $MFE_StartMenuBox $MFE_StartMenu
  StrCpy $MFE_Chosen 1
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  ; A silent install shows no page, so the previous copy is removed here and settings are kept.
  ${If} ${Silent}
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/UPDATE" $R1
    ${If} ${Errors}
      StrCpy $MFE_DeleteData 0
      Call MFE_RemovePrevious
    ${EndIf}
  ${EndIf}
  ; The page above decided, so Tauri makes no shortcuts of its own.
  ${If} $MFE_Chosen = 1
    StrCpy $NoShortcutMode 1
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $MFE_Chosen = 1
    ${If} $MFE_Desktop == ${BST_CHECKED}
      CreateShortCut "$DESKTOP\MyFileExplorer.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$DESKTOP\MyFileExplorer.lnk"
    ${EndIf}
    ${If} $MFE_StartMenu == ${BST_CHECKED}
      CreateShortCut "$SMPROGRAMS\MyFileExplorer.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\MyFileExplorer.lnk"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$DESKTOP\MyFileExplorer.lnk"
    Delete "$SMPROGRAMS\MyFileExplorer.lnk"
    DeleteRegValue HKCU "${MFE_RUNKEY}" "MyFileExplorer"
    RMDir /r "$LOCALAPPDATA\MyFileExplorer\index"
    RMDir "$LOCALAPPDATA\MyFileExplorer"
    ; The checkbox on the uninstaller's page.
    ${If} $DeleteAppDataCheckboxState = 1
      RMDir /r "$APPDATA\MyFileExplorer"
    ${EndIf}
  ${EndIf}
!macroend
