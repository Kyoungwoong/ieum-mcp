# v0.2.0 프로젝트 지식 사용법

## 기존 프로젝트에서 전환

두 클라이언트의 기존 서버를 종료하고 사용자 홈 아래 `.ieum/projects/<경로 해시>/`를 백업한다. 빌드 후 새 서버가 처음 연결될 때 해당 프로젝트 DB를 자동 이관한다. 같은 프로젝트를 쓰는 서버는 모두 업데이트한다. 구버전으로 되돌릴 때는 새 서버를 종료하고 이관 전 백업을 사용한다. 백업 이후 기록은 구버전에서 볼 수 없다.

## 결정과 대체 이력

`record_decision`에 아래 입력을 보낸다. source는 호출자가 제시한 근거 출처다. 서버는 ID와 UTC 저장 시각을 추가하며, 출처의 진위는 검증하지 않는다.

```json
{"decision":"CSV를 스트리밍 처리","rationale":"메모리 사용량 제한","alternatives":["전체 파일 읽기"],"source":"ADR-7"}
```

`get_architecture_decisions`에 빈 객체를 보내 유효한 결정을 조회한다. 결정을 바꾸려면 새 입력에 `supersedes`로 직전 ID를 넣는다. 이전 ID가 없거나 이미 대체됐다면 `REVISION_CONFLICT`가 반환된다. `{"includeHistory":true}`로 이전 내용과 후속 ID인 `supersededBy`를 확인할 수 있다.

## 실패와 컨벤션

`record_failed_attempt`에는 관찰한 증상과 추정 원인을 구분해서 기록한다. confidence는 suspected 또는 confirmed일 때 cause가 필수이며 unknown이면 생략한다. taskId는 선택 사항이며 프로젝트 내의 작업 ID만 허용한다.

```json
{"attempt":"쉼표로 분리","observation":"두 열이 세 열로 읽힘","cause":"따옴표 안 쉼표","confidence":"suspected","retryWhen":"인용 필드 처리 후","source":"CSV 테스트"}
```

`record_convention`도 supersedes로 기존 규칙을 대체할 수 있다.

```json
{"rule":"UTF-8로 저장","rationale":"도구 간 호환","source":"README"}
```

`get_current_task`에 아래 옵션을 각각 또는 함께 보낸다. 요청한 배열만 응답 최상위의 failures와 conventions에 추가된다. 현재 작업이 없어도 프로젝트 전체 실패와 유효한 규칙을 최신순으로 조회한다.

```json
{"includeFailures":true,"includeConventions":true}
```

## 검증 결과

[기존 checkpoint_task 입력](foundation.md)에 다음 필드를 추가할 수 있다. 매번 해당 체크포인트에서 보고할 전체 목록을 전달한다. 명령은 서버가 실행하지 않는다. 상태는 passed, failed, not_run 중 하나이며 원본 로그와 비밀값은 입력하지 않는다.

```json
{"verifications":[{"command":"node --test","status":"passed","summary":"정상 행 1건 통과"},{"command":"node --test quoted.test.js","status":"not_run","summary":"인용 필드 구현 대기"}]}
```

조회 결과는 task.verifications에 표시된다. 생략은 검증 보고가 없다는 뜻이며 명시적으로 미실행을 보고하는 not_run과 구분한다.
