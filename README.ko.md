<div align="center">

<img src="public/abo-desk.png" width="180" alt="ABO" />

# Agent Branch Office

내 바탕화면에 AI 동료들이 지사를 열었습니다.

[English](README.md) · [홈페이지](https://kys42.github.io/agent-branch-office/ko/) · [샘플 사무실 입장](https://kys42.github.io/agent-branch-office/demo/?demo&lang=ko) · [전체 기능 목록](#그-밖에-내가-쓰려고-붙인-기능들)

</div>

[![에디터 위에 데스크 펫과 프로젝트별 책상이 펼쳐지는 샘플 세션](docs/images/ko/desktop.gif)](https://kys42.github.io/agent-branch-office/ko/#desk-modes)

Claude Code, Codex, OpenClaw, Antigravity 세션이 프로젝트와 Git 브랜치별로 모여 앉아요. 나는 웹을 보고, 동료들은 화면 아래에서 일합니다. 말풍선이 뜨면 그 친구를 눌러 대화하거나 터미널을 열 수 있어요.

## 데스크톱 프리뷰 받기

현재 배포 중인 프리뷰 설치 파일에는 이전 이름인 **Agent Office**가 표시됩니다.

| 컴퓨터 | 다운로드 | 설치 |
| --- | --- | --- |
| macOS · Apple Silicon | [개발자 서명 및 Apple 공증 DMG](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/Agent-Office-0.1.0-macOS-arm64-a32ca77.dmg) | Agent Office를 응용 프로그램 폴더로 옮기세요. |
| Windows · x64 | [포터블 ZIP · 무서명](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/Agent-Office-0.1.0-Windows-x64-a32ca77.zip) | 폴더 전체를 풀고 `Agent Office.exe`를 실행하세요. |

[릴리스 노트와 SHA-256 체크섬](https://github.com/kys42/agent-branch-office/releases/tag/v0.1.0-preview.1) · [Windows 지원 범위](docs/development/WINDOWS.md) · [28초 데스크톱 하이라이트](https://kys42.github.io/agent-branch-office/assets/showcase/desktop-highlights-ko.mp4)

## 데스크 펫 한 마리에서 사무실 전체까지

처음 실행하면 **가이드**를 열어보세요. 설치 전에는 위의 샘플 사무실에서 시작할 수 있어요. 펫을 누르면 팀이 펼쳐지고, 책상을 누르면 그 동료의 업무 카드가 열립니다. 아래 화면은 샘플 세션입니다.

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

**쪼꼬미 모드**로 줄이면 자료를 읽거나 코딩하는 동안에도 동료들이 화면 가장자리에 남아요. 깃발을 끌어 프로젝트 팀을 통째로 옮기세요. 요청이 오면 책상에 서류가 도착하고, 오래 일하면 열기가 올라오고, 답이 끝나면 확인할 때까지 점이 남습니다. [모드 직접 써보기](https://kys42.github.io/agent-branch-office/ko/#desk-modes)

[![샘플 바탕화면 위의 쪼꼬미 책상. 누르면 모드를 직접 체험할 수 있어요.](website/assets/showcase/tiny-ko.webp)](https://kys42.github.io/agent-branch-office/ko/#desk-modes)

## 큰 사무실 둘러보기

바닥 구역은 프로젝트, 긴 책상은 같은 브랜치·워크트리, 옆의 낮은 책상은 지금 일을 돕는 보조 동료예요. 최근에 움직인 동료를 찾으려면 리스트로 전환하세요. 한동안 조용한 동료는 설정한 시간에 라운지와 보관함으로 이동합니다.

![동료의 업무 카드를 열고 명령 팔레트에서 다른 세션을 찾는 모습](docs/images/ko/hero.gif)

| 명령 팔레트로 세션 찾기 | 라운지에서 쉬는 동료들 |
| --- | --- |
| ![명령 팔레트로 세션 찾기](docs/images/ko/palette.png) | ![라운지에서 쉬는 동료들](docs/images/ko/lounge.png) |

| 동료의 팝업에서 바로 답장 | 내장 터미널에서 이어서 작업 |
| --- | --- |
| ![동료의 팝업에서 바로 답장](website/assets/showcase/chat-ko.webp) | ![내장 터미널에서 이어서 작업](website/assets/showcase/terminal-ko.webp) |

## 하던 일을 이어받는 방법

| 하고 싶은 일 | 사무실에서 하는 방법 |
| --- | --- |
| 나를 기다리는 동료에게 답하기 | 책상을 눌러 내 요청·진행·최종 응답을 나눠 읽고 팝업에서 답장하세요. 쓰다 만 초안은 세션마다 남습니다. [팝업 채팅 체험](https://kys42.github.io/agent-branch-office/ko/#popup-chat) |
| 실행 중인 터미널로 돌아가기 | macOS·Linux의 실험 기능인 내장 터미널에서 지원되는 CLI를 실행하고 창을 숨겼다가 다시 여세요. 기존 세션은 연결이 확인된 Orca 탭이나 tmux 패널로 이동할 수 있어요. [터미널 지원 범위](docs/development/TERMINAL.md) |
| 다른 동료에게 인계하기 | 기억 서랍에서 도구를 넘나들며 검색하고, 답변에 책갈피를 꽂고, 결정 메모와 산출물을 Markdown으로 넘기세요. MCP 클라이언트도 같은 기록을 검색할 수 있어요. [MCP 연결](docs/development/MCP.md) |
| 무엇이 바뀌었는지 살피기 | 산출물·PR·이슈를 열고 워크트리와 세션별 토큰·추정 비용을 확인하세요. 계정 한도와 갱신 시각은 공급자가 제공하는 범위에서 표시됩니다. [사용량과 작업 위치](docs/development/USAGE-AND-WORKSPACE.md) |
| 다른 기기에서 확인하기 | 신뢰하는 네트워크에서 여러 사무실을 연결하세요. 원격 답장은 해당 컴퓨터의 전송 권한이 필요합니다. 모바일 웹을 켜면 Android 클라이언트에서도 볼 수 있어요. [여러 사무실](docs/development/MULTI-OFFICE.md) · [모바일 웹](docs/development/MOBILE-WEB.md) |

[제품 기능 안내 전체 보기](docs/FEATURES.ko.md) · [바탕화면 데모](https://kys42.github.io/agent-branch-office/ko/#desk-2)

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

- **사용 한도와 비용 순위** — Claude·Codex의 남은 한도와 갱신 시각을 보고, 세션별 토큰이나 추정 비용이 큰 순서로 살펴봐요.
- **모노레포 구역과 Git 위치** — 폴더·워크트리·브랜치 패턴으로 팀을 나눠요. 기록 당시 브랜치와 지금 체크아웃된 브랜치도 구분해요.
- **자리 고정·가리기·퇴근** — 자주 찾는 동료는 고정하고 다른 동료는 다음 대화까지 가려요. 조용한 세션을 라운지나 보관함으로 보낼 시점도 정해요.
- **동료 옷장** — 세션마다 스킨과 색을 골라 작은 화면에서도 내 단골 동료를 알아봐요.
- **화면 공유와 수집 설정** — 발표할 때는 이름과 내용을 가리고, 수집할 때는 제외할 프로젝트와 도구를 고를 수 있어요.

## 동작 방식

공급자별 어댑터가 로컬 세션 기록을 읽고, 워커가 이벤트를 공통 형식으로 바꿔 SQLite에 색인합니다. 사무실·팝업·검색은 같은 대화 ID를 사용하므로 이어 쓴 대화는 원래 책상에 남아요. MCP는 이 색인을 읽기 전용으로 엽니다. [아키텍처](docs/development/ARCHITECTURE.md) · [수집기와 재사용 모듈](docs/development/SESSION-INGESTION.md)

## 데이터가 저장되는 곳

데스크톱 앱은 로컬 세션 기록을 읽어 이 컴퓨터의 SQLite에 색인을 만듭니다. 브라우저 데모는 샘플 세션을 사용합니다. Claude 사용량 조회는 Anthropic에 연결하고, GitHub 카드는 기존 `gh` 로그인으로 조회합니다. 여러 오피스를 연결하면 직접 설정한 컴퓨터 사이에서 데이터를 주고받습니다. **세션 브리핑(베타, 기본 꺼짐)**을 켜면 세션의 최근 메시지를 고른 CLI(Claude Code 또는 Codex, 기존 로그인)의 제공자에게 보내 세션별 요약을 만듭니다. 도구 출력은 보내지 않습니다. 설정에서 수집을 일시 중지하거나 프로젝트를 제외할 수 있습니다.

MCP 서버를 연결하면 에이전트가 같은 색인에서 세션과 북마크를 검색하고 인수인계 자료를 읽을 수 있습니다. 터미널 답장과 원격 공유는 앱에서 별도로 설정합니다. [MCP 연결](docs/development/MCP.md) · [터미널 지원](docs/development/TERMINAL.md) · [원격 오피스](docs/development/MULTI-OFFICE.md)

### 에이전트에서 검색하거나 휴대폰에서 확인하기

MCP 클라이언트는 `office_search`로 세션을 찾고, `office_get_session`으로 작업 근거를 읽고, `office_prepare_handoff`로 그 시점의 인수인계를 만들 수 있습니다. [Claude Code·Codex 설정 예시](docs/development/MCP.md)

휴대폰에서 보려면 컴퓨터에서 모바일 웹을 켜고, 같은 네트워크나 연결된 Tailscale에서 설정에 표시된 주소를 열어 접속 코드를 입력하세요. 컴퓨터끼리 사무실을 연결하는 방식과 권한은 별도로 설정합니다. [모바일 접속](docs/development/MOBILE-WEB.md) · [컴퓨터 간 연결](docs/development/MULTI-OFFICE.md)

<a id="build"></a>

## 소스에서 실행하기

Node.js 24 이상이 필요합니다. 앱을 한 번 열면 로컬 세션 수집을 시작합니다.

```bash
git clone https://github.com/kys42/agent-branch-office.git
cd agent-branch-office
npm ci
npm run build
npm start
```

화면만 보려면 `npx vite --host 127.0.0.1`을 실행한 뒤 [로컬 샘플 사무실](http://127.0.0.1:5173/?demo&lang=ko)을 여세요. 실제 세션을 읽는 수집기까지 함께 개발할 때는 `npm run dev`를 사용합니다.

### 개발과 검증

저장소 루트에서 아래 명령을 실행하세요. UI 테스트는 Playwright의 헤드리스 모드로, 실제 데스크톱 창 검사는 CI에서 실행합니다. 영어·한국어 문구는 [타입이 지정된 언어 카탈로그](src/shared/i18n/locales)에 있습니다.

```bash
npm run typecheck
npm test
npx playwright install chromium
npm run test:ui
```

[아키텍처](docs/development/ARCHITECTURE.md) · [세션 수집](docs/development/SESSION-INGESTION.md) · [상태 표시 정책](docs/golden/STATUS-POLICY.md) · [macOS 서명과 빌드](docs/development/MACOS-RELEASE.md) · [전체 문서](docs/README.md)

**라이선스** · [PolyForm Noncommercial 1.0.0](LICENSE.md)에 따라 비상업적 목적으로 이용할 수 있습니다. 함께 제공되는 외부 코드와 에셋에는 [각각의 라이선스](THIRD_PARTY_NOTICES.md)가 적용됩니다.
