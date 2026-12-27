; Una instalacion silenciosa no guarda el idioma y el desinstalador lo preguntaria.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "${MANUPRODUCTKEY}" "Installer Language" $LANGUAGE
!macroend

; Pregunta al desinstalar si se borran las sesiones. En modo silencioso se conservan.
; La carpeta se cambia de nombre antes de borrarla: si un navegador la esta usando, Windows
; lo impide y no se borra nada a medias.
!macro NSIS_HOOK_POSTUNINSTALL
  ; Deja de ofrecerse como navegador. Mismos nombres que en enlaces.rs.
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\RegisteredApplications" "MultiSesion-Net"
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\MultiSesion-Net"
    DeleteRegKey HKCU "Software\Classes\MultiSesionNet.Enlace"
  ${EndIf}
  ${If} $UpdateMode <> 1
  ${AndIf} ${FileExists} "$LOCALAPPDATA\MultiSesionNet\*.*"
    ${If} $LANGUAGE == 1034
      StrCpy $R8 "¿Quieres borrar también tus sesiones? Se perderán sus cuentas iniciadas, historial, contraseñas y extensiones. No se puede deshacer.$\n$\nSi eliges No, seguirán ahí cuando vuelvas a instalar la app."
      StrCpy $R9 "No se pudieron borrar las sesiones. Cierra sus ventanas del navegador y vuelve a intentarlo."
    ${Else}
      StrCpy $R8 "Do you also want to delete your sessions? Their signed-in accounts, history, passwords and extensions will be lost. This can't be undone.$\n$\nIf you choose No, they will still be there when you reinstall the app."
      StrCpy $R9 "Your sessions could not be deleted. Close their browser windows and try again."
    ${EndIf}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$R8" /SD IDNO IDNO sesiones_fin
    sesiones_borrar:
      RMDir /r "$LOCALAPPDATA\MultiSesionNet.borrar"
      ClearErrors
      Rename "$LOCALAPPDATA\MultiSesionNet" "$LOCALAPPDATA\MultiSesionNet.borrar"
      ${If} ${Errors}
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$R9" /SD IDCANCEL IDRETRY sesiones_borrar
      ${Else}
        RMDir /r "$LOCALAPPDATA\MultiSesionNet.borrar"
      ${EndIf}
    sesiones_fin:
  ${EndIf}
!macroend
