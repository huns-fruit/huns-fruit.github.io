# 훈이네과일야채 단구점 소매몰

- 손님 화면: https://wonjuhunine.com/ · 사장님 화면: https://wonjuhunine.com/admin
- 원본: 이 저장소의 **`cloudflare-retail-ready`** 브랜치 (2026-12-13 운영과 똑같이 맞춤, 71개 파일 일치 확인)
- 호스팅: Cloudflare Pages `wonjuhunine-maintenance` (직접 업로드)

## 고치고 올리는 법 (요약)

```
git pull
node tools/check-production.mjs   # ✅ 확인 (운영 = 저장소)
# 고치기 → 커밋 → cloudflare-retail-ready 에 푸시
node tools/build-deploy.mjs       # 푸시된 커밋으로 dist/ 만들기
# 사장님 승인 후 Cloudflare 대시보드에 dist 폴더 업로드
node tools/check-production.mjs   # 다시 ✅ 확인
```

운영 사이트에서 파일을 내려받아 고쳐 올리지 마세요. 자세한 규칙은 `CLAUDE.md`(=`AGENTS.md`).
