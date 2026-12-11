; Disinstallazione di Arnia su Windows (docs/tappa-3.md, 6.5 e decisione 11.6).
; electron-builder include questo file nel programma di installazione (electron-builder.yml, nsis.include).
; Prima di customUnInstall il programma di disinstallazione di electron-builder ha già chiesto di chiudere
; Arnia e l'ha fermata, anche se viveva solo nell'area di notifica (un.checkAppRunning).
;
; Qui, solo in una disinstallazione vera (non durante un aggiornamento, che disinstalla la versione vecchia):
; 1. si toglie l'avvio all'accesso: il valore "Arnia" in Run e in StartupApproved\Run (src/main/login.ts);
; 2. si chiede se cancellare anche archivio e impostazioni, con "No" come risposta predefinita: Invio ed Esc
;    lasciano i dati. Una disinstallazione silenziosa (/S) li lascia sempre.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; Per sicurezza, se l'istanza fosse ancora viva (per esempio partita di nuovo all'accesso): si ferma.
    nsExec::Exec `"$SYSDIR\taskkill.exe" /F /T /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
    Pop $0

    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Arnia"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Arnia"

    ${if} $LANGUAGE == 1040
      StrCpy $R8 "Cancellare anche l'archivio delle esecuzioni, i progetti recenti e le impostazioni di Arnia?$\r$\n$\r$\nSe scegli No, li ritrovi quando reinstalli Arnia. I tuoi progetti (file .arnia.json) restano comunque dove li hai salvati."
    ${else}
      StrCpy $R8 "Also delete the run history, the recent projects and the Arnia settings?$\r$\n$\r$\nIf you choose No, you will find them again when you reinstall Arnia. Your projects (.arnia.json files) stay where you saved them in any case."
    ${endIf}

    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$R8" /SD IDNO IDNO arniaKeepData
      SetShellVarContext current
      RMDir /r "$APPDATA\${APP_FILENAME}"
      !ifdef APP_PRODUCT_FILENAME
        RMDir /r "$APPDATA\${APP_PRODUCT_FILENAME}"
      !endif
    arniaKeepData:
  ${endIf}
!macroend
