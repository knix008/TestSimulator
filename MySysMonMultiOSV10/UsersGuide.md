# MySysMon 사용 설명서 (요약)

MySysMon 1.0.0은 CPU, 메모리, 디스크, 네트워크, 온도, 배터리, 프로세스 같은 컴퓨터 자원의 사용 상황을 보여 줍니다. 이 컴퓨터는 물론이고, MySysMon 웹 서버를 실행한 다른 컴퓨터도 볼 수 있습니다. Windows, Linux, macOS와 웹 브라우저에서 쓸 수 있고, 한국어와 영어를 지원합니다.

자세한 내용은 아래 문서에 있습니다.

- [doc/Tutorial.md](doc/Tutorial.md): 처음 쓰는 분을 위한 따라 하기
- [doc/UsersGuide.md](doc/UsersGuide.md): 모든 창, 설정, 옵션
- English: [doc/Tutorial.en.md](doc/Tutorial.en.md), [doc/UsersGuide.en.md](doc/UsersGuide.en.md)

## 설치

Windows에서는 `MySysMon_1.0.0_x64-setup.exe`를 실행합니다.

1. 설치 언어(English 또는 한국어)를 고릅니다.
2. 이미 설치된 MySysMon이 있으면 완전히 지운 뒤 다시 설치합니다.
3. 이전 설정이 있으면 지울지 묻습니다. 아니오를 고르면 남겨 둡니다.
4. 바탕화면 바로가기와 시작 메뉴 바로가기를 따로 고릅니다. 둘 다 만들지 않아도 됩니다.

Linux와 macOS에서는 `installer/linux/install.sh`, `installer/macos/install.sh`가 같은 순서로 묻습니다. 브라우저로 보려면 `mysysmon-web` 파일 하나를 실행하면 됩니다(설치 필요 없음).

## 쓰는 법

- 실행하면 작은 창이 열리고 시스템 트레이에 아이콘이 생깁니다. 작업 표시줄에는 나타나지 않습니다.
- 값을 누르면 다음 지표로 넘어갑니다. 위쪽 다섯 단추는 CPU 코어, 프로세스, 디스크, 네트워크, 시스템 정보 창을 엽니다.
- 경고선을 넘은 지표는 빨갛게 바뀌고 한 번 알려 줍니다. 경고선은 설정 > 경고에서 바꿉니다.
- 다른 컴퓨터를 보려면 그 컴퓨터에서 `mysysmon-web --bind 0.0.0.0 --token 값`을 실행하고, 설정 > 데이터에 `주소:7878/?token=값`을 넣습니다.
- 닫기 단추는 창을 숨기기만 합니다. 끝내려면 트레이 메뉴의 **종료**를 고릅니다.

설정과 창 위치는 자동으로 저장됩니다. Windows에서는 `%APPDATA%\MySysMon\settings.json`입니다.

## English summary

Install with `MySysMon_1.0.0_x64-setup.exe`. It asks for the language, removes an existing copy completely, asks before deleting saved settings, and offers desktop and Start menu shortcuts separately. The program lives in the system tray, and its close button only hides the window. Choose Exit from the tray menu to quit. See `doc/UsersGuide.en.md` for everything else.
