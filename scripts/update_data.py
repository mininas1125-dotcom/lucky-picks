#!/usr/bin/env python3
"""Fetch the latest draws for every Lucky Picks game and write data/latest.json.

Runs in GitHub Actions on a schedule. Standard library only.
Each game has several sources; a draw is kept only if its numbers are valid,
and for one date the first source wins (UK Lotto keeps up to two rounds a night).
"""
import csv, io, json, re, sys, urllib.request, datetime, os

RAW = 'https://raw.githubusercontent.com/'
UA = {'User-Agent': 'lucky-picks-data/1.0', 'Accept': 'application/json, text/csv, */*'}
KEEP = 80  # draws kept per game in the feed

# pick, max, bonus count, bonus min, bonus max (None = same pool as mains), rounds per night
GAMES = {
    'marksix':      (6, 49, 1, 1, None, 1),
    'twlotto':      (6, 49, 1, 1, None, 1),
    'twsuper':      (6, 38, 1, 1, 8, 1),
    'toto':         (6, 49, 1, 1, None, 1),
    'powerball':    (5, 69, 1, 1, 26, 1),
    'megamillions': (5, 70, 1, 1, 24, 1),
    'uklotto':      (6, 59, 1, 1, None, 2),
    'euromillions': (5, 50, 2, 1, 12, 1),
    'de6aus49':     (6, 49, 1, 0, 9, 1),
    'eurojackpot':  (5, 50, 2, 1, 12, 1),
    'lotto649':     (6, 49, 1, 1, None, 1),
    'lottomax':     (7, 52, 1, 1, None, 1),
    'ozlotto':      (7, 47, 3, 1, None, 1),
    'aupowerball':  (7, 35, 1, 1, 20, 1),
}
SINCE = {'powerball': '2015-10-07', 'megamillions': '2025-04-08', 'euromillions': '2016-09-27',
         'eurojackpot': '2022-03-25', 'lottomax': '2026-04-14', 'ozlotto': '2022-05-17',
         'aupowerball': '2018-04-19', 'uklotto': '2015-10-10'}


def get(url, timeout=60):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def csv_rows(url):
    text = get(url).decode('utf-8-sig')
    return list(csv.DictReader(io.StringIO(text)))


def norm_date(s):
    s = (s or '').strip()
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})', s)
    if m:
        return m.group(0)
    m = re.match(r'^(\d{1,2})/(\d{1,2})/(\d{4})$', s)
    if m:
        return f'{m.group(3)}-{int(m.group(1)):02d}-{int(m.group(2)):02d}'
    m = re.match(r'^(\d{4})/(\d{1,2})/(\d{1,2})$', s)
    if m:
        return f'{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}'
    return ''


def ints(vals):
    out = []
    for v in vals:
        v = str(v).strip()
        if v == '':
            continue
        out.append(int(float(v)))
    return out


def csv_source(url, d, m, x, ident=None, m2=None, x2=None):
    def run():
        rows = []
        for r in csv_rows(url):
            date = norm_date(r.get(d, ''))
            try:
                rows.append({'d': date, 'm': ints(r[k] for k in m), 'x': ints(r[k] for k in x), 'id': str(r.get(ident, '') or '') if ident else ''})
                if m2 and r.get(m2[0]):
                    rows.append({'d': date, 'm': ints(r[k] for k in m2), 'x': ints(r[k] for k in x2), 'id': ''})
            except (KeyError, ValueError):
                continue
        return rows
    return run


def jm_source(game_id):
    def run():
        j = json.loads(get(f'{RAW}jungmonster/lotto-data-crawler/main/data/{game_id}/draws.json'))
        rows = []
        for r in j.get('draws', [])[-200:]:
            b = r.get('bonus')
            if b is None and (r.get('extra') or {}).get('superNumber') is not None:
                b = r['extra']['superNumber']
            bonus = b if isinstance(b, list) else ([] if b is None else [b])
            rows.append({'d': r['date'], 'm': list(r['numbers']), 'x': list(bonus), 'id': str((r.get('extra') or {}).get('period', '') or '')})
        return rows
    return run


def taiwan_official(api, key):
    """Monthly results from Taiwan Lottery's own API (current and previous month)."""
    def run():
        today = datetime.date.today()
        prev = (today.replace(day=1) - datetime.timedelta(days=1))
        rows = []
        for ym in (prev.strftime('%Y-%m'), today.strftime('%Y-%m')):
            url = f'https://api.taiwanlottery.com/TLCAPIWeB/Lottery/{api}?period&month={ym}&pageNum=1&pageSize=50'
            j = json.loads(get(url))
            for x in (j.get('content') or {}).get(key) or []:
                n = [int(v) for v in x['drawNumberSize']]
                if len(n) == 7:
                    rows.append({'d': str(x['lotteryDate'])[:10], 'm': n[:6], 'x': [n[6]], 'id': str(x['period'])})
        return rows
    return run


