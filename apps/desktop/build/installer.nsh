; Moodle Client installer extras (electron-builder `nsis.include`).
;
; Adds a "Serveur de synchronisation" page after the folder page. It is
; pre-filled with the built-in online server (MC_CENTRAL_URL at build time), so
; most people just click "Suivant"; a school running its own server on a
; private network can type that server's address instead. The choice is written
; to $INSTDIR\resources\app-config.json (read by src/main.ts) and remembered in
; HKCU for the next upgrade.
;
;   Silent (IT mass deployment): MoodleClient-Setup.exe /S [/SERVER=https://sync.ecole.local]
;
; MC_DEFAULT_SERVER is defined by scripts/package-desktop.mjs (nsis.include of a
; generated wrapper that !defines it, then !includes this file).

!include nsDialogs.nsh
!include LogicLib.nsh

!define MC_REG_KEY "Software\cm.enspy.moodleclient"

!macro customInit
  StrCpy $McServerUrl "${MC_DEFAULT_SERVER}"
  ReadRegStr $0 HKCU "${MC_REG_KEY}" "CentralUrl"
  ${If} $0 != ""
    StrCpy $McServerUrl $0
  ${EndIf}
  ; Not ${GetOptions}: it splits on "/", which cuts "https://..." short.
  Call McServerFromCmdLine
  ${If} $2 != ""
    StrCpy $McServerUrl $2
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Var McServerUrl
  Var McServerField

  Page custom McServerPageCreate McServerPageLeave

  ; Out: $2 = value of /SERVER=<url> (optionally quoted) from $CMDLINE, or "".
  Function McServerFromCmdLine
    StrCpy $2 ""
    StrLen $4 $CMDLINE
    StrCpy $5 0
    ${DoWhile} $5 < $4
      StrCpy $3 $CMDLINE 8 $5
      ${If} $3 == "/SERVER="
        IntOp $5 $5 + 8
        StrCpy $6 $CMDLINE 1 $5
        ${If} $6 == '"'
          IntOp $5 $5 + 1
        ${EndIf}
        ${DoWhile} $5 < $4
          StrCpy $6 $CMDLINE 1 $5
          ${If} $6 == " "
          ${OrIf} $6 == '"'
            ${ExitDo}
          ${EndIf}
          StrCpy $2 "$2$6"
          IntOp $5 $5 + 1
        ${Loop}
        Return
      ${EndIf}
      IntOp $5 $5 + 1
    ${Loop}
  FunctionEnd

  Function McServerPageCreate
    !insertmacro MUI_HEADER_TEXT "Serveur de synchronisation" "Vos cours et messages se synchronisent avec ce serveur."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 30u "Laissez l'adresse proposée et cliquez sur Suivant. Ne la changez que si votre établissement utilise son propre serveur sur son réseau."
    Pop $0
    ${NSD_CreateLabel} 0 38u 100% 10u "Adresse du serveur"
    Pop $0
    ${NSD_CreateText} 0 50u 100% 13u "$McServerUrl"
    Pop $McServerField
    ${NSD_CreateLink} 0 70u 100% 10u "Revenir à l'adresse d'origine"
    Pop $0
    ${NSD_OnClick} $0 McServerReset
    ${NSD_CreateLabel} 0 86u 100% 20u "Exemple de serveur d'établissement : http://192.168.1.10:5000$\r$\nVous pourrez la modifier plus tard en relançant cet installateur."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function McServerReset
    Pop $0
    ${NSD_SetText} $McServerField "${MC_DEFAULT_SERVER}"
  FunctionEnd

  Function McServerPageLeave
    ${NSD_GetText} $McServerField $0
    Call McValidateUrl
    ${If} $1 != ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "$1"
      Abort
    ${EndIf}
    StrCpy $McServerUrl $0
  FunctionEnd

  ; In: $0 = url (trimmed in place). Out: $1 = error message, "" when valid.
  Function McValidateUrl
    McTrimLead:
      StrCpy $2 $0 1
      ${If} $2 == " "
        StrCpy $0 $0 "" 1
        Goto McTrimLead
      ${EndIf}
    McTrimTail:
      StrCpy $2 $0 1 -1
      ${If} $2 == " "
        StrCpy $0 $0 -1
        Goto McTrimTail
      ${EndIf}
    StrCpy $1 ""
    StrCpy $2 $0 7
    StrCpy $3 $0 8
    ${If} $2 != "http://"
    ${AndIf} $3 != "https://"
      StrCpy $1 "L'adresse doit commencer par http:// ou https://"
      Return
    ${EndIf}
    ; characters that would break app-config.json or are never valid in a URL
    StrLen $4 $0
    StrCpy $5 0
    ${DoWhile} $5 < $4
      StrCpy $2 $0 1 $5
      ${If} $2 == '"'
      ${OrIf} $2 == "\"
      ${OrIf} $2 == " "
        StrCpy $1 "L'adresse contient un caractère non autorisé ($2)."
        Return
      ${EndIf}
      IntOp $5 $5 + 1
    ${Loop}
  FunctionEnd
!macroend

!macro customInstall
  ; Silent installs skip the page: validate the /SERVER= value here too.
  StrCpy $0 $McServerUrl
  Call McValidateUrl
  ${If} $1 != ""
    StrCpy $0 "${MC_DEFAULT_SERVER}"
  ${EndIf}
  StrCpy $McServerUrl $0
  CreateDirectory "$INSTDIR\resources"
  FileOpen $9 "$INSTDIR\resources\app-config.json" w
  FileWrite $9 '{$\r$\n  "centralUrl": "$McServerUrl"$\r$\n}$\r$\n'
  FileClose $9
  WriteRegStr HKCU "${MC_REG_KEY}" "CentralUrl" "$McServerUrl"
!macroend
