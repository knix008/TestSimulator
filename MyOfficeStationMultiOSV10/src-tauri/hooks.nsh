; The camera program is a program of its own: a shortcut of its own, and closed before its file is replaced.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\MyOfficeStationCamera.exe" "MyOfficeStation Camera"
  ; Its name before it had a window.
  Delete "$INSTDIR\myofficestation-camera.exe"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  CreateDirectory "$SMPROGRAMS\$AppStartMenuFolder"
  CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\MyOfficeStation Camera.lnk" "$INSTDIR\MyOfficeStationCamera.exe"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\MyOfficeStationCamera.exe" "MyOfficeStation Camera"
  ${If} $UpdateMode <> 1
    !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder
    Delete "$SMPROGRAMS\$AppStartMenuFolder\MyOfficeStation Camera.lnk"
  ${EndIf}
!macroend
