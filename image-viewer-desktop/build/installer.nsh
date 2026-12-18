; CafLens 설치 · 제거
;  - 설치: Windows "기본 앱" 설정과 "연결 프로그램" 목록에 나올 앱 정보만 등록
;    어떤 이미지 형식을 CafLens로 열지는 처음 실행할 때 사용자가 고름 (환경설정 > 파일 연결에서도 바꿀 수 있음)
;  - 제거: CafLens가 등록한 파일 연결을 모두 지움 (업데이트 중에는 그대로 둠)

!macro customInstall
  WriteRegStr HKCU "Software\CafLens\Capabilities" "ApplicationName" "CafLens"
  WriteRegStr HKCU "Software\CafLens\Capabilities" "ApplicationDescription" "휠로 넘겨보고 Delete로 정리하는 이미지 뷰어 (AI 번역·누끼 따기)"
  WriteRegStr HKCU "Software\CafLens\Capabilities" "ApplicationIcon" "$appExe,0"
  WriteRegStr HKCU "Software\RegisteredApplications" "CafLens" "Software\CafLens\Capabilities"
  WriteRegStr HKCU "Software\Classes\Applications\CafLens.exe" "FriendlyAppName" "CafLens"
  WriteRegStr HKCU "Software\Classes\Applications\CafLens.exe\DefaultIcon" "" "$appExe,0"
  WriteRegStr HKCU "Software\Classes\Applications\CafLens.exe\shell\open\command" "" '"$appExe" "%1"'
  ; 이미 연결된 형식(예전 버전에서 등록)의 아이콘·실행 경로를 새 설치 위치로 맞춤
  WriteRegStr HKCU "Software\Classes\CafLens.Image" "" "이미지 파일 (CafLens)"
  WriteRegStr HKCU "Software\Classes\CafLens.Image\DefaultIcon" "" "$INSTDIR\resources\file-icon.ico"
  WriteRegStr HKCU "Software\Classes\CafLens.Image\shell\open\command" "" '"$appExe" "%1"'
  ; 예전 ProgID(ImageViewer.Image)를 기본 앱으로 골라 둔 형식도 CafLens 아이콘·실행으로
  WriteRegStr HKCU "Software\Classes\ImageViewer.Image" "" "이미지 파일 (CafLens)"
  WriteRegStr HKCU "Software\Classes\ImageViewer.Image\DefaultIcon" "" "$INSTDIR\resources\file-icon.ico"
  WriteRegStr HKCU "Software\Classes\ImageViewer.Image\shell\open\command" "" '"$appExe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro IV_UNASSOC EXT
  DeleteRegValue HKCU "Software\Classes\.${EXT}\OpenWithProgids" "CafLens.Image"
  ReadRegStr $0 HKCU "Software\Classes\.${EXT}" ""
  ${if} $0 == "CafLens.Image"
    DeleteRegValue HKCU "Software\Classes\.${EXT}" ""
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro IV_UNASSOC jpg
    !insertmacro IV_UNASSOC jpeg
    !insertmacro IV_UNASSOC jfif
    !insertmacro IV_UNASSOC pjpeg
    !insertmacro IV_UNASSOC pjp
    !insertmacro IV_UNASSOC png
    !insertmacro IV_UNASSOC apng
    !insertmacro IV_UNASSOC gif
    !insertmacro IV_UNASSOC webp
    !insertmacro IV_UNASSOC avif
    !insertmacro IV_UNASSOC bmp
    !insertmacro IV_UNASSOC ico
    !insertmacro IV_UNASSOC cur
    !insertmacro IV_UNASSOC svg
    !insertmacro IV_UNASSOC tif
    !insertmacro IV_UNASSOC tiff
    !insertmacro IV_UNASSOC heic
    !insertmacro IV_UNASSOC heif
    DeleteRegKey HKCU "Software\Classes\CafLens.Image"
    DeleteRegKey HKCU "Software\Classes\ImageViewer.Image"
    DeleteRegValue HKCU "Software\RegisteredApplications" "CafLens"
    DeleteRegKey HKCU "Software\CafLens"
    DeleteRegKey HKCU "Software\Classes\Applications\CafLens.exe"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endIf}
!macroend
