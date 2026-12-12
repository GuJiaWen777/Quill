!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "AIBench Lite"
    ${If} $0 == '"$INSTDIR\aibench-lite.exe" --silent'
    ${OrIf} $0 == '"$INSTDIR\aibench-lite.exe"'
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "AIBench Lite"
    ${EndIf}
  ${EndIf}
!macroend
