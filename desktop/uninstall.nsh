; Somebody removes Couchstack? Then Windows forgets that it has to start it too. This is NSIS, the language of the setup file.
; An update also removes the old one first. Then it stays, because the new one wants to start too.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
  ${endIf}
!macroend
