; MyNetMeetingServer installer hooks (included by Tauri's NSIS template).
;
; Language: the selector opens at every installation with both languages (Korean, English), in
; both languages. The template remembers the last choice in the registry, and NSIS then skips the
; selector unless MUI_LANGDLL_ALWAYSSHOW is defined; without MUI_LANGDLL_ALLLANGUAGES it also hides
; languages outside the system's code page. The choice goes to %APPDATA%\<product name>\install-language (the settings folder)
; ("ko" or "en"), which the next start reads once (take_install_language in src-tauri/src/lib.rs,
; applyInstallLanguage in src/settings.js): the program opens in the language of the installation,
; also when the finish page starts it. Silent (/S) and passive (/P) installs choose nothing and
; write nothing, so an update keeps the user's language.
;
; Keep this file UTF-8 with BOM, or NSIS reads the Korean text as ANSI.

!include "LogicLib.nsh"

!define MUI_LANGDLL_ALWAYSSHOW
!define MUI_LANGDLL_ALLLANGUAGES
!define MUI_LANGDLL_WINDOWTITLE "언어 / Language"
!define MUI_LANGDLL_INFO "설치와 프로그램에 사용할 언어를 고르십시오.$\nChoose the language of the installer and the program."

!macro NSIS_HOOK_POSTINSTALL
  ; 1042 = Korean, 1033 = English (the installer's two languages).
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
    CreateDirectory "$APPDATA\${PRODUCTNAME}"
    FileOpen $R9 "$APPDATA\${PRODUCTNAME}\install-language" w
    ${If} $LANGUAGE == 1042
      FileWrite $R9 "ko"
    ${Else}
      FileWrite $R9 "en"
    ${EndIf}
    FileClose $R9
  ${EndIf}
!macroend

; Uninstalling takes the program out of "start with the computer" (the Run value it writes itself).
!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "MyNetMeetingServer"
!macroend
