#!/usr/bin/env python3
"""Regenerate the Dex-only snapshot from fixed public Champions masterdata.

Run: python3 scripts/generators/generate_dex_game_learnsets.py
Optional offline verified inputs: --source-dir DIRECTORY containing the upstream
masterdata/personal.json, masterdata/waza_learn.json, masterdata/waza.json,
rom-txt/kor/wazaname.json, parse/personal_dump.txt hierarchy. No dynamic latest
or parser move-availability union.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]
SHA = 'c58cd0e1c932dc9c8e89ddc14451a0a15051cec8'
BASE = f'https://raw.githubusercontent.com/projectpokemon/champout/{SHA}/'
FILES = {
    'parse/personal_dump.txt': 'c49f0a343a3110021019c934a4aed2c097e82f52e407929451a4e2273fca538c',
    'masterdata/personal.json': 'c78b3fe3a00a44ff848add0f19a3883c136da8943c0f47d102112ca159098a02',
    'masterdata/waza_learn.json': '421110459f2f921a8e4d515f978d0aa1501d2bf48220a8945c1fdd057e16ddc8',
    'masterdata/waza.json': '60de666c5bfe80d2a8f72171d81594d3e039183b05b586c5062493ba6bef8ce6',
    'rom-txt/kor/wazaname.json': 'da573bc9c60df68770666de4e18ef2b1ad7790b08aafe4cd16a55c8a2bcbfeb7',
}

SOURCE_TYPES = ('normal', 'fighting', 'flying', 'poison', 'ground', 'rock',
                'bug', 'ghost', 'steel', 'fire', 'water', 'grass',
                'electric', 'psychic', 'ice', 'dragon', 'dark', 'fairy')
STATS = ('hp', 'atk', 'def', 'spatk', 'spdef', 'agi')
APP_STATS = ('hp', 'attack', 'defense', 'spAttack', 'spDefense', 'speed')


def primary_form_names(rows, dump):
    ordered = sorted(rows, key=lambda p: (int(p['no']), int(p['fo'])))
    names = re.findall(r'(?m)^(\d{4}) - ([^\n]+)$', dump)
    if len(names) != len(ordered) or any(int(no) != int(p['no']) for p, (no, _) in zip(ordered, names, strict=True)):
        raise ValueError('primary form names do not align with personal ids')
    return {p['id']: name for p, (_, name) in zip(ordered, names, strict=True)}


def extend_effective_roster(roster, source):
    for block in re.findall(r'\{ id: \d+, key: .*? \},', source):
        key_match = re.search(r"\bkey: '([^']+)'", block)
        key = key_match.group(1) if key_match else None
        if key in roster:
            raise ValueError(f'duplicate effective roster key: {key}')
        stats = {}
        for name in APP_STATS:
            found = re.search(r'\b' + name + r': (\d+)', block)
            stats[name] = int(found.group(1)) if found else None
        roster[key] = stats
    return roster


def validate_source_form(key, pid, personal, evidence, primary_name):
    source_stats = [int(personal[field]) for field in STATS]
    if source_stats != evidence['stats']:
        raise ValueError(f'{key}: source form stat mismatch')
    if int(pid[:4]) != int(personal['no']) or int(pid[4:]) != int(personal['fo']):
        raise ValueError(f'{key}: source form id mismatch')
    if primary_name != evidence['primaryName']:
        raise ValueError(f'{key}: source form name mismatch')
    return source_stats


def generate(source_dir=None):
    def load(path, digest):
        content = ((source_dir / path).read_bytes() if source_dir else urlopen(BASE + path, timeout=40).read())
        actual = hashlib.sha256(content).hexdigest()
        if actual != digest:
            raise ValueError(f'{path}: source SHA-256 mismatch {actual}')
        return (content.decode('utf-8-sig') if path.endswith('.txt') else json.loads(content))

    raw = {path: load(path, digest) for path, digest in FILES.items()}
    primary_names = primary_form_names(raw['masterdata/personal.json'], raw['parse/personal_dump.txt'])
    personal = {p['id']: p for p in raw['masterdata/personal.json']}
    learn = {p['id']: [int(mid) for mid in p['waza'].split(',') if mid] for p in raw['masterdata/waza_learn.json']}
    waza = {int(p['id']): p for p in raw['masterdata/waza.json']}
    labels = {row['LabelName']: row['OriginalText'] for row in raw['rom-txt/kor/wazaname.json']['mSDataSet']}
    available = {mid for mid, entry in waza.items() if entry['available'] == '1'}
    mapped = json.loads((ROOT / 'scripts/dex_game_primary_key_map.json').read_text())
    roster = {row['key']: row for row in json.loads((ROOT / 'src/canonical-data/champions/pokemon_champions_verified_data.json').read_text())['rows']}
    extras_source = (ROOT / 'src/domain/champions/effectiveRoster.ts').read_text()
    extend_effective_roster(roster, extras_source)
    if len(roster) != 373 or set(roster) != set(mapped) | {'mega-meowstic', 'tauros-paldean'}:
        raise ValueError('mapped and unresolved keys must exhaust the effective roster')


    meta = json.loads((ROOT / 'src/canonical-data/champions/championsLearnedMoveMeta.json').read_text())
    descriptions = json.loads((ROOT / 'src/canonical-data/dex/dexDescriptions.json').read_text())['moves']
    by_id = {}
    for name, row in descriptions.items():
        mid = row.get('moveId')
        if mid is not None:
            by_id.setdefault(mid, []).append(name)
    forms = {}
    move_ids = set()
    for key, evidence in sorted(mapped.items()):
        pid = evidence['primaryId']
        p = personal[pid]
        assert pid in learn, pid
        source_stats = validate_source_form(key, pid, p, evidence, primary_names[pid])
        if source_stats != [roster[key][f] for f in APP_STATS]:
            raise ValueError(f'{key}: app roster stat mismatch')


        ids = sorted(set(learn[pid]) & available)
        forms[key] = {'primaryId': pid, 'moves': ids}
        move_ids.update(ids)
    if len(forms) != 371 or len(move_ids) != 520:
        raise ValueError('unexpected roster / learned available move count')
    moves = {}
    for mid in sorted(move_ids):
        source_ko = labels[waza[mid]['ms_lbl']]
        aliases = by_id.get(mid, [])
        app_name = (source_ko if source_ko in meta else next((name for name in aliases if name in meta), source_ko))


        if app_name != source_ko and app_name not in aliases:
            raise ValueError(f'{mid}: unverified alias')
        try:
            type_id = int(waza[mid]['type'])
            if not 0 <= type_id < len(SOURCE_TYPES):
                raise ValueError('out of range')
            source_type = SOURCE_TYPES[type_id]
        except (TypeError, ValueError) as exc:
            raise ValueError(f'{mid}: unknown primary type {waza[mid]["type"]}') from exc
        moves[mid] = {'sourceKo': source_ko, 'appName': app_name, 'type': source_type}
    move_index = {}
    for mid, move in moves.items():
        name = move['appName']
        if name in move_index:
            raise ValueError(f'duplicate canonical move name {name}')
        move_index[name] = {'id': mid, 'sourceKo': move['sourceKo'], 'type': move['type']}
    unresolved = {
        'mega-meowstic': {'reason': 'ambiguous-form', 'candidates': ['0678002', '0678003']},
        'tauros-paldean': {'reason': 'ambiguous-form', 'candidates': ['0128001', '0128002', '0128003']},
    }
    result = {
        'source': {'repo': 'projectpokemon/champout', 'commit': SHA, 'date': '2026-12-03',
                   'algorithm': 'waza_learn[id].waza ∩ {waza[id].available == "1"}; exact species/form id',
                   'sha256': FILES},
        'moves': moves, 'forms': forms, 'unresolved': unresolved,
    }
    target = ROOT / 'src/canonical-data/champions/dexGameLearnsets.json'
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':'), sort_keys=True) + '\n')
    index_target = ROOT / 'src/canonical-data/champions/dexGameMoveIndex.json'
    index_target.write_text(json.dumps(move_index, ensure_ascii=False, separators=(',', ':'), sort_keys=True) + '\n')
    print(f'{target}: {len(forms)} mapped forms, {len(unresolved)} ambiguous, {len(moves)} available learned move IDs; {index_target}: {len(move_index)} identities')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-dir', type=Path, help='verified upstream file hierarchy (default: pinned GitHub)')
    args = parser.parse_args()
    generate(args.source_dir)
