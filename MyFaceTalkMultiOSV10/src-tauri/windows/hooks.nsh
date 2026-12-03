; MyFaceTalk installer hooks (Tauri NSIS).
;
; The language picked on the installer's first page becomes the app's language on its next start:
; it is written to install-language.txt next to the program, and the app applies it once per install
; (a language chosen later inside the app is kept until the next install).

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
