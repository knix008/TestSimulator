; MyFaceTalk installer hooks (Tauri NSIS).
; Keep this file UTF-8 with BOM, or NSIS reads the Korean and Japanese text as ANSI.
;
; Before installing:
;   1. A copy that is already installed is removed completely first: its own uninstaller runs silently,
;      then whatever is left of its folder goes. The new copy is installed into a clean folder.
;   2. Data a previous copy left (settings, contacts, call history, messages, recordings and the WebView
;      profile, in %APPDATA% and %LOCALAPPDATA%\${BUNDLEID}) is deleted only if the user says yes.
;
; The language picked on the installer's first page becomes the app's language on its next start:
; it is written to install-language.txt next to the program, and the app applies it once per install
; (a language chosen later inside the app is kept until the next install).

!macro MFT_UNQUOTE VAR
  StrCpy $R9 ${VAR} 1
  ${If} $R9 == '"'
    StrCpy ${VAR} ${VAR} "" 1
    StrCpy ${VAR} ${VAR} -1
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; ---- 1. remove the installed copy completely ----
  ReadRegStr $R0 SHCTX "${UNINSTKEY}" "UninstallString"
  ReadRegStr $R1 SHCTX "${UNINSTKEY}" "InstallLocation"
  !insertmacro MFT_UNQUOTE $R0
  !insertmacro MFT_UNQUOTE $R1
  ${If} $R1 == ""
  ${AndIf} $R0 != ""
    ${GetParent} $R0 $R1
  ${EndIf}
  StrLen $R2 $R1
  ; Only a real program folder (never an empty path or a drive root) is touched.
  ${If} $R2 > 3
  ${AndIf} ${FileExists} "$R1\${MAINBINARYNAME}.exe"
    !insertmacro CheckIfAppIsRunning "$R1\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    DetailPrint "Removing the installed ${PRODUCTNAME}: $R1"
    ; Out of the folder first, so it can be deleted.
    SetOutPath $TEMP
    ${If} ${FileExists} "$R0"
      ; _?= runs the uninstaller in place and waits for it.
      ExecWait '"$R0" /S _?=$R1'
      Delete "$R0"
    ${EndIf}
    RMDir /r "$R1"
    Delete "$DESKTOP\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    DeleteRegKey SHCTX "${UNINSTKEY}"
    SetOutPath $INSTDIR
  ${EndIf}

  ; ---- 2. the user's data: ask ----
  ${If} ${FileExists} "$APPDATA\${BUNDLEID}\*.*"
  ${OrIf} ${FileExists} "$LOCALAPPDATA\${BUNDLEID}\*.*"
    ${If} $PassiveMode <> 1
    ${AndIfNot} ${Silent}
      StrCpy $R8 "${PRODUCTNAME} data from a previous installation was found:$\nsettings, contacts, call history, messages and saved call recordings.$\n$\nDelete it and start fresh?$\n(No keeps it, and the new installation uses it.)"
      ${If} $LANGUAGE == 1042
        StrCpy $R8 "이전에 설치한 ${PRODUCTNAME} 의 사용자 데이터가 있습니다:$\n설정, 연락처, 통화 기록, 메시지, 저장된 통화 녹화.$\n$\n삭제하고 처음부터 시작할까요?$\n(아니요를 누르면 그대로 두고 새로 설치한 프로그램이 이어서 사용합니다.)"
      ${ElseIf} $LANGUAGE == 1041
        StrCpy $R8 "以前にインストールした ${PRODUCTNAME} のユーザーデータがあります:$\n設定、連絡先、通話履歴、メッセージ、保存した通話の録画。$\n$\n削除して最初から始めますか?$\n(いいえを選ぶと残し、新しくインストールしたプログラムがそのまま使います。)"
      ${EndIf}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 $R8 IDNO mft_keep_data
        SetOutPath $TEMP
        RMDir /r "$APPDATA\${BUNDLEID}"
        RMDir /r "$LOCALAPPDATA\${BUNDLEID}"
        SetOutPath $INSTDIR
      mft_keep_data:
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  StrCpy $0 "en"
  ${If} $LANGUAGE == 1042
    StrCpy $0 "ko"
  ${ElseIf} $LANGUAGE == 1041
    StrCpy $0 "ja"
  ${EndIf}
  FileOpen $1 "$INSTDIR\install-language.txt" w
  FileWrite $1 $0
  FileClose $1
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\install-language.txt"
!macroend
