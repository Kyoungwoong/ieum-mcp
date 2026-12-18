# 현재 작업

## 목표와 완료 조건

Codex와 Claude Code가 같은 지침을 읽고 작업을 이어갈 수 있도록 한다. 공통 문서 검사와 작업 브랜치 검사가 동작하고 main에 초기 기준점이 생기면 완료한다.

## 상태

공통 작업 지침, Claude Code 참조, 브랜치 규칙과 검사 스크립트를 작성했다. 서버 구현과 기술 스택 결정은 아직 진행하지 않았다.

## 검증

`bash scripts/check.sh`의 문서 검사를 통과했다. 임시 Git 저장소에서 `--branch`가 feat/task-checkpoint를 허용하고 main과 feat/Bad를 거부하는 것을 확인했다. 제품 테스트는 서버 구현 전이라 미실행 상태다.

GitHub 저장소 Kyoungwoong/ieum-mcp의 main에 초기 커밋이 있다. 최초 작업 환경에서는 .git이 읽기 전용이라 로컬 초기화에 실패했다.

## 다음 작업

로컬 작업 전 `git status -sb`로 원격 main과의 동기화 상태를 확인한다. 첫 인수인계 시나리오에 필요한 기술 스택을 결정한다.
