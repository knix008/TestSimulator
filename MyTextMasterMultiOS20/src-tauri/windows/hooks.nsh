; MyTextMaster installer hooks (tauri.conf.json bundle.windows.nsis.installerHooks).
; "Edit with MyTextMaster" / "Open folder in MyTextMaster" in the Windows Explorer right-click menu,
; per user (HKCU, the installer is per-user), the same entries as src-tauri/src/shell.rs writes from
; Settings > General. Installing adds them; uninstalling removes them (so no entry points at a deleted program).
; Saved as UTF-8 with a BOM: NSIS reads the Korean labels right only then.

!macro MTM_SHELL_ENTRY BASE ARG LABEL
  WriteRegStr HKCU "Software\Classes\${BASE}\shell\MyTextMaster" "" "${LABEL}"
  WriteRegStr HKCU "Software\Classes\${BASE}\shell\MyTextMaster" "Icon" '"$INSTDIR\MyTextMaster.exe",0'
  WriteRegStr HKCU "Software\Classes\${BASE}\shell\MyTextMaster\command" "" '"$INSTDIR\MyTextMaster.exe" "${ARG}"'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; The file types with their icons (src-tauri/src/filetypes.rs): the program writes them itself.
  ${If} $LANGUAGE == 1042
    ExecWait '"$INSTDIR\MyTextMaster.exe" --register-files ko'
  ${Else}
    ExecWait '"$INSTDIR\MyTextMaster.exe" --register-files en'
  ${EndIf}
  ; 1042 = Korean (the installer's language selector)
  ${If} $LANGUAGE == 1042
    !insertmacro MTM_SHELL_ENTRY "*" "%1" "MyTextMaster로 편집"
    !insertmacro MTM_SHELL_ENTRY "Directory" "%1" "MyTextMaster에서 폴더 열기"
    !insertmacro MTM_SHELL_ENTRY "Directory\Background" "%V" "MyTextMaster에서 폴더 열기"
  ${Else}
    !insertmacro MTM_SHELL_ENTRY "*" "%1" "Edit with MyTextMaster"
    !insertmacro MTM_SHELL_ENTRY "Directory" "%1" "Open folder in MyTextMaster"
    !insertmacro MTM_SHELL_ENTRY "Directory\Background" "%V" "Open folder in MyTextMaster"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; (Not when a new version only replaces this one: the choices of the user stay.)
  ${If} $UpdateMode <> 1
    ExecWait '"$INSTDIR\MyTextMaster.exe" --unregister-files'
  ${EndIf}
  DeleteRegKey HKCU "Software\Classes\*\shell\MyTextMaster"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\MyTextMaster"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\MyTextMaster"
!macroend
