; Дополнительные действия установщика.
; setup.bat здесь намеренно не запускается: сервис распознавания поставляется
; собранным (resources\gigaam_service), Python и pip на компьютере пользователя
; не нужны. Скрипт setup.bat остаётся только для машины разработчика.
!macro customInstall
!macroend

; Обновление поверх старой версии: деинсталлятор, запущенный установщиком с
; /S /currentuser --updated _?=<папка>, возвращает код 2 и не удаляет файлы.
; electron-builder по умолчанию прерывает установку (exit 2). Не прерываем:
; новые файлы перезапишут старые, пользователь получит рабочую версию.
!macro customUnInstallCheck
  StrCpy $R0 0
!macroend

; Убираем exe прежних сборок с кириллическим именем, если он остался.
!macro customInit
  ; Принудительно закрываем приложение и сервис: иначе файлы заняты и установка
  ; молча завершается кодом 0, не заменив версию.
  nsExec::ExecToLog 'taskkill /f /im Transcriptor.exe /t'
  nsExec::ExecToLog 'taskkill /f /im Транскрибатор.exe /t'
  nsExec::ExecToLog 'taskkill /f /im gigaam_service.exe /t'
  Delete "$INSTDIR\Транскрибатор.exe"
  Delete "$INSTDIR\Uninstall Транскрибатор.exe"
!macroend
