#!/usr/bin/env bash
# check-claude-auth.sh의 만료 판정(ok/warn/fail)과 종료코드를 픽스처 자격증명으로 검증한다.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$SCRIPT_DIR/../.." && pwd)"
TARGET="$REPO/ops/check-claude-auth.sh"

pass=0; fail=0
check() { # $1=설명 $2=기대값 $3=실제값
  if [ "$2" = "$3" ]; then echo "  ok — $1"; pass=$((pass+1))
  else echo "  FAIL — $1 (기대 $2, 실제 $3)"; fail=$((fail+1)); fi
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# now 픽스처: 2026-09-04 12:00:00 KST → epoch
NOW=$(date -j -f "%Y-%m-%d %H:%M:%S" "2026-09-04 12:00:00" +%s 2>/dev/null \
  || date -d "2026-09-04 12:00:00" +%s)
TOKEN="sk-ant-oat01-fixture_DO-NOT-PRINT"

write_cred() {  # write_cred <refreshTokenExpiresAt(ms)>
  printf '{"claudeAiOauth":{"accessToken":"%s","refreshToken":"%s","refreshTokenExpiresAt":%s}}\n' \
    "$TOKEN" "$TOKEN" "$1" > "$tmp/cred.json"
}

out=""; rc=0
run() {  # run [자격증명 명령] — 기본은 픽스처 파일 cat
  local cmd="${1:-cat $tmp/cred.json}"
  rc=0
  out=$(NOW="$NOW" CLAUDE_TOKEN_FILE="$tmp/no-token" CLAUDE_CREDENTIALS_CMD="$cmd" \
    bash "$TARGET" 2>/dev/null) || rc=$?
}

prefix() { echo "$out" | head -1 | cut -d: -f1; }

echo "1) 만료까지 10일 12시간 → ok D-10"
write_cred $(( (NOW + 10 * 86400 + 43200) * 1000 ))
run
check "종료코드 0" 0 "$rc"
check "접두 ok" "ok" "$(prefix)"
check "D-10 표기" 1 "$(echo "$out" | grep -c 'D-10')"
check "토큰 미노출" 0 "$(echo "$out" | grep -c "$TOKEN")"

echo "2) 만료까지 71시간 (72h 경계 안쪽) → warn"
write_cred $(( (NOW + 71 * 3600) * 1000 ))
run
check "종료코드 2" 2 "$rc"
check "접두 warn" "warn" "$(prefix)"
check "/login 권장 문구" 1 "$(echo "$out" | grep -c 'claude /login 권장')"

echo "3) 이미 만료 (1시간 전) → fail"
write_cred $(( (NOW - 3600) * 1000 ))
run
check "종료코드 1" 1 "$rc"
check "접두 fail" "fail" "$(prefix)"
check "/login 필요 문구" 1 "$(echo "$out" | grep -c 'claude /login 필요')"

echo "4) JSON 깨짐 → 확인 불가 warn"
printf 'not a json {{{\n' > "$tmp/cred.json"
run
check "종료코드 2" 2 "$rc"
check "접두 warn" "warn" "$(prefix)"
check "확인 불가 문구" 1 "$(echo "$out" | grep -c '확인 불가')"

echo "5) 자격증명 명령 실패 → 확인 불가 warn"
run false
check "종료코드 2" 2 "$rc"
check "접두 warn" "warn" "$(prefix)"
check "확인 불가 문구" 1 "$(echo "$out" | grep -c '확인 불가')"

echo "6) 필드 없음 (다른 JSON) → 확인 불가 warn"
printf '{"other":{"x":1}}\n' > "$tmp/cred.json"
run
check "종료코드 2" 2 "$rc"
check "접두 warn" "warn" "$(prefix)"
check "확인 불가 문구" 1 "$(echo "$out" | grep -c '확인 불가')"

echo "7) 기본 자격증명 명령 — security에 넘기는 인자가 쪼개지지 않는다"
# 회귀 대상. 서비스명 "Claude Code-credentials"의 공백이 두 인자로 갈리면
# 실기에서만 '확인 불가'가 나고 테스트는 전부 통과해 버린다.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/security" <<SHIM
#!/usr/bin/env bash
[ "\$1" = "find-generic-password" ] && [ "\$2" = "-s" ] \\
  && [ "\$3" = "Claude Code-credentials" ] && [ "\$4" = "-w" ] || exit 1
cat "$tmp/cred.json"
SHIM
chmod +x "$tmp/bin/security"
write_cred $(( (NOW + 10 * 86400 + 43200) * 1000 ))
rc=0
out=$(NOW="$NOW" CLAUDE_TOKEN_FILE="$tmp/no-token" PATH="$tmp/bin:$PATH" \
  bash "$TARGET" 2>/dev/null) || rc=$?
check "종료코드 0" 0 "$rc"
check "접두 ok" "ok" "$(prefix)"

# --- 장기 토큰 파일(claude setup-token) 모드 ---
# 파일 저장 시각을 NOW 기준 N일 전으로 맞춘다. touch -d/-t 차이를 피해 python으로 설정.
put_token() {  # put_token <저장 후 경과 일수> [권한]
  printf '%s\n' "$TOKEN" > "$tmp/token"
  chmod "${2:-600}" "$tmp/token"
  python3 -c 'import os,sys; t=int(sys.argv[2]); os.utime(sys.argv[1], (t, t))' \
    "$tmp/token" $(( NOW - $1 * 86400 ))
}
run_token() {  # 키체인 명령은 실패하도록 둬서 토큰 분기만 타는지 확인한다
  rc=0
  out=$(NOW="$NOW" CLAUDE_TOKEN_FILE="$tmp/token" CLAUDE_CREDENTIALS_CMD=false \
    bash "$TARGET" 2>/dev/null) || rc=$?
}

echo "8) 장기 토큰 저장 10일 경과 → ok D-355, 키체인 무시"
put_token 10
run_token
check "종료코드 0" 0 "$rc"
check "장기 토큰 표기" 1 "$(echo "$out" | grep -c '^ok: Claude 장기 토큰 D-355')"
check "토큰 미노출" 0 "$(echo "$out" | grep -c "$TOKEN")"

echo "9) 장기 토큰 355일 경과 (14일 이내) → warn 재발급 권장"
put_token 355
run_token
check "종료코드 2" 2 "$rc"
check "재발급 권장 문구" 1 "$(echo "$out" | grep -c 'claude setup-token 재발급 권장')"

echo "10) 장기 토큰 366일 경과 → fail"
put_token 366
run_token
check "종료코드 1" 1 "$rc"
check "재발급 필요 문구" 1 "$(echo "$out" | grep -c 'claude setup-token 재발급 필요')"

echo "11) 토큰 파일 권한 644 → warn chmod"
put_token 10 644
run_token
check "종료코드 2" 2 "$rc"
check "chmod 안내" 1 "$(echo "$out" | grep -c 'chmod 600')"

echo "12) 토큰 파일에 명령어가 저장됨(클립보드 사고) → fail 형식 오류"
put_token 10
printf 'mkdir -p ~/.config/inkbaduk && chmod 700 ~/.config/inkbaduk\n' > "$tmp/token"
run_token
check "종료코드 1" 1 "$rc"
check "형식 오류 문구" 1 "$(echo "$out" | grep -c '^fail: Claude 장기 토큰 파일 형식 오류')"
check "파일 내용 미노출" 0 "$(echo "$out" | grep -c 'mkdir')"

echo "13) 접두사는 맞지만 토큰 뒤에 다른 문자가 붙음 → fail 형식 오류"
printf '%s claude -p "say ok"\n' "$TOKEN" > "$tmp/token"; chmod 600 "$tmp/token"
run_token
check "종료코드 1" 1 "$rc"
check "토큰 미노출" 0 "$(echo "$out" | grep -c "$TOKEN")"

echo "14) 앞뒤 공백·줄바꿈이 섞인 정상 토큰 → ok (러너도 공백을 지운다)"
printf '  %s\n\n' "$TOKEN" > "$tmp/token"; chmod 600 "$tmp/token"
run_token
check "종료코드 0" 0 "$rc"

echo "15) 접두사만 있고 본문이 없음 → fail"
printf 'sk-ant-oat01-\n' > "$tmp/token"; chmod 600 "$tmp/token"
run_token
check "종료코드 1" 1 "$rc"

echo ""
echo "통과 $pass / 실패 $fail"
[ "$fail" -eq 0 ]
