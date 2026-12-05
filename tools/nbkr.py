#!/usr/bin/env python3
"""Курсы НБКР → rates/nbkr.json (для сторис «Погода»).

Сайт Нацбанка не отдаёт данные браузеру (нет CORS), поэтому GitHub Actions
(.github/workflows/nbkr.yml) несколько раз в день скачивает daily.xml и
дописывает курсы в файл, который GitHub Pages раздаёт рядом с приложением.
Формат: {"rates": {"2026-12-05": {"USD": 87.45, "EUR": 94.4679, ...}}} —
сомов за 1 единицу валюты (номинал учтён), даты по порядку. Файл
меняется, только если пришло что-то новое.
"""
import json
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

URL = 'https://www.nbkr.kg/XML/daily.xml'
OUT = Path(__file__).resolve().parent.parent / 'rates' / 'nbkr.json'


def fetch():
    req = urllib.request.Request(URL, headers={'User-Agent': 'gorod24-rates'})
    with urllib.request.urlopen(req, timeout=60) as r:
        root = ET.fromstring(r.read())
    d, m, y = root.attrib['Date'].split('.')
    rates = {}
    for c in root.iter('Currency'):
        nominal = float(c.findtext('Nominal').replace(',', '.'))
        value = float(c.findtext('Value').replace(',', '.'))
        rates[c.attrib['ISOCode'].upper()] = round(value / nominal, 6)
    if 'USD' not in rates:
        raise SystemExit('в daily.xml нет USD — формат изменился?')
    return f'{y}-{m}-{d}', rates


def main():
    day, rates = fetch()
    data = json.loads(OUT.read_text()) if OUT.exists() else {'rates': {}}
    if data['rates'].get(day) == rates:
        print('без изменений', day)
        return
    data['rates'][day] = rates
    data['rates'] = dict(sorted(data['rates'].items()))
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    print('записано', day, rates)


if __name__ == '__main__':
    sys.exit(main())
