<div align="center">

<img src="public/abo-desk.png" width="180" alt="ABO" />

# Agent Branch Office

내 바탕화면에 AI 동료들이 지사를 열었습니다.

[English](README.md) · [홈페이지](https://kys42.github.io/agent-branch-office/ko/) · [샘플 사무실 입장](https://kys42.github.io/agent-branch-office/demo/?demo&lang=ko) · [전체 기능 목록](#그-밖에-내가-쓰려고-붙인-기능들)

[![Electron](https://img.shields.io/badge/Electron-44-292e39?logo=electron)](package.json) [![React](https://img.shields.io/badge/React-19-23272f?logo=react)](package.json) [![License](https://img.shields.io/badge/license-PolyForm%20Noncommercial-644193)](LICENSE.md)

</div>

[![에디터 위에 데스크 펫과 프로젝트별 책상이 펼쳐지는 샘플 세션](docs/images/ko/desktop.gif)](https://kys42.github.io/agent-branch-office/ko/#desk-modes)

Claude Code, Codex, OpenClaw 세션이 프로젝트와 Git 브랜치별로 모여 앉아요. 웹을 보다가도 동료를 눌러 질문을 읽고, 지원되는 세션에서는 답장하거나 터미널을 열 수 있어요.

## 데스크톱 프리뷰 받기

**[v0.1.0-preview.1](https://github.com/kys42/agent-branch-office/tree/a32ca772b0cd5bc8aead090390b7574e980765d1) · a32ca77 · Agent Office**는 이전 이름으로 배포한 [비상업용](LICENSE.md) 프리뷰예요. 위 세 도구를 지원합니다.

| 컴퓨터 | 다운로드 | 설치 |
| --- | --- | --- |
| macOS · Apple Silicon | [개발자 서명 및 Apple 공증 DMG](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/Agent-Office-0.1.0-macOS-arm64-a32ca77.dmg) | Agent Office를 응용 프로그램 폴더로 옮기세요. |
| Windows · x64 | [포터블 ZIP · 무서명](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/Agent-Office-0.1.0-Windows-x64-a32ca77.zip) | 폴더 전체를 풀고 `Agent Office.exe`를 실행하세요. |

[릴리스 노트와 SHA-256 체크섬](https://github.com/kys42/agent-branch-office/releases/tag/v0.1.0-preview.1) · [Windows 지원 범위](https://github.com/kys42/agent-branch-office/blob/a32ca772b0cd5bc8aead090390b7574e980765d1/docs/development/WINDOWS.md) · [28초 데스크톱 하이라이트](https://kys42.github.io/agent-branch-office/assets/showcase/desktop-highlights-ko.mp4)

<details>
<summary>다운로드 파일 확인과 버전 전환</summary>

파일의 SHA-256을 [공개 체크섬](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/SHA256SUMS.txt)과 비교하세요. 값이 다르면 실행하지 마세요.

~~~text
6877ce66331dc69207dbe9d0b4e9654ea5201ae68b94f70a753963cc164c3832  Agent-Office-0.1.0-macOS-arm64-a32ca77.dmg
35576f3700ef4db53956a7c7dac9b594abf8e7c00bdd38cf113b503aea6b0fda  Agent-Office-0.1.0-Windows-x64-a32ca77.zip
~~~

이전 앱은 새 버전을 알리지 못할 수 있어요. [전체 릴리스](https://github.com/kys42/agent-branch-office/releases)에서 운영체제·칩·태그를 확인하세요. 버전을 바꾸기 전에 트레이나 메뉴 막대에서 앱을 완전히 종료하고, 이전 설치 파일과 프로필 폴더 전체를 안전한 곳에 보관하세요. 기본 위치는 macOS의 `~/Library/Application Support/Agent Office`, Windows의 `%APPDATA%\Agent Office`입니다. 별도 데이터 경로를 지정했다면 그 폴더도 보관하세요. 두 이름의 앱은 같은 프로필을 쓰며 새 데이터를 이전 버전에서 읽을 수 있다는 보장은 없어요.

</details>

> **아래 기능 설명은 개발 소스(`main`) 기준입니다.** Antigravity, 세션 브리핑, 빠른 전환, 비용 순위는 [프리뷰 이후에 추가](https://github.com/kys42/agent-branch-office/compare/a32ca77...787ee2c)되어 위 다운로드에 없습니다. 브라우저 데모도 샘플이며 설치본과 다를 수 있어요. [소스에서 빌드](#build)

## 👋 처음 사무실에 들어오면

첫 실행에는 **동료 만나기 → 할 일 살펴보기 → 데스크 펫 → 내 사무실 만들기**의 짧은 4단계 안내가 나와요. 끝내거나 건너뛰면 다음 실행부터 반복하지 않아요. 왼쪽 **가이드** 또는 **⌘K**에서 언제든 다시 볼 수 있고, 기능 카드에서 캐릭터 설정·기억 서랍·사용량 등으로 바로 이동해요. 샘플 사무실의 안내를 닫아도 실제 사무실의 첫 안내는 유지돼요.

## 🖥️ 바탕화면에 사는 팀

Agent Branch Office는 계속 들여다봐야 하는 또 하나의 창이 아니에요. 바탕화면에 붙어 있다가, 나를 찾을 일이 생기면 알려줘요.

<table>
  <tr>
    <td width="24%" align="center" valign="middle">
      <img src="docs/images/ko/desk-pet.png" alt="데스크 펫" /><br/>
      <sub><b>데스크 펫</b><br/>구석에서 기다리다 소식이 온 동료로 바뀌어요</sub>
    </td>
    <td width="76%" valign="middle">
      <img src="docs/images/ko/desk-row.png" alt="한 줄 사무실" /><br/>
      <sub><b>한 줄 사무실</b> — 한 번 누르면 팀 전체가 실제 크기로 화면 아래에 쫙 펼쳐져요.</sub><br/><br/>
      <img src="docs/images/ko/desk-floor.png" alt="바닥 책상" /><br/>
      <sub><b>바닥 책상</b> — 더 낮게: 화면 맨 아래에 책상만 세우고, 구역은 깃발로.</sub>
    </td>
  </tr>
</table>

- 🐾 **소식을 아는 펫** — 세션이 끝나거나 질문하면 펫이 그 동료로 바뀌어 이름표와 말풍선으로 알려주고, 부르는 동료가 있으면 **!** 를 띄워요. 원하는 곳으로 끌어다 놓으면 돼요.
- 🪑 **큰 사무실 그대로, 한 줄로** — 같은 프로젝트 구역, 브랜치를 함께 쓰는 긴 책상, 서브에이전트의 작은 보조 책상까지. 화면보다 팀이 커지면 양옆 화살표로 넘겨요.
- 💬 **바로 쓸 수 있는 말풍선** — 진행 상황이 사람이 읽는 문장으로 떠요. 그 자리에서 펼쳐 전문을 보고 복사하고, 글 속 링크는 브라우저로 열고, 업무 카드를 팝업으로 열고, 말풍선에서 바로 답장도 해요(데스크탑, 기본 켜짐).
- 🔥 **상태 표시등이 아니라 살아 있는 책상** — 새 요청이 오면 서류가 날아와 쌓이고, 오래 일할수록 *집중 중 → 몰입 중 → 불타는 중*으로 달아올라요.
- 🫥 **방해하지 않아요** — 투명한 곳의 클릭은 뒤의 에디터로 그대로 통과해요. 책상에 마우스를 올리면 고정하거나, 다음 대화까지 가릴 수 있어요.

## 왜 Agent Branch Office인가요?

에이전트 셋이 워크트리 둘에 걸친 터미널 다섯 개에서 돌고 있을 때, 어려운 건 코드가 아니라 **지금 나를 기다리는 게 뭔지 아는 것**입니다. Agent Branch Office는 도구들이 이미 남기고 있는 세션 기록을 읽어서 세션마다 책상을 하나씩 내어줍니다.

- 🙋 **나를 기다려요** — 질문하거나 입력을 기다리는 세션은 동료가 손을 들어요.
- 📬 **확인할 결과** — 최종 응답이 오면 동료에게 점이 찍혀요. 카드를 열거나 말을 걸면 사라져요.
- ⌨️ **일하는 중** — 진행 상황이 도구 이름 대신 사람이 읽는 문장으로 말풍선에 떠요.
- ☕ **대기 중 → 퇴근** — 응답을 마친 동료는 30분 동안 대기하다 쉬고, 4시간 조용하면 대기 라운지로 퇴근, 일주일 뒤 보관 공간으로 옮겨가요.


<div align="center">
  <img src="docs/images/ko/office-map.png" alt="프로젝트는 바닥 구역, 세션은 책상에 앉은 픽셀 동료" width="72%" /><br/>
  <sub>프로젝트는 바닥 구역, 같은 브랜치·worktree는 긴 공동 책상, 서브에이전트는 부모 옆 낮은 책상에 앉아요.</sub>
</div>

## 🏢 큰 사무실

전체 그림이 필요할 땐 큰 사무실을 열어요. 프로젝트마다 바닥 구역이 있고, 명단은 나를 기다리는 순서로, 동료마다 업무 카드가 있어요.

<img src="docs/images/ko/hero.gif" alt="큰 사무실 둘러보기: 업무 카드 열기, 명령 팔레트 검색" width="100%" />

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/ko/detail.png" alt="업무 카드" /><br/>
      <b>업무 카드</b><br/>
      동료를 누르면 사무실을 가리지 않는 오른쪽 패널이 열려요. 내 요청, 실시간 진행, 최종 응답, 필요할 때 펼치는 도구 기록, 브랜치·worktree, 토큰과 API 환산 비용, PR·이슈 카드, 내 메모까지.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/ko/palette.png" alt="명령 팔레트" /><br/>
      <b>⌘K 명령 팔레트와 키보드 처리</b><br/>
      동료·기록·명령으로 바로 이동. <kbd>J</kbd>/<kbd>K</kbd> 이동, <kbd>R</kbd> 읽음, <kbd>?</kbd> 전체 단축키. 자리를 비웠다 돌아오면 그사이 온 결과를 요약해 줘요.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/ko/lounge.png" alt="대기 라운지" /><br/>
      <b>대기 라운지와 보관 공간</b><br/>
      새 활동이 없는 동료는 4시간 뒤 소파로 퇴근하고, 7일 뒤 보관 공간으로 옮겨가요. 둘 다 설정 가능하고, 고정하면 책상을 지켜요.
    </td>
    <td width="50%" valign="top">
      <b>동료마다 점 하나</b><br/>
      터미널에서 이미 읽었는지는 알 수 없으니, 사무실은 동료마다 ‘마지막 결과를 봤는지’만 챙겨요. 명단의 점과 책상 표시로 알려 주고 개수는 세지 않아요. 업무 카드를 열거나, 말을 보내거나, 그 터미널로 이동하면 사라져요. 말풍선은 기본 3시간 유지돼요.
    </td>
  </tr>
</table>

### 💬 바로 이동하고 답장하기

- 업무 카드에서 작성 중인 채팅은 이 맥에 실행별로 임시 저장해요. 팝업을 닫았다 다시 열어도 이어서 쓸 수 있고, 전체 사무실 카드와도 공유해요. 전송에 성공한 글만 비우고 실패하거나 새로 작성한 글은 남겨요.
- **세션 시작** 창 하나로 새 세션·이어가기·복제를 **Orca**·**tmux**·macOS **터미널 앱**·명령 복사 중 골라 띄워요. 쓸 수 없는 곳은 이유를 미리 알려 주고, 지난번에 고른 곳이 기본이에요. 프로젝트의 **+**나 업무 카드의 **터미널에서 이어가기**로 열고(이동할 터미널이 없으면 카드의 주 버튼도 이 창을 열어요), 실행 전에는 늘 네이티브 확인창으로 물어요.
- **Orca**나 **tmux**에서 돌고 있는 Claude Code 세션은 업무 카드에 *Orca로 이동 / tmux로 이동* 버튼이 생겨요.
- **터미널로 보내기**(데스크탑 전용, 기본 켜짐)로 업무 카드나 말풍선의 답장 버튼에서 바로 이어서 말할 수 있어요. 설정에서 언제든 끌 수 있고, 다시 켤 때는 네이티브 확인창으로 한 번 더 물어요. Claude Code 세션은 그 터미널에 입력되고(작업 중이면 대기열에 들어가 이어서 반영, 승인 대기 중엔 막힘), 실행 중인 Codex CLI 세션은 `codex queue`로 전달돼요.
- 스스로 승인하는 일은 없어요. 질문·플랜 승인·권한 확인에 업무 카드에서 답하기는 따로 켜야 하고(기본 꺼짐, 종류별로 한 번 확인), 화면의 대화상자가 카드의 그 호출 하나와 정확히 같을 때, 내가 누른 한 번짜리 선택지(한 번 허락·거절·편집마다 묻는 플랜 승인)의 키만 눌러요. 계속 허락하는 선택지는 터미널에서 골라요. 그 밖에는 터미널 전면을 가진 세션의 Claude 입력창에만 입력하며(쉬는 중·작업 중, Enter 직전 화면으로 확인), 전달을 확인하지 못하면 그렇게 알려줘요. 대상 확인 과정: [터미널 연결](docs/development/TERMINAL.md).


[![샘플 바탕화면 위의 쪼꼬미 책상. 누르면 모드를 직접 체험할 수 있어요.](website/assets/showcase/tiny-ko.webp)](https://kys42.github.io/agent-branch-office/ko/#desk-modes)

| 동료의 팝업에서 바로 답장 | 내장 터미널에서 이어서 작업 |
| --- | --- |
| ![동료의 팝업에서 바로 답장](website/assets/showcase/chat-ko.webp) | ![내장 터미널에서 이어서 작업](website/assets/showcase/terminal-ko.webp) |

## 그 밖에 내가 쓰려고 붙인 기능들

**어제 하던 일을 기억하려고**

- **기억 서랍** — Claude에서 봤는지 Codex에서 봤는지 몰라도, 기억나는 단어로 세션을 검색해요.
- **대화 책갈피와 작업 메모** — 중요한 답을 저장하고, 그 결정을 내린 이유나 다음에 할 일을 옆에 적어둬요.
- **세션 브리핑** — 최근 요청과 답변을 짧게 요약해 업무 카드 옆에서 읽어요. 선택한 CLI를 사용하는 베타 기능이며 기본은 꺼져 있어요.
- **동료 간 인수인계** — 말풍선 여러 개를 골라 다른 동료의 초안으로 넘기거나, 메모와 근거를 Markdown으로 저장해요.
- **산출물 서랍** — 동료가 만든 문서·페이지·이미지를 다시 찾아요. Markdown은 읽기 창에서, HTML은 스크립트 실행이 제한된 미리보기에서 열어요.
- **GitHub 카드와 활동 타임라인** — 관련 PR·이슈의 제목과 상태를 확인하고, 여러 동료의 요청과 응답을 시간순으로 훑어요.

**창을 덜 오가려고**

- **팝업 답장과 초안 복원** — 책상을 눌러 같은 세션에 이어서 말해요. 팝업을 닫아도 쓰던 문장이 동료별로 남아요.
- **내장 터미널 관리** — 프로젝트별로 실행 중인 터미널을 찾고, 관리 창의 ＋에서 에이전트나 빈 터미널을 열어요. 호스트가 재시작되면 이전 항목은 ‘잠듦’으로 표시해요.
- **원래 터미널 연결** — 지원되는 Orca 탭이나 tmux 패널로 돌아가요. 지원되는 세션은 새로 시작하거나 이어가거나 복제할 수 있어요.
- **단축키 탐색** — 작은 모드에서도 키보드로 동료를 전환해요. 명령 팔레트에서 프로젝트·세션·명령을 찾고 <kbd>?</kbd>로 단축키를 확인해요.
- **MCP 연결** — 다른 에이전트가 사무실의 로컬 기록을 읽기 전용으로 검색하고 인수인계를 꺼내 써요.
- **원격 오피스와 모바일** — 다른 컴퓨터의 동료를 연결하고, 전송 권한이 있으면 그 자리에서 답장해요. 모바일 웹·Android에서도 사무실을 확인할 수 있어요.

**매일 켜두고 쓰려고**

- **사용 한도와 비용 순위** — 선택하면 Claude·Codex의 남은 한도와 갱신 시각을 보고, 세션별 토큰이나 추정 비용이 큰 순서로 살펴봐요.
- **모노레포 구역과 Git 위치** — 폴더·워크트리·브랜치 패턴으로 팀을 나눠요. 기록 당시 브랜치와 지금 체크아웃된 브랜치도 구분해요.
- **자리 고정·가리기·퇴근** — 자주 찾는 동료는 고정하고 다른 동료는 다음 대화까지 가려요. 조용한 세션을 라운지나 보관함으로 보낼 시점도 정해요.
- **동료 옷장** — 세션마다 스킨과 색을 골라 작은 화면에서도 내 단골 동료를 알아봐요.
- **화면 공유와 프로젝트 숨김** — 발표할 때는 이름과 내용을 가려요. 프로젝트를 숨기면 화면·검색·MCP에서 빠지지만 기록은 계속 수집되며 지워지지 않아요. 수집을 멈추려면 해당 도구를 끄거나 전체 수집을 일시정지하세요.

[제품 기능 안내 전체 보기](docs/FEATURES.ko.md) · [바탕화면 데모](https://kys42.github.io/agent-branch-office/ko/#desk-2)

<a id="build"></a>

## 🚀 빠르게 시작하기

Android에서 모바일 웹 주소를 저장해 여는 APK 클라이언트와 선택형 최종응답 알림은 [Android 안내](docs/development/ANDROID.md)를 참고하세요.

Windows 소스 빌드: `npm ci` → `npm run package:win`을 실행한 뒤 `release/windows-*/` 아래의 `Agent Branch Office.exe`를 엽니다. 서명되지 않은 portable 미리보기이며, 지원 기능·데이터 경로·검수 방법은 [Windows 안내](docs/development/WINDOWS.md)를 참고하세요.

> **Apple Silicon macOS**와 **Node.js 24 이상**에서 개발·검증했습니다.

```bash
git clone https://github.com/kys42/agent-branch-office.git
cd agent-branch-office
npm ci
npm run build
npm start
```

로컬 테스트용 macOS preview 패키징:

```bash
npm run package:preview
open "release/Agent Branch Office-darwin-arm64/Agent Branch Office.app"
```

> preview는 ad-hoc 서명입니다. 기존 정식 설치본을 preview로 덮어쓰면 권한을 다시 물을 수 있으므로, 계속 사용할 앱은 서명·공증 경로를 유지하세요. Developer ID 서명·Apple 공증 경로는 [macOS 배포 설정](docs/development/MACOS-RELEASE.md)을 참고하세요. 정식 배포에는 자격증명 등록과 실제 공증 검증이 필요합니다.

서명 승인과 패키지 검증 절차는 [macOS 배포 가이드](docs/development/MACOS-RELEASE.md)에 있습니다.

이 소스에서 빌드한 앱을 열면 GitHub에서 새 **정식 버전**만 확인합니다. 프리뷰는 대상이 아닙니다. 사무실 상단의 **새 버전 보기**로 릴리스 페이지를 열거나 **이 버전 건너뛰기**로 해당 버전의 알림을 끌 수 있습니다. 설치 파일은 직접 받아 적용합니다. 확인 자체를 끄려면 **설정 › 일반 › 업데이트 › 시작할 때 새 버전 확인**을 끄세요. 꺼 두면 시작 시 업데이트 확인 요청을 보내지 않습니다.

둘러보기만 하려면 수집기 없이 **합성 데모 데이터**로 UI만 실행하세요.

```bash
npx vite --host 127.0.0.1
# http://127.0.0.1:5173/?demo
```

실제 로컬 세션을 수집하는 개발 서버는 아래 명령으로 실행합니다.

```bash
npm run dev
# http://127.0.0.1:5173/?demo&lang=ko  한국어 데모 사무실
# http://127.0.0.1:5173/?demo          영어 데모 사무실
# http://127.0.0.1:5173                실제 세션
```

## 🧩 동작 방식

```mermaid
flowchart LR
  subgraph SRC["내 컴퓨터 · 읽기 전용"]
    direction TB
    CC["Claude Code<br/>~/.claude/projects"]
    CX["Codex<br/>~/.codex/sessions + threads DB"]
    OC["OpenClaw<br/>~/.openclaw/agents SQLite / JSONL"]
  end
  subgraph WK["수집기 · 워커 스레드 · 5초마다"]
    direction TB
    AD["공급자 어댑터"] --> OP["공통 관측 규격 v1"] --> PO["사무실 정책<br/>구역 · 상태 · 소식 · 수명"]
  end
  AGY["Antigravity"] --> AD
  CC & CX & OC --> AD
  PO --> DB[("office.sqlite<br/>+ FTS5")]
  PO --> UI["픽셀 사무실<br/>Electron · 브라우저"]
  DB --> MCP["읽기 전용 MCP 서버"] --> AG["내 에이전트"]
```

원본 형식은 어댑터에서 끝나고, 사무실은 하나의 공통 규격만 읽습니다. 공급자별 데이터 근거, 그룹·관계, 실행 상태, 소식 수명, 아직 지원하지 않는 범위는 [문서](#-문서)에 따로 정리했습니다.

- **Electron main → 샌드박스 preload IPC → 워커 스레드.** 렌더러는 파일·프로세스·Node API에 직접 접근하지 않아요.
- **추측하지 않고 관측합니다.** 상태는 기록에 남은 근거로만 판단해요. 응답 완료를 업무 완료로 단정하지 않고, 조용한 세션을 종료됐다고 확정하지 않아요.
- **범위를 정해 읽습니다.** 기본 도구별 최근 120개(설정에서 60~300개). 큰 파일은 처음·끝 구간과 최근 180개 이벤트를 보존하고 부분 기록임을 표시해요.

## 데이터가 저장되는 곳

데스크톱 앱은 세션 기록을 읽어 이 컴퓨터의 SQLite에 색인을 만듭니다. 프로젝트 숨김은 수집 중지나 삭제가 아닙니다. 브라우저 데모는 샘플을 사용하고 실제 계정을 조회하지 않습니다.

- **계정 한도는 업데이트한 사용자도 직접 켜야 조회합니다.** 이전에 책상 표시등을 썼다면 **설정 › 일반 › 계정 한도 자동 조회**를 켜세요. 그전에는 표시등도, 사용량 패널을 여는 동작도 계정 조회를 시작하지 않습니다. 로컬 토큰·비용 순위에는 영향이 없습니다. 이는 위 프리뷰가 아닌 개발 소스 기준입니다.
- 켜면 기존 Claude·Codex 로그인으로 Anthropic API와 Codex CLI에서 한도를 조회합니다. 한도 조회에 대화 내용은 보내지 않습니다. 창이 보이는 동안 주기적으로, 사용량 패널을 열거나 새로고침할 때 조회합니다. 화면 내용을 숨기면 조회도 쉬지만 수집 일시정지만으로는 중지되지 않습니다. 설정을 끄면 이후 조회를 멈춥니다. 이미 보낸 요청은 되돌릴 수 없습니다.
- 시작 시 업데이트 확인과 GitHub 카드는 별도입니다. 카드는 기존 `gh` 로그인으로 조회합니다. 기기 연결 시 설정 범위의 기록을 공유합니다. **세션 브리핑(베타, 기본 꺼짐)**은 최근 메시지를 선택한 CLI(Claude Code 또는 Codex)의 제공자에게 보냅니다. 도구 출력은 보내지 않습니다.

MCP 서버를 연결하면 에이전트가 같은 색인에서 세션과 북마크를 검색하고 인수인계 자료를 읽을 수 있습니다. 터미널 답장과 원격 공유는 앱에서 별도로 설정합니다. [MCP 연결](docs/development/MCP.md) · [터미널 지원](docs/development/TERMINAL.md) · [원격 오피스](docs/development/MULTI-OFFICE.md)

| 환경 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Claude Code 세션 (`/projects`) |
| `CODEX_HOME` | `~/.codex` | Codex 세션 (`/sessions`)과 threads DB |
| `OPENCLAW_STATE_DIR` | `~/.openclaw` | OpenClaw 에이전트 (`/agents`) |
| `AGENT_OFFICE_DATA_DIR` | `~/Library/Application Support/Agent Office` | 앱 데이터베이스 |
| `AGENT_OFFICE_LOCALE` | 시스템 언어 | 수집기 언어 강제 지정 (`en` / `ko`) |

## 🤖 에이전트가 사무실 기억을 읽게 하기 (MCP)

같은 DB를 **읽기 전용**으로 여는 MCP 서버가 함께 들어 있어, 한 에이전트가 다른 에이전트의 작업을 찾아볼 수 있어요. 앱을 한 번 실행해 기록을 수집하고 빌드한 뒤, 사용할 도구의 MCP 설정에 추가하세요.

```json
{
  "mcpServers": {
    "agent-office": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/agent-branch-office/dist-desktop/mcp.cjs"]
    }
  }
}
```

| 도구 | 하는 일 |
| --- | --- |
| `office_list_sessions` | 저장된 세션 목록 (실행 중임을 보장하지 않음) |
| `office_search` | 허용된 세션 기록 키워드 검색 |
| `office_get_session` | 세션 상세와 근거, 부분 수집 여부 |
| `office_prepare_handoff` | 같은 스냅샷의 인수인계 Markdown |
| `office_list_bookmarks` | 내가 북마크한 메시지와 그 요청 |

Node 24 이상. 데이터 위치를 바꿨다면 MCP 서버에도 `AGENT_OFFICE_DATA_DIR`을 같은 값으로 지정하세요. 자동 등록이나 기존 설정 덮어쓰기는 하지 않아요. 검색된 원문은 참고 자료일 뿐 실행 지시가 아니에요. Codex TOML 예시는 [연결 가이드](docs/development/MCP.md)에 있어요.

### 에이전트에서 검색하거나 휴대폰에서 확인하기

MCP 클라이언트는 `office_search`로 세션을 찾고, `office_get_session`으로 작업 근거를 읽고, `office_prepare_handoff`로 그 시점의 인수인계를 만들 수 있습니다. [Claude Code·Codex 설정 예시](docs/development/MCP.md)

휴대폰에서 보려면 컴퓨터에서 모바일 웹을 켜고, 같은 네트워크나 연결된 Tailscale에서 설정에 표시된 주소를 열어 접속 코드를 입력하세요. 컴퓨터끼리 사무실을 연결하는 방식과 권한은 별도로 설정합니다. [모바일 접속](docs/development/MOBILE-WEB.md) · [컴퓨터 간 연결](docs/development/MULTI-OFFICE.md)

## 📡 Tailscale 미리보기

빌드 후 `npm run preview`로 [로컬 미리보기](http://127.0.0.1:4319/)를 띄웁니다(`?demo`는 예시 사무실). Tailscale로 내 기기에서 보려면:

```bash
AGENT_OFFICE_WEB_ORIGIN=https://your-device.your-tailnet.ts.net:4319 npm run preview
tailscale serve --bg --https=4319 http://127.0.0.1:4319
# 중지: tailscale serve --https=4319 off
```

실제 세션 내용을 제공하므로 접근 범위는 tailnet ACL로 관리하세요.

## 🌐 언어

기본·대체 언어는 영어이고 한국어를 완전히 지원해요. 기본 설정인 **시스템 언어**는 OS 언어를 따르며, **설정 → 언어**에서 언제든 바꿀 수 있어요. 미리보기 URL에 `?lang=ko` / `?lang=en`을 붙이면 언어를 고정해요.

모든 문구는 [`src/shared/i18n/locales`](src/shared/i18n/locales)의 타입 있는 카탈로그에 있어요. 영어가 기준이고, 다른 언어는 키가 정확히 같아야 타입체크를 통과해요. 새 언어는 폴더 하나와 [`src/shared/i18n/index.ts`](src/shared/i18n/index.ts) 한 줄이면 추가돼요.

## 🧪 개발과 검증

```bash
npm test                         # 파서·상태·사용량·정책·저장·다국어
npm run typecheck
npx playwright install chromium
npm run test:ui                  # Playwright (필요하면 npm run dev 자동 실행)
npm run test:mcp                 # build 후 MCP stdio 계약
node scripts/screenshots.mjs     # 데모 데이터로 README 캡처 재생성, 영/한 (npm run dev 필요)
node scripts/readme-hero.mjs ko  # 큰 사무실 투어 GIF (npm run dev + ffmpeg 필요)
node scripts/readme-desktop.mjs ko  # 바탕화면 장면 PNG·GIF (npm run dev + ffmpeg 필요)
```

실제 데스크톱 창 검사는 CI에서, 로컬 UI 검사는 헤드리스로 실행합니다.

테스트는 합성 데이터만 쓰고 원본을 수정하지 않아요. 실제 연결 UI smoke만 로컬 기록을 읽어요.

## 📄 라이선스

Agent Branch Office는 [PolyForm Noncommercial License 1.0.0](LICENSE.md)에 따라 **비상업적 이용에 한해** 소스를 공개합니다. 개인 프로젝트·학습·연구·취미, 비영리 기관의 사용은 자유롭게 할 수 있지만 **상업적 이용은 허용하지 않습니다.**

앱에 포함된 서드파티 코드·폰트·에셋은 각자의 라이선스를 따릅니다 — [서드파티 고지](THIRD_PARTY_NOTICES.md).

## 📚 문서

[문서 지도](docs/README.md) · [프로젝트 맥락과 결정](docs/golden/PROJECT-CONTEXT.md) · [골든 사무실 정책](docs/golden/GOLDEN-OFFICE-POLICY.md) · [상태 정책서](docs/golden/STATUS-POLICY.md) · [기능 정책서](docs/golden/FEATURE-POLICY.md) · [공통 관측 규격 v1](docs/golden/OFFICE-OBSERVATION-PROTOCOL.md) · [세션 분석·모듈 출처](docs/development/SESSION-INGESTION.md) · [아키텍처](docs/development/ARCHITECTURE.md) · [터미널 연결](docs/development/TERMINAL.md) · [사용량과 실행 위치](docs/development/USAGE-AND-WORKSPACE.md) · [검증 기록](docs/development/QA.md) · [고지](THIRD_PARTY_NOTICES.md)

<div align="center">
<br/>
<sub>모니터보다 에이전트가 많은 모두를 위해 🧡</sub>
</div>
