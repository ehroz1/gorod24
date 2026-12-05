#!/usr/bin/env python3
"""Официальные курсы нацбанков → rates/<банк>.json (для сторис «Погода»).

Сайты НБКР (Кыргызстан), НБТ (Таджикистан), НБК (Казахстан) и ЦБ
Азербайджана не отдают
данные браузеру (нет CORS), поэтому GitHub Actions (tools/rates-job.sh)
несколько раз в день скачивает курсы и дописывает их в файлы, которые
GitHub Pages раздаёт рядом с приложением. ЦБ Узбекистана и НБГ (Грузия)
браузер читает сам — их здесь нет.

Формат: {"rates": {"2026-12-05": {"USD": 87.45, "EUR": 94.4679, ...}}} —
местной валюты за 1 единицу (номинал учтён), даты по порядку. Файл
переписывается, только если пришло что-то новое.

    python3 tools/rates.py                      # последние дни и завтра
    python3 tools/rates.py --since 2026-09-01   # заполнить архив (НБТ, НБК, ЦБА)
"""
import datetime as dt
import json
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'rates'
UA = {'User-Agent': 'gorod24-rates'}


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def num(text):
    return float(str(text).strip().replace(',', '.'))


def nbkr(day):
    """НБКР: только курсы на текущую дату (daily.xml), архива по дате нет."""
    root = ET.fromstring(get('https://www.nbkr.kg/XML/daily.xml'))
    d, m, y = root.attrib['Date'].split('.')
    rates = {c.attrib['ISOCode'].upper(): num(c.findtext('Value')) / num(c.findtext('Nominal'))
             for c in root.iter('Currency')}
    return f'{y}-{m}-{d}', rates


def nbt(day):
    """Нацбанк Таджикистана: курсы на любую дату."""
    root = ET.fromstring(get(f'https://nbt.tj/ru/kurs/export_xml.php?date={day}&export=xmlout'))
    rates = {v.findtext('CharCode').strip().upper(): num(v.findtext('Value')) / num(v.findtext('Nominal'))
             for v in root.iter('Valute')}
    return root.attrib.get('Date', day), rates


def nbk(day):
    """Нацбанк Казахстана: курсы на любую дату."""
    y, m, d = day.split('-')
    root = ET.fromstring(get(f'https://nationalbank.kz/rss/get_rates.cfm?fdate={d}.{m}.{y}'))
    rd = root.findtext('date')
    if rd:
        d, m, y = rd.strip().split('.')
    rates = {i.findtext('title').strip().upper(): num(i.findtext('description')) / num(i.findtext('quant'))
             for i in root.iter('item')}
    return f'{y}-{m}-{d}', rates


def cbar(day):
    """ЦБ Азербайджана: курсы на любую дату (в выходные — последний)."""
    y, m, d = day.split('-')
    root = ET.fromstring(get(f'https://www.cbar.az/currencies/{d}.{m}.{y}.xml'))
    d, m, y = root.attrib['Date'].split('.')
    rates = {}
    for v in root.iter('Valute'):
        try:   # у металлов номинал «1 t.u.» — пропускаем
            rates[v.attrib['Code'].upper()] = num(v.findtext('Value')) / num(v.findtext('Nominal'))
        except ValueError:
            pass
    return f'{y}-{m}-{d}', rates


BANKS = {'nbkr': nbkr, 'nbt': nbt, 'nbk': nbk, 'cbar': cbar}
DATED = {'nbt', 'nbk', 'cbar'}   # у этих есть архив по дате


def update(bank, days):
    path = OUT / f'{bank}.json'
    data = json.loads(path.read_text()) if path.exists() else {'rates': {}}
    changed = False
    for day in days:
        try:
            got, rates = BANKS[bank](day)
        except Exception as e:   # один сбой не должен ронять остальные банки
            print(f'{bank} {day}: ошибка {e}', file=sys.stderr)
            continue
        rates = {k: round(v, 6) for k, v in rates.items() if v > 0}
        if 'USD' not in rates:
            print(f'{bank} {day}: нет USD — формат изменился?', file=sys.stderr)
            continue
        if data['rates'].get(got) != rates:
            data['rates'][got] = rates
            changed = True
            print(bank, got, 'USD', rates['USD'])
        time.sleep(0.3)
    if changed:
        data['rates'] = dict(sorted(data['rates'].items()))
        OUT.mkdir(exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')


def main():
    today = dt.date.today()
    if '--since' in sys.argv:
        start = dt.date.fromisoformat(sys.argv[sys.argv.index('--since') + 1])
    else:
        start = today - dt.timedelta(days=2)
    days = []
    d = start
    while d <= today + dt.timedelta(days=1):   # курс на завтра часто публикуют заранее
        days.append(d.isoformat())
        d += dt.timedelta(days=1)
    for bank in BANKS:
        update(bank, days if bank in DATED else [today.isoformat()])


if __name__ == '__main__':
    main()
