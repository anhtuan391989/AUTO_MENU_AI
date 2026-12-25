@echo off
cd /d "G:\AUTO_MENU_AI" || goto loi

echo [1/4] Kiem tra GitHub...
git fetch origin main || goto loi
git checkout main || goto loi
git merge-base --is-ancestor origin/main HEAD || goto loi

echo [2/4] Sao luu, roi go cac lan commit chua day duoc (file tren may GIU NGUYEN)...
git branch -f sao-luu-truoc-khi-sua HEAD || goto loi
git reset --mixed origin/main || goto loi

echo [3/4] Loai thu muc AI va logs khoi GitHub...
echo.>>.gitignore
echo AI/>>.gitignore
echo logs/>>.gitignore

echo [4/4] Day lai len GitHub...
git add . || goto loi
git commit -m "Bo thu muc AI va logs khoi Git" || goto loi
git push origin main || goto loi

echo.
echo === THANH CONG ===
pause
exit /b 0

:loi
echo.
echo === LOI - chup man hinh nay gui cho Claude ===
pause
exit /b 1
