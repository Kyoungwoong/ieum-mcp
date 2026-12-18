# 0004. 작업별 스냅샷과 프로젝트 단위 버전으로 충돌을 감지한다

2026-12-18 채택. [도구 계약](../foundation.md)의 저장 규칙을 정의한다.

## 모델

v0.1.0은 프로젝트당 현재 작업 하나를 지원한다. Task는 목표를 이어가는 동안 유지되는 식별자이고 Checkpoint는 한 시점의 전체 상태다. 프로젝트마다 DB가 하나이므로 별도 projects 테이블은 두지 않는다.

| 테이블 | 열과 제약 |
| --- | --- |
| tasks | id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL |
| checkpoints | version INTEGER PRIMARY KEY 양수, task_id TEXT REFERENCES tasks(id), saved_at TEXT, goal TEXT, acceptance_criteria TEXT(JSON 배열), status TEXT, progress TEXT, next_action TEXT |

체크포인트는 next_action 외에 모두 필수다. 상태와 다음 행동의 관계를 CHECK로 검사하고 외래 키 검사를 연결마다 활성화한다. 스키마 버전은 PRAGMA user_version으로 관리한다. 최초 생성은 쓰기 트랜잭션에서 버전을 확인한 뒤 1로 올린다. 더 높은 버전은 열지 않고 기존 DB를 보존한다.

현재 작업은 version 내림차순 첫 행으로 복원한다. 이력이 없으면 버전 0이다. 최신 상태를 별도 복제하지 않으므로 이력과 현재 상태가 달라질 여지가 줄어든다. 전체 스냅샷은 저장량이 늘지만 변경 이벤트를 재생할 필요가 없다. 일반 저장은 행을 추가하며 사용자 정정과 삭제 정책은 v0.5.0에서 다룬다.

## 쓰기와 실패 처리

1. 입력 형태를 검증한다. 연결마다 busy_timeout을 3000ms로 설정하고 BEGIN IMMEDIATE로 쓰기 권한을 얻는다.
2. 잠금 획득 후 최신 버전을 다시 읽는다. expectedVersion과 다르면 VERSION_CONFLICT를 반환한다. 새 작업을 시작해도 버전을 초기화하지 않아 오래된 요청을 구분한다.
3. 작업 ID와 전환 규칙을 확인한다. 위반 시 TASK_CONFLICT다. 새 작업이면 tasks에 먼저 삽입한다.
4. 현재 버전 + 1로 체크포인트를 삽입한다. COMMIT 성공 후에만 이번에 저장한 스냅샷을 반환한다.
5. 실패 시 열린 트랜잭션을 롤백한다. 잠금 대기 만료는 STORAGE_BUSY, 그 외 DB 오류는 STORAGE_ERROR로 분류한다. 원본 SQL과 경로를 응답에 넣지 않는다.

SQLite의 쓰기 잠금만으로는 에이전트가 과거에 읽은 상태를 바탕으로 순차 덮어쓰기 하는 문제를 막지 못한다. 그래서 버전 비교도 같은 트랜잭션에서 수행한다.

## 검증 기준

빈 DB에서 두 프로세스가 동시에 버전 0으로 시작하면 작업과 체크포인트가 각각 하나만 남아야 한다. tasks 삽입 직후 의도적으로 오류를 발생시키면 두 테이블 모두 비어 있어야 한다. 다른 프로세스가 대기 제한보다 오래 잠금을 잡으면 STORAGE_BUSY가 발생하고, 잠금 해제 뒤 기존 버전으로 다시 저장할 수 있어야 한다.
