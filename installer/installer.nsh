; AUTO MENU AI - tuỳ chỉnh bộ cài (NSIS)

; Màn hình chào mừng (bấm Next để tiếp tục)
!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_WELCOME
!macroend

; Màn hình hoàn tất: 2 ô tick "Mở AUTO MENU AI" và "Tạo lối tắt ngoài Desktop"
!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function CreateDeskLink
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Mở AUTO MENU AI"
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Tạo lối tắt ngoài Desktop"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "CreateDeskLink"
  !insertmacro MUI_PAGE_FINISH
!macroend

; Gỡ cài đặt thì xoá lối tắt Desktop (không xoá khi chỉ cập nhật)
!macro customUnInstall
  ${ifNot} ${isUpdated}
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${endif}
!macroend
