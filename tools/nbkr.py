#!/usr/bin/env python3
"""Переходник: копия задачи в ветке по умолчанию (claude/happy-wozniak-rtf1xj)
вызывает этот файл. Он делает всё, что tools/rates-job.sh: курсы всех
нацбанков + коммит в gh-pages; следующий шаг той копии видит, что
коммитить нечего, и выходит."""
import pathlib
import subprocess
import sys

sys.exit(subprocess.call(['bash', str(pathlib.Path(__file__).with_name('rates-job.sh'))]))
