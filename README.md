# ieum-mcp

Claude Code에서 멈춘 개발 작업을 Codex의 새 세션에서 이어가기 위한 로컬 MCP 서버다. v0.2.0 개발 버전은 체크포인트와 함께 기술 결정, 실패 사례, 프로젝트 규칙과 검증 결과를 기록한다.

기존 DB는 처음 실행할 때 자동으로 이관된다. 구버전으로 되돌리려면 백업이 필요하므로 [전환 방법과 MCP 입력 예시](docs/project-memory.md)를 먼저 확인한다.

## 실행

Node.js 24.16 이상과 pnpm이 필요하다. 저장소 루트에서 다음을 실행한다.

```bash
pnpm install
pnpm run build
node dist/main.js --project /absolute/path/to/project
```

stdio 서버는 터미널에 안내를 출력하지 않고 클라이언트 요청을 기다린다. 두 클라이언트에 아래와 같은 실행 명령과 인자를 등록한다. 첫 경로는 빌드된 ieum 서버, 두 번째는 작업 대상 디렉터리다. 둘 다 실제 절대 경로로 바꾼다.

```json
{
  "command": "node",
  "args": ["/absolute/path/to/ieum/dist/main.js", "--project", "/absolute/path/to/project"]
}
```

같은 OS 사용자 환경에서 같은 프로젝트 경로를 사용해야 한다. 기록은 사용자 홈의 `.ieum/projects/<경로 해시>/context.db`에 평문으로 저장된다. 비밀값을 넣지 않는다. 프로젝트 경로를 바꾸면 다른 기록으로 인식한다.

1. `get_current_task`에 빈 객체를 보내 버전과 현재 작업을 확인한다.
2. [저장 예시](docs/foundation.md)를 참고해 `checkpoint_task`로 전체 상태를 보낸다. 진행 중인 작업을 갱신할 때는 taskId를 포함한다.
3. 다른 클라이언트에서 다시 조회한다. 버전이 충돌하면 최신 내용을 검토하고 변경점을 반영해 저장한다.

## MVP 목표

개발자가 “어제 하던 작업 이어서 진행해줘”라고 요청하면 새 에이전트가 목표와 완료 조건, 마지막 검증 결과, 실패했던 접근을 확인한다. 현재 코드와 기록이 일치하는지 점검한 뒤 남은 작업부터 시작한다.

평소 기록은 에이전트가 맡는다. 개발자는 필요할 때 기록을 열람하고 정정하거나 삭제할 수 있다. 기본 동작에 외부 서비스나 별도 유료 API 키가 필요 없도록 한다.

개인 프로젝트에서 직접 사용해 효과를 검증하고, 다른 개발자가 설치할 수 있는 오픈소스 배포를 목표로 한다. 팀용 중앙 서버는 초기 범위에서 제외한다.

## 설계 문서

- [MVP 요구사항](docs/requirements.md)에서 인수인계 시나리오, 도구별 책임과 완료 조건을 확인한다.
- [아키텍처](docs/architecture.md)는 체크포인트를 저장하고 새 세션에서 복원하는 흐름을 설명한다.
- [로드맵](docs/roadmap.md)은 첫 작동 버전부터 정식 공개까지 각 버전의 검증 목표를 정리한다.
- [v0.1.0 상세 설계](docs/foundation.md)에서 프로젝트 연결 방식, 두 MCP 도구의 요청·응답 예시와 충돌 처리 기준을 확인한다.
- [Claude Code → Codex 인수인계 실험](docs/handoff-validation.md)에서 실제 작업 복원 결과와 검증 범위를 확인한다.
- 기술 결정과 근거는 [맥락 수집 방식](docs/adr/0001-context-capture.md)과 [로컬 서버 구조 및 기술 스택](docs/adr/0002-local-architecture.md)에 기록한다.

## 개발

`pnpm check`는 Biome 린트, TypeScript 빌드와 Vitest를 실행한다. 빌드 후 `pnpm run test:stdio`로 같은 인수인계 시나리오만 실행할 수도 있다. Node 자식 프로세스의 기본 입출력이 제한된 Linux 환경에서는 `IEUM_TEST_PIPES=1 pnpm run test:stdio`로 셸 파이프를 사용한다. 테스트는 임시 디렉터리에 격리된다.

[공통 작업 지침과 브랜치 전략](AGENTS.md) 및 [인수인계](CURRENT_TASK.md)를 확인한다.
저장소 루트에서 `bash scripts/check.sh`로 문서와 Git 상태를 검사한다.
작업 브랜치 검증에는 `bash scripts/check.sh --branch`를 사용한다.
