# 러닝북: Telegram 알림·승인 규약

Telegram Bot API는 히스토리 조회가 불가능하다(도착 메시지만 봄). 그래서 제안 시점과
승인 시점을 `state/pending-approvals.md` 파일로 분리한다.

## 알림 (단방향)

**양식은 여기서 정의하지 않는다.** 계약과 렌더 규칙의 진실 공급원은
`/Users/daegong/projects/scripts/ops-report/README.md`이며, 발송은 같은 디렉터리의
`send.py`가 독점한다. 호출자는 사실만 JSON으로 넘긴다.

양식을 두 곳에 적어 두면 갈라진다. 실제로 2026-04부터 이 문서에 3줄 양식이 적혀 있었으나
발송물은 수천 자 산문이었고, 그래서 조립을 코드로 옮겼다.

정기 다이제스트는 09:00·21:00 두 슬롯이다. 이상이 없어도 반드시 보낸다 — 침묵이
"정상"과 "발송기 고장"을 구분하지 못하면 안 된다.

## 승인 (양방향)

🟡 액션은 다음 절차를 따른다.

### 제안 (액션을 만난 에이전트)

1. 승인 ID를 만든다: `AP-YYYYMMDD-NN` (NN은 그날 일련번호).
2. `state/pending-approvals.md`의 "대기 중"에 항목을 추가한다:
   ```
   ### AP-YYYYMMDD-NN
   - 액션: <한 줄 요약>
   - 근거: <왜 필요한가>
   - 영향: <무엇이 바뀌나>
   - 실행 절차: <승인 시 그대로 수행할 명령/단계>
   - 상태: 대기
   ```
3. Telegram으로 같은 내용을 보낸다 (ID 포함). 끝에 안내:
   `승인하려면 "승인 AP-...", 반려는 "반려 AP-..."`
   카드는 승인 전용 봇(`~/.config/inkbaduk/approval-bot.env`)으로 보낸다. 다른 봇으로 보내면 답장을 받을 곳이 없다.

### 처리 (`ops/approval-listener.py` → `approval-execute-prompt.md`)

launchd `com.inkbaduk.approval-listener`가 1분마다 승인 전용 봇의 답장을 읽는다.

1. 본인(`TELEGRAM_CHAT_ID`)이 1:1 대화방에 직접 쓴 메시지만 인정한다. 전달된 메시지는 무시한다.
2. 카드에 "승인"·"반려"로 답장하거나 `승인 AP-...`만 적은 메시지를 명령으로 본다. 다른 말이 섞이면
   실행하지 않고 형식을 안내한다.
3. "대기 중"에 있는 카드면 접수를 알리고 헤드리스 세션으로 실행한다. 절차는 `approval-execute-prompt.md`다.
4. 완료는 `kind: ack`로, 중단은 카드의 상태 줄과 함께 회신한다. 중단된 카드는 큐에 남는다.

실행 기록은 `state/log/approval-execute-runs.log`, 수신 오류는 `state/log/approval-listener.err.log`에 있다.

### 미처리 리마인드

오케스트레이터는 매 실행 시 "대기 중" 항목 수를 세어, 1건 이상이면 일일 요약에
"보류 승인 N건"으로 포함한다.
