# v0.1.0 상세 설계

첫 버전의 성공 조건은 Claude Code에서 저장한 작업을 서버 종료 후 Codex가 그대로 읽고 다음 체크포인트를 안전하게 남기는 것이다. 아래 계약은 개발 버전 기준이다.

## 실행 범위

두 클라이언트는 같은 OS 사용자 환경에서 서버에 같은 `--project <절대 디렉터리 경로>`를 전달한다. 예를 들어 Windows 프로젝트를 WSL에서 작업하면 두 서버 모두 같은 WSL 배포판에서 실행한다. 시작 시 경로가 누락됐거나 상대 경로, 없는 경로, 파일이면 stderr에 이유를 쓰고 비정상 종료한다. stdout은 MCP 전용이다.

서버 하나는 프로젝트 하나만 연다. 도구 인자로 경로를 바꿀 수 없다. [ADR 0003](adr/0003-project-storage.md)에 식별 규칙과 DB 위치를 정의한다.

## 도구 계약

### get_current_task

입력은 빈 객체 `{}`다. 기록이 없으면 다음 값을 반환한다. 완료된 작업도 새 작업이 시작될 때까지 조회할 수 있다.

```json
{"version":0,"task":null}
```

### checkpoint_task

먼저 조회한 version을 expectedVersion에 넣는다. 첫 저장과 새 작업 시작에는 taskId를 생략하고, 이어서 저장할 때는 조회한 task.id를 전달한다. 매번 전체 상태를 보낸다.

```json
{
  "expectedVersion": 0,
  "goal": "CSV 가져오기",
  "acceptanceCriteria": ["정상 행 저장", "잘못된 행 번호 표시"],
  "status": "in_progress",
  "progress": "정상 행 저장 구현 및 테스트 통과",
  "nextAction": "잘못된 행의 줄 번호를 검증한다"
}
```

저장 성공 응답과 직후 조회 응답은 동일하다. ID와 UTC 저장 시각은 서버가 생성한다.

```json
{
  "version": 1,
  "task": {
    "id": "bde3f7d1-d350-46cc-b62a-d81cf8ea5e97",
    "savedAt": "2026-12-18T05:00:00.000Z",
    "goal": "CSV 가져오기",
    "acceptanceCriteria": ["정상 행 저장", "잘못된 행 번호 표시"],
    "status": "in_progress",
    "progress": "정상 행 저장 구현 및 테스트 통과",
    "nextAction": "잘못된 행의 줄 번호를 검증한다"
  }
}
```

- expectedVersion은 0 이상의 안전한 정수, taskId는 선택적 UUID다. 그 외 예시 필드는 필수다. 정의되지 않은 키와 공백뿐인 문자열을 거부한다. 완료 조건은 한 개 이상이다.
- status는 `in_progress`, `blocked`, `done` 중 하나다. 진행 중과 차단 상태는 서로 전환하거나 완료할 수 있다. 완료 상태에서만 nextAction은 반드시 null이다.
- 진행 중이거나 차단된 작업이 있으면 다른 작업으로 덮어쓸 수 없다. 완료된 작업은 수정하지 않는다. 이후 taskId 없이 저장하면 새 ID를 발급하고 프로젝트 버전은 계속 증가한다.
- v0.1.0에서는 검증 내용을 progress에 요약한다. 구조화된 검증 결과는 v0.2.0, Git 상태 수집은 v0.5.0에 추가한다.

### 응답과 복구

성공 시 MCP 결과의 structuredContent에 위 객체를 넣고 content에도 같은 JSON 텍스트를 제공한다. 도구 실행 오류는 isError를 true로 두고 content에 JSON 오류를 담는다. 스키마 위반은 SDK 입력 검증에서 거부한다.

```json
{"code":"VERSION_CONFLICT","currentVersion":2,"message":"최신 작업을 조회하고 변경 내용을 조정하세요."}
```

| 오류 | 클라이언트 행동 |
| --- | --- |
| VERSION_CONFLICT | 최신 작업을 읽고 의도한 변경과 조정한다. 버전만 바꿔 자동 재전송하지 않는다. |
| TASK_CONFLICT | 최신 작업 ID와 완료 여부를 확인한다. 기존 작업을 임의로 완료하지 않는다. |
| STORAGE_BUSY | 잠금이 풀린 뒤 같은 버전으로 재시도한다. |
| STORAGE_ERROR | 저장 성공으로 간주하지 않는다. 원인을 확인하고 다시 조회한다. |

저장 직후 연결이 끊겨도 재조회한 내용을 먼저 비교한다. 동일한 요청이 재전송돼도 기존 버전으로는 두 번 저장되지 않는다.

## 구현 검증표

- [x] Git 없는 디렉터리에서 첫 조회가 버전 0이다. A에 저장한 뒤 B는 비어 있고 A의 심볼릭 링크는 A와 같은 저장소를 사용한다.
- [x] CSV 작업을 stdio로 저장하고 프로세스를 종료한다. 새 프로세스의 조회 결과가 ID와 시각을 포함해 저장 응답과 일치한다.
- [x] 잘못된 입력, 다른 작업 ID, 미완료 작업 교체는 모두 이력을 바꾸지 않는다. 완료 후 새 작업은 다른 ID와 직전 버전 + 1을 받는다.
- [x] 두 프로세스가 같은 버전으로 저장하면 하나만 반영된다. 장시간 잠금과 중간 실패는 [ADR 0004](adr/0004-checkpoints.md)의 기준으로 검증했다.
- [ ] 실제 Claude Code와 Codex에서 같은 경로를 설정해 대화 복사 없이 다음 행동을 복원한다. 자동화한 stdio 테스트와 실제 연동 결과를 따로 기록한다.
