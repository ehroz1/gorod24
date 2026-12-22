#!/usr/bin/env bash
# Задача GitHub Actions «Курсы нацбанков»: обновить rates/*.json и, если
# что-то изменилось, закоммитить в gh-pages. Файл задачи в ветке по
# умолчанию только вызывает этот скрипт — всё остальное меняется здесь.
set -euo pipefail
python3 tools/rates.py
git add rates
if git diff --cached --quiet; then echo 'без изменений'; exit 0; fi
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git commit -q -m "Курсы нацбанков: $(date -u +%Y-%m-%d)"
for i in 1 2 3; do
  git pull --rebase -q origin gh-pages && git push -q origin HEAD:gh-pages && exit 0
  sleep 5
done
exit 1
