!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Quill (jiawen)"
    ${If} $0 == '"$INSTDIR\quill.exe" --silent'
    ${OrIf} $0 == '"$INSTDIR\quill.exe"'
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Quill (jiawen)"
    ${EndIf}
  ${EndIf}
!macroend