def nilson(file, mk, xk):
    """Taiwan draws synced daily from Taiwan Lottery by nilson1051-alt/lottery-data-auto."""
    def run():
        j = json.loads(get(f'{RAW}nilson1051-alt/lottery-data-auto/main/data/{file}.json'))
        return [{'d': r['date'], 'm': list(r[mk]), 'x': [r[xk]], 'id': str(r.get('period', ''))} for r in j[-200:]]
    return run


def hk_source():
    j = json.loads(get(f'{RAW}hklamsir/marksix/main/data/draw_results_verified.json'))
    return [{'d': d['date'], 'm': d['main_numbers'], 'x': [d['special_number']], 'id': str(d['draw_no'])} for d in j.get('draws', [])]


def hk_schedule():
    """Official upcoming Mark Six draw dates (HKJC fixtures, mirrored by hklamsir/marksix)."""
    j = json.loads(get(f'{RAW}hklamsir/marksix/main/data/next_draw.json'))
    today = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=8)).date().isoformat()
    sched = sorted({s['date']: bool(s.get('snowball')) for s in j.get('schedule', []) if s.get('date', '') >= today}.items())
    nd = j.get('next_draw') or {}
    names = {}
    if nd.get('draw_date') and nd.get('is_snowball') and nd.get('snowball_name'):
        names[nd['draw_date']] = nd['snowball_name']
    return [dict(d=d, snow=s, **({'name': names[d]} if d in names else {})) for d, s in sched[:12]]


def toto_sg():
    j = json.loads(get(f'{RAW}4rankng/toto.sg/main/public/data/draws.json'))
    return [{'d': d['date'], 'm': d['numbers'], 'x': [d['additional']], 'id': str(d.get('draw', ''))} for d in j[-200:]]


def toto_hobeh():
    j = json.loads(get(f'{RAW}darrentan90/hobeh-draws/main/latest.json'))
    return [{'d': d['draw_date'], 'm': d['numbers'], 'x': [d['additional']], 'id': str(d.get('draw_no', ''))} for d in j.get('toto', [])]


