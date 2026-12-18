# 변경 이력

## Unreleased

- 결정과 대체 이력, 실패 기록, 컨벤션을 다루는 MCP 도구 4개와 선택적 조회 옵션을 추가했다.
- 체크포인트에 검증 명령, 상태와 요약을 기록할 수 있다. [DB 이관 전 백업 안내](docs/project-memory.md)

## v0.1.0 — 2026-12-18 (개발 태그)

- stdio MCP 도구 `get_current_task`와 `checkpoint_task`를 추가했다.
- 프로젝트 경로별 SQLite 저장소와 버전 충돌 방지, 완료 후 새 작업 시작을 지원한다.
- [Claude Code에서 Codex로 작업을 인수인계](docs/handoff-validation.md)하고 같은 작업의 완료 상태를 확인했다.
