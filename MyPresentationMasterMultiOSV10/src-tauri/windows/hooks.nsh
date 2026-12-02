; MySpeechMaster installer hooks (included by Tauri's NSIS template).
;
; Before the new files go in (after the user pressed Install):
;  1. Saved data of a previous installation is found -> the user is asked whether to delete it:
;       %APPDATA%\${BUNDLEID}        window place, recovery (autosave) files
;       %LOCALAPPDATA%\${BUNDLEID}   WebView2 profile (settings, recent files, library cache)
;     The DB library (Documents\MySpeechMaster\library.db) is the user's own document: never touched.
;  2. A previous MySpeechMaster is removed completely: its uninstaller runs silently, then its
;     folder is deleted (only one installation at a time).
; After install: MySpeechMaster is offered in Explorer's "Open with" list for .pptx files, without
; taking the default away from the user's current program (Tauri's own file association would).
; Uninstall: the "Open with" entry is removed. The template's "delete app data" box removes the
; two folders above.
;
; Keep this file UTF-8 with BOM, or NSIS reads the Korean text as ANSI.

; Ask for the installer language (Korean / English) every time. Without this the template's
; MUI_LANGDLL_DISPLAY skips the question whenever an earlier install left its choice in
; HKCU\Software\SHKWON\MySpeechMaster "Installer Language" - that choice is now only the
; pre-selected entry. (This file is included before .onInit, where the dialog is shown.)
!define MUI_LANGDLL_ALWAYSSHOW

!define MSP_PPTX_PROGID "MySpeechMaster.pptx"

!macro NSIS_HOOK_PREINSTALL
  ; 1. Saved data
  ${If} ${FileExists} "$APPDATA\${BUNDLEID}\*.*"
  ${OrIf} ${FileExists} "$LOCALAPPDATA\${BUNDLEID}\*.*"
    ${If} $PassiveMode <> 1
    ${AndIfNot} ${Silent}
      StrCpy $R8 "Saved data from a previous MySpeechMaster installation was found (settings, recent files, window place, recovery files).$\r$\n$\r$\nDo you want to delete it?$\r$\n$\r$\nYes: start with clean settings.   No: keep it.$\r$\n$\r$\n(Presentations you saved and the library in Documents\MySpeechMaster are not affected.)"
      ${If} $LANGUAGE == 1042
        StrCpy $R8 "이전에 설치한 MySpeechMaster 가 저장한 사용자 데이터(설정, 최근 파일, 창 위치, 복구 파일)가 있습니다.$\r$\n$\r$\n삭제하시겠습니까?$\r$\n$\r$\n예: 설정을 처음부터 시작합니다.   아니요: 그대로 둡니다.$\r$\n$\r$\n(저장한 프레젠테이션과 문서\MySpeechMaster 의 라이브러리는 지우지 않습니다.)"
      ${EndIf}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 $R8 IDNO msp_keep_data
        DetailPrint "Deleting saved data"
        RMDir /r "$APPDATA\${BUNDLEID}"
        RMDir /r "$LOCALAPPDATA\${BUNDLEID}"
      msp_keep_data:
    ${EndIf}
  ${EndIf}

  ; 2. Previous MySpeechMaster
  ReadRegStr $R6 SHCTX "${MANUPRODUCTKEY}" ""
  ${If} $R6 != ""
  ${AndIf} ${FileExists} "$R6\uninstall.exe"
    DetailPrint "Removing the previous installation: $R6"
    ExecWait '"$R6\uninstall.exe" /S _?=$R6' $R5
    Delete "$R6\uninstall.exe"
    ; Only a folder of our own is deleted as a whole.
    ${GetFileName} "$R6" $R4
    ${If} $R4 == "${PRODUCTNAME}"
      RMDir /r "$R6"
    ${EndIf}
  ${EndIf}

  SetOutPath "$INSTDIR"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; .pptx: "Open with > MySpeechMaster" (OpenWithProgids), the default program stays as it is.
  WriteRegStr SHCTX "Software\Classes\${MSP_PPTX_PROGID}" "" "PPTX Presentation (MySpeechMaster)"
  WriteRegStr SHCTX "Software\Classes\${MSP_PPTX_PROGID}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\${MSP_PPTX_PROGID}\shell\open" "" "Open with ${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\${MSP_PPTX_PROGID}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\.pptx\OpenWithProgids" "${MSP_PPTX_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".pptx" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".spch" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".myspeech" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  ; .spch (and older .myspeech) documents: their own icon (Tauri registers the type with the app icon).
  ; spch.ico is a bundle resource (tauri.conf.json bundle.resources) installed next to the program.
  WriteRegStr SHCTX "Software\Classes\MySpeechMaster.Presentation\DefaultIcon" "" "$INSTDIR\spch.ico"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue SHCTX "Software\Classes\.pptx\OpenWithProgids" "${MSP_PPTX_PROGID}"
    DeleteRegKey /ifempty SHCTX "Software\Classes\.pptx\OpenWithProgids"
    DeleteRegKey SHCTX "Software\Classes\${MSP_PPTX_PROGID}"
    DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
    DeleteRegKey SHCTX "Software\Classes\MySpeechMaster.Presentation\DefaultIcon"
    DeleteRegKey /ifempty SHCTX "Software\Classes\MySpeechMaster.Presentation"
  ${EndIf}
!macroend
