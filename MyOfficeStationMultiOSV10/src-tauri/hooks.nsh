; The camera program has an installer of its own. An earlier version of this one brought it along: that copy goes.
!macro NSIS_HOOK_PREINSTALL
  ${If} ${FileExists} "$INSTDIR\MyOfficeStationCamera.exe"
    !insertmacro CheckIfAppIsRunning "$INSTDIR\MyOfficeStationCamera.exe" "MyOfficeStation Camera"
    Delete "$INSTDIR\MyOfficeStationCamera.exe"
    Delete "$SMPROGRAMS\MyOfficeStation\MyOfficeStation Camera.lnk"
  ${EndIf}
  ; Its name before it had a window.
  Delete "$INSTDIR\myofficestation-camera.exe"
!macroend
