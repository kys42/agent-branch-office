# Agent Branch Office 출시 준비 검토

기준일: 2026-12-12 (KST). 이 문서는 제품·배포 상태 점검이며 출시 공지가 아니다.

## 결론

샘플 데모를 보여주고 피드백을 받을 수는 있다. 설치 중심 홍보는 새 사용자가 데이터 범위를 이해하고 버전·OS별로 가능한 행동을 알 수 있는 배포 후보를 만든 뒤 진행한다. 첫 사용 사례는 **여러 세션 중 내 답이 필요한 작업을 찾아 원래 맥락으로 돌아가기**다.

## 기준과 기능 지도

- 공개 설치본: [v0.1.0-preview.1](https://github.com/kys42/agent-branch-office/releases/tag/v0.1.0-preview.1), 소스 `a32ca77`. Apple Silicon DMG, Windows x64 무서명 portable ZIP.
- 검토한 소스: [main 787ee2c](https://github.com/kys42/agent-branch-office/commit/787ee2c20bbb1351fdf9b0ce70799aa3da5c8cc0). [프리뷰와 비교](https://github.com/kys42/agent-branch-office/compare/a32ca77...787ee2c)하면 검토 당시 60커밋 앞이다. 최신 소스에 있는 기능은 공개 설치본 제공의 증거가 아니다.
- [공개 샘플](https://kys42.github.io/agent-branch-office/demo/?demo&lang=ko)은 예시 데이터다. 네이티브 앱에서 다시 열기·답장·승인까지 되는지는 제품과 배포판에서 별도로 확인한다.

| 흐름 | 소스에서 확인한 기능 | 출시 시 분리해서 적을 것 |
|---|---|---|
| 지금 볼 일 찾기 | 공급자 기록 탐지·수집, 세션 상태·검색·필터, 오피스·미니 모드와 알림, 작업 카드, 프로젝트·워크트리 구분 | 도구 설치·과거 로그·진행 상태를 다른 신호로 표시; 샘플과 내 기록을 구분 |
| 맥락 되찾기 | 세션 상세와 타임라인, 메모·북마크·검색, 브리핑, 리더·핀, 토큰·비용·한도 표기 | 조회 결과와 실행 완료는 다름; 정확한 지원 범위·데이터 전달을 표시 |
| 다시 이어가기 | 지원 조건이 맞는 세션 원래 창 열기, 로컬 터미널 연동, 일부 기존 대화 답장·재개, 별도 승인 응답 | OS·공급자·일반/포크/보조 대화별로 **보기 / 열기 / 전송 / 재개 / 승인**을 독립 표시 |
| 다른 표면 | 브라우저 샘플, 다른 컴퓨터 연결, 모바일 보조 클라이언트, 읽기 MCP | 같은 기능 보장 아님. 원격 제어·모바일 설치품·일반 배포를 별개로 표시 |

상세 가이드: [기능 흐름](https://github.com/kys42/agent-branch-office/blob/787ee2c/docs/FEATURES.ko.md) · [Windows 지원 범위](https://github.com/kys42/agent-branch-office/blob/787ee2c/docs/development/WINDOWS.md) · [전송·재개 계약](https://github.com/kys42/agent-branch-office/blob/787ee2c/docs/development/TERMINAL.md).

## 먼저 할 일

1. **첫 날: 샘플 → 연결 선택 → 첫 내 세션.** 샘플을 선택한 사람은 자기 기록을 연결하지 않고 둘러볼 수 있어야 한다. 로컬 기록 읽기, 로컬에 남는 정보, 화면 가리기, 수집 중지, 저장 내용 삭제는 서로 다른 기능으로 설명한다. 버전·한도·모델 브리핑 등 네트워크 조회의 목적과 켜고 끄는 위치도 구분한다.
2. **다음 날: 필요한 기록이 있다고 확신할 수 있게.** 동명 프로젝트는 개별 식별자로 숨김을 적용하고, 메모 등 검색 조건은 화면 결과 수를 제한하기 전에 적용한다. 검토 당시 격리한 합성 데이터에서 동명 폴더가 같이 숨겨지는 현상과 메모 필터의 거짓 빈 결과를 재현했다.
3. **첫 답장: 보내지 못한 이유와 반영 여부를 명확히.** 지원하지 않는 대상, 연결·권한 문제, 미확인을 분리하고 의도한 원래 창 또는 대체 행동을 안내한다. 접수·기록 반영 확인·실패·미확인을 구분한다. 보조 세션 대상으로 자동 새 대화를 만들거나 불확실한 전송을 재시도하지 않는다. 기존 [#171](https://github.com/kys42/agent-branch-office/issues/171), [#511](https://github.com/kys42/agent-branch-office/issues/511), [#513](https://github.com/kys42/agent-branch-office/issues/513) 범위와 연계한다.
4. **적절한 버전이 실제로 내려가게.** 한·영 사이트, README와 릴리스 노트에서 대상 플랫폼·빌드 SHA·파일명·지원 기능·체크섬을 맞춘다. 프리뷰에서 새 빌드로 옮기는 수동 경로, 데이터 보존·롤백 확인을 별도로 안내한다. Windows 무서명 ZIP, Intel Mac·Linux 공개 설치품 부재 등은 지원표에 표시한다.
5. **설치 옆에 사용 범위를 알리기.** 현재 [PolyForm Noncommercial 라이선스](https://github.com/kys42/agent-branch-office/blob/787ee2c/LICENSE.md)는 소스 공개 비상업 조건이다. 회사 업무와 상업 사용을 대상에 포함할지는 별도 제품·라이선스 결정으로 남긴다.

## 검증 및 소규모 베타 조건

- 소스와 공개 배포 메타데이터, 격리 Windows에서 실제 합성 기록과 브라우저 기능을 점검했다. 실제 사용자 계정의 네트워크 전송, 새 서명 설치본의 새 기기 설치·이전, Mac 실제 UI 입력과 송수신, 운영 성능은 이번 검토에서 확인하지 않았다.
- 공개 배포 전 빈 환경 하나와 기존 프리뷰 환경 하나에서 순서대로 설치 → 샘플 선택 → 한 공급자 연결 → 대기 카드 열기 → 같은 작업 열기 → 종료·다시 시작 → 업그레이드와 복구를 검수한다. 플랫폼별로 확인한 기능만 약속한다.
- 먼저 개인 개발자에게 [샘플 데모](https://kys42.github.io/agent-branch-office/demo/?demo&lang=ko)로 피드백을 받고, Apple Silicon의 검증된 후보부터 소규모 설치 베타를 열 것을 제안한다. Windows x64는 서명·실기기 범위가 확인되기 전까지 실험 프리뷰로 둔다.

## 추적 이슈

- [#515](https://github.com/kys42/agent-branch-office/issues/515) 첫 실행에서 로컬 기록 수집과 외부 사용량 조회를 구분하고, 한도 조회를 선택 기능으로
- [#516](https://github.com/kys42/agent-branch-office/issues/516) 기억 서랍의 ‘메모 있는 기록’ 필터를 페이지 제한보다 먼저 적용
- [#517](https://github.com/kys42/agent-branch-office/issues/517) 이름이 같은 두 프로젝트를 기록 제외 설정에서 독립적으로 선택
- [#518](https://github.com/kys42/agent-branch-office/issues/518) 기록에서 숨기기와 프로젝트를 수집하지 않기를 별도 설정으로
- [#519](https://github.com/kys42/agent-branch-office/issues/519) 세션 브리핑을 켠 상태에서 요약 엔진을 바꿀 때 새 제공자 확인
- [#520](https://github.com/kys42/agent-branch-office/issues/520) Windows와 macOS·Linux의 지원 범위를 회귀 테스트에 명시

기존 이슈 재사용: [#166](https://github.com/kys42/agent-branch-office/issues/166)·[#167](https://github.com/kys42/agent-branch-office/issues/167) Windows, [#171](https://github.com/kys42/agent-branch-office/issues/171) 원격 전송, [#475](https://github.com/kys42/agent-branch-office/issues/475) 업데이트, [#511](https://github.com/kys42/agent-branch-office/issues/511) 전송 결과, [#513](https://github.com/kys42/agent-branch-office/issues/513) 질문 응답.