LP = RAW + 'lottopredictions/lottery-results/main/data/'
LR = RAW + 'tonybjzhao/lottrun_flutter/main/docs/'
M5 = ['main_1', 'main_2', 'main_3', 'main_4', 'main_5']
M6 = M5 + ['main_6']
M7 = M6 + ['main_7']
SOURCES = {
    'marksix': [hk_source],
    'twlotto': [taiwan_official('Lotto649Result', 'lotto649Res'), nilson('lotto649', 'numbers', 'special'), jm_source('tw-lotto649'),
                csv_source(RAW + 'e14936194-creator/taiwan-lottery-auto-sync-and-weekly-picks/main/data/lotto649.csv', 'lottery_date', ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'], ['special'], 'period')],
    'twsuper': [taiwan_official('SuperLotto638Result', 'superLotto638Res'), nilson('superlotto638', 'first_zone', 'second_zone'), jm_source('tw-superlotto638'),
                csv_source(RAW + 'e14936194-creator/taiwan-lottery-auto-sync-and-weekly-picks/main/data/super638.csv', 'lottery_date', ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'], ['special'], 'period')],
    'toto': [toto_sg, toto_hobeh],
    'powerball': [csv_source(LP + 'powerball-results.csv', 'draw_date', ['white1', 'white2', 'white3', 'white4', 'white5'], ['powerball'], 'draw_number'),
                  csv_source(LR + 'us_powerball.csv', 'draw_date', M5, ['supp_1'])],
    'megamillions': [csv_source(LP + 'mega-millions-results.csv', 'draw_date', ['white1', 'white2', 'white3', 'white4', 'white5'], ['mega_ball'], 'draw_number'),
                     csv_source(LR + 'us_megamillions.csv', 'draw_date', M5, ['supp_1'])],
    'uklotto': [csv_source(RAW + 'chriscook40-crypto/lotto-results/main/data/lotto.csv', 'DrawDate', [f'Ball {i}' for i in range(1, 7)], ['Bonus Ball'], 'DrawNumber',
                           [f'Set 2 Ball {i}' for i in range(1, 7)], ['Set 2 Bonus']),
                csv_source(LR + 'uk_lotto.csv', 'draw_date', M6, ['bonus_1'])],
    'euromillions': [csv_source(LP + 'euromillions-results.csv', 'draw_date', ['n1', 'n2', 'n3', 'n4', 'n5'], ['star1', 'star2'], 'draw_number'),
                     csv_source(RAW + 'Mike2mfr/euromillions-picker/main/draws.csv', 'date', ['n1', 'n2', 'n3', 'n4', 'n5'], ['s1', 's2'])],
    'de6aus49': [csv_source(RAW + 'daowa89/lottery-archive/main/de/lotto_6aus49/results.csv', 'date', ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'], ['superzahl']),
                 csv_source(LR + 'de_lotto_6aus49.csv', 'draw_date', M6, ['supp_1'])],
    'eurojackpot': [csv_source(LP + 'eurojackpot-results.csv', 'draw_date', ['n1', 'n2', 'n3', 'n4', 'n5'], ['euro1', 'euro2'], 'draw_number'),
                    jm_source('de-eurojackpot')],
    'lotto649': [csv_source(RAW + 'MarkKruger12/lotto-649-historical-dataset/main/lotto_649_complete.csv', 'Date', ['Num1', 'Num2', 'Num3', 'Num4', 'Num5', 'Num6'], ['Bonus']),
                 csv_source(LR + 'ca_lotto_649.csv', 'draw_date', M6, ['bonus_1'])],
    'lottomax': [csv_source(LR + 'ca_lotto_max.csv', 'draw_date', M7, ['bonus_1'])],
    'ozlotto': [csv_source(LR + 'oz_lotto.csv', 'draw_date', M7, ['supp_1', 'supp_2', 'supp_3'])],
    'aupowerball': [csv_source(LR + 'powerball.csv', 'draw_date', M7, ['supp_1'])],
}


def valid(g, r):
    k, mx, nb, bmin, bmax, _ = GAMES[g]
    m, x = r['m'], r['x'][:nb]
    if not re.match(r'^\d{4}-\d{2}-\d{2}$', r['d']) or r['d'] < SINCE.get(g, '1900-01-01'):
        return False
    if len(m) != k or len(set(m)) != k or min(m) < 1 or max(m) > mx:
        return False
    if len(x) != nb or any(v < bmin or v > (bmax or mx) for v in x):
        return False
    return True


def main():
    out = {'updated': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).strftime('%Y-%m-%dT%H:%M:%SZ'), 'games': {}, 'sources': {}}
    try:
        old = json.load(open('data/latest.json'))
    except Exception:
        old = {'games': {}}
    for g, srcs in SOURCES.items():
        k, mx, nb, bmin, bmax, rounds = GAMES[g]
        by_date = {}
        status = []
        for i, src in enumerate(srcs):
            try:
                rows = src()
                status.append(f'ok:{len(rows)}')
            except Exception as e:  # keep going with the other sources
                status.append(f'fail:{type(e).__name__}')
                continue
            for r in rows:
                r = {'d': r['d'], 'm': sorted(r['m']), 'x': sorted(r['x'][:nb]) if nb > 1 else r['x'][:nb], 'id': r.get('id', '')}
                if not valid(g, r):
                    continue
                day = by_date.setdefault(r['d'], [])
                if any(e['m'] == r['m'] for e in day):
                    if r['id'] and not next(e for e in day if e['m'] == r['m'])['id']:
                        next(e for e in day if e['m'] == r['m'])['id'] = r['id']
                    continue
                if len(day) < rounds and (rounds > 1 or i == 0 or not day):
                    day.append(r)
        # keep previously published draws a source may have dropped
        for r in old.get('games', {}).get(g, []):
            day = by_date.setdefault(r['d'], [])
            if len(day) < rounds and not any(e['m'] == r['m'] for e in day) and valid(g, r):
                day.append(r)
        draws = [r for d in sorted(by_date, reverse=True) for r in by_date[d]]
        out['games'][g] = draws[:KEEP]
        out['sources'][g] = status
        print(f'{g:13} {len(draws):5} draws, latest {draws[0]["d"] if draws else "-"}  sources {status}')
    os.makedirs('data', exist_ok=True)
    try:
        out['schedules'] = {'marksix': hk_schedule()}
        print('marksix schedule:', [s['d'] for s in out['schedules']['marksix'][:4]])
    except Exception as e:  # keep the previous schedule if the source is unavailable
        print('marksix schedule unavailable:', e)
        if old.get('schedules'):
            out['schedules'] = old['schedules']
    new = json.dumps(out, ensure_ascii=False, separators=(',', ':'))
    oldg = json.dumps(old.get('games'), separators=(',', ':'))
    if json.dumps(out['games'], separators=(',', ':')) == oldg and out.get('schedules') == old.get('schedules'):
        print('No new draws.')
        return
    open('data/latest.json', 'w').write(new)
    print('data/latest.json updated.')


if __name__ == '__main__':
    sys.exit(main())
