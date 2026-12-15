"""离线验证资源读取、网关注入和可选模板索引。--mutate 仅用于验证守卫会报错。"""
import json
import sys
import audit


def checks(report):
    """每个实际断言对应一项，未知和外部阻塞不计入通过数。"""
    prompts = report['R01']
    scenarios = prompts['scenarios']
    yield 'prompt inventory', bool(prompts['files']) and set(prompts['files']) == {
        path.stem for path in audit.PROMPTS.glob('*.txt')}
    yield 'catalog omitted', scenarios['minimal']['build_app_entries'] == 0
    yield 'catalog enabled', scenarios['with_catalog']['build_app_entries'] == 1
    # 仅检查技能会让工具目录一直停在待测，连显式空工具头被回填也会漏报。
    tools = report['R03']
    yield 'default tool catalog', tools['omitted'] == tools['active'] > 0
    yield 'explicit empty tools', tools['empty_header'] == 0
    yield 'plan drops client write', tools['plan_retains_client_write_schema'] is False
    yield 'requested tool survives budget', tools['required_survives_full_budget'] is True
    skills = report['R02']
    yield 'skill set', len(skills['rows']) == 23 and set(skills['rows']) == set(audit.ADDITIONS)
    for name in audit.ADDITIONS:
        row = skills['rows'].get(name, {})
        yield name, row.get('chars', 0) > 0 and all(
            row.get(k) is True for k in ('bundled', 'in_build', 'read', 'visible_once'))
    yield 'missing skill', skills['not_found'] == 404
    phases = skills['precedence']
    yield 'user override and withdrawal', [p['sources'] for p in phases] == [['bundled'], ['user'], ['bundled']]
    yield 'source body selection', all(p['read_expected'] for p in phases)
    yield 'original unchanged', len({p['original'] for p in phases}) == 1
    knowledge = report['R05']
    yield 'manifest coverage', knowledge['paths_matched'] == knowledge['snapshot_paths'] > 0
    yield 'indexed build inputs', knowledge['local'] == knowledge['in_build'] > 0 and not knowledge['unindexed']
    yield 'index chunk totals', sum(row['chunks'] for row in knowledge['domains'].values()) == knowledge['chunks'] > 0
    for name, row in knowledge['domains'].items():
        yield 'retrieval ' + name, row['positive'] and row['negative_empty'] and row['tail_once']
        if row['excluded_from_general']:
            yield 'specialized ' + name, not row['in_general']
    office = report['R06']
    empty = audit.office_stats({}, audit.FIX / 'empty')
    yield 'index without cache', (empty['index_valid'] and empty['cache_missing'] == empty['catalog_entries'] > 0
                                  and empty['prefix_size_name_matches'] == 0)
    index = audit.load(audit.OFFICE / 'index.json')
    for key, wrong in [('sha256', 'abcdef'), ('bytes', 0), ('mb', -1)]:
        changed = {**index['templates'][0], key: wrong}
        yield 'reject invalid ' + key, not audit.office_index_valid({**index, 'templates': [changed, *index['templates'][1:]]})
    yield 'optional files agree with index', (office['cache_mismatches'] == 0 and
        office['prefix_size_name_matches'] + office['cache_missing'] == office['catalog_entries'])
    yield 'container structure', office['pptx_containers'] == office['local']['.pptx']
    text = json.dumps(report)
    yield 'no source content', not any(key in text for key in ('/Users/', 'https://', 'SKILL_DIR=',
                                         '"description":', '"body":', '"content":', '"text":', '"prompt":'))


EVIDENCE = audit.PRODUCT.parent / 'design/status/evidence/agent_resources_20261213.json'


def run():
    """默认只读验证，不改写 Git 跟踪证据；传 --write-evidence（或设 OPENLUMIND_WRITE_EVIDENCE=1）才写回。"""
    args = sys.argv[1:]
    mutate = args == ['--mutate']
    write_evidence = args == ['--write-evidence'] or (
        args == [] and sys.modules['os'].environ.get('OPENLUMIND_WRITE_EVIDENCE') == '1'
    )
    if args not in ([], ['--mutate'], ['--write-evidence']):
        print('FAIL unsupported arguments')
        print('0/1 passed')
        return 1
    try:
        report = audit.collect(tools=True)
        if mutate:
            report['R06']['cache_mismatches'] += 1
            report['R03'].update(omitted=0, empty_header=1, plan_retains_client_write_schema=True,
                                 required_survives_full_budget=False)
            failed = {label for label, ok in checks(report) if not ok}
            caught = failed == {'optional files agree with index', 'default tool catalog',
                                'explicit empty tools', 'plan drops client write', 'requested tool survives budget'}
            print('mutation caught' if caught else 'FAIL mutation not caught')
            print('1/1 passed' if caught else '0/1 passed')
            return 0 if caught else 1
        results = list(checks(report))
        failures = [label for label, ok in results if not ok]
        for label in failures:
            print('FAIL', label)
        passed = len(results) - len(failures)
        if write_evidence:
            payload = {'schema': 1, 'observed_at': '2026-12-13', 'mode': 'offline',
                       'checks': {'passed': passed, 'total': len(results), 'failures': failures},
                       'R01': report['R01'], 'R02': {k: v for k, v in report['R02'].items() if k != 'rows'},
                       'R03': {k: v for k, v in report['R03'].items() if k != 'rows'}, 'R04': report['R04'],
                       'R05': {'snapshot_paths': report['R05']['snapshot_paths'], 'paths_matched': report['R05']['paths_matched'],
                               'local': report['R05']['local'], 'in_build': report['R05']['in_build'],
                               'chunks': report['R05']['chunks'], 'unindexed': report['R05']['unindexed'],
                               'duplicates': report['R05']['duplicates'],
                               'domains': {k: {x: v for x, v in row.items() if x != 'query'}
                                          for k, row in report['R05']['domains'].items()}},
                       'R06': report['R06'], 'R07': report['R07'], 'R08': report['R08'],
                       'external_conditions': {'R04': 'owner-provided isolated MCP configuration required',
                                               'R06': 'template rights/version manifest required for full-library claim',
                                               'R08': 'account owner must handle credential disposition'}}
            EVIDENCE.parent.mkdir(parents=True, exist_ok=True)
            EVIDENCE.write_text(json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=2) + '\n', encoding='utf-8')
        print(f'{passed}/{len(results)} passed')
        return int(bool(failures) or not results)
    except Exception as exc:
        print('FAIL resource audit', type(exc).__name__)
        print('0/1 passed')
        return 1


if __name__ == '__main__':
    sys.exit(run())
