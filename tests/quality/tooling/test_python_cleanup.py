import ast
import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]


def load_source(path, name):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f'cannot load {path}')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def chromium_selector():
    path = ROOT / 'scripts/quality/checks/check-ui-consistency-harness.py'
    tree = ast.parse(path.read_text())
    selected = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'find_chromium')
    module = ast.Module(body=[selected], type_ignores=[])
    scope = {'os': os, 'shutil': shutil, 'Path': Path}
    exec(compile(ast.fix_missing_locations(module), str(path), 'exec'), scope)
    return scope['find_chromium']


class GeneratorParserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.generator = load_source('scripts/generators/generate_dex_game_learnsets.py', 'learnsets_parser')

    def test_names_align_multiple_forms_and_preserve_id_mapping(self):
        rows = [{'id': '0001001', 'no': 1, 'fo': 1}, {'id': '0001000', 'no': 1, 'fo': 0}]
        self.assertEqual(self.generator.primary_form_names(rows, '0001 - First\n0001 - Second\n'),
                         {'0001000': 'First', '0001001': 'Second'})

    def test_names_reject_length_mismatch(self):
        with self.assertRaisesRegex(ValueError, 'do not align'):
            self.generator.primary_form_names([{'id': '0001000', 'no': 1, 'fo': 0}], '')

    def test_names_reject_id_mismatch(self):
        with self.assertRaisesRegex(ValueError, 'do not align'):
            self.generator.primary_form_names([{'id': '0001000', 'no': 1, 'fo': 0}], '0002 - Wrong\n')

    def test_multiple_blocks_keep_distinct_stats_and_missing_as_none(self):
        source = "{ id: 1, key: 'alpha', hp: 1, attack: 2, }, { id: 2, key: 'beta', hp: 3, },"
        roster = self.generator.extend_effective_roster({}, source)
        self.assertEqual(roster['alpha']['hp'], 1)
        self.assertEqual(roster['beta']['hp'], 3)
        self.assertIsNone(roster['beta']['attack'])

    def test_duplicate_key_rejected(self):
        with self.assertRaisesRegex(ValueError, 'duplicate effective roster key'):
            self.generator.extend_effective_roster({'alpha': {}}, "{ id: 1, key: 'alpha', hp: 1, },")

    def test_source_stats_form_id_and_name_mismatch_rejected(self):
        personal = {'no': '1', 'fo': '0', **{field: '10' for field in self.generator.STATS}}
        evidence = {'stats': [10] * 6, 'primaryName': 'First'}
        self.assertEqual(self.generator.validate_source_form('alpha', '0001000', personal, evidence, 'First'), [10] * 6)
        for changed_personal, changed_evidence, changed_name, message in (
            ({**personal, 'hp': '11'}, evidence, 'First', 'stat mismatch'),
            ({**personal, 'fo': '1'}, evidence, 'First', 'id mismatch'),
            (personal, evidence, 'Wrong', 'name mismatch'),
        ):
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                self.generator.validate_source_form('alpha', '0001000', changed_personal, changed_evidence, changed_name)


class ChromiumSelectorTests(unittest.TestCase):
    def test_env_precedes_commands_and_none_candidates(self):
        selector = chromium_selector()
        with patch.dict(os.environ, {'CHROME_BIN': '/bin/true'}), patch.object(shutil, 'which', return_value=None):
            self.assertEqual(selector(), '/bin/true')

    def test_nonexistent_and_nonexecutable_rejected(self):
        selector = chromium_selector()
        with tempfile.TemporaryDirectory() as directory:
            binary = Path(directory) / 'browser'
            binary.write_text('not executable')
            with patch.dict(os.environ, {'CHROME_BIN': str(binary)}), patch.object(shutil, 'which', return_value=None):
                with self.assertRaisesRegex(SystemExit, 'CHROME_BIN'):
                    selector()

    def test_invalid_env_falls_back_to_executable_command(self):
        selector = chromium_selector()
        with patch.dict(os.environ, {'CHROME_BIN': '/this/path/does/not/exist'}), patch.object(shutil, 'which', side_effect=lambda name: '/bin/true' if name == 'chromium' else None):
            self.assertEqual(selector(), '/bin/true')


class BrowserBoundaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.browser = load_source('tests/shellDexHistory.browser.py', 'shell_dex_history')

    def test_missing_or_invalid_bindings_fail_before_navigation(self):
        calls = []
        def navigation(url):
            calls.append(url)
        for bindings in ((navigation, None, lambda code: {}, lambda method, **kwargs: {}),
                         (navigation, lambda: None, 'invalid', lambda method, **kwargs: {})):
            with self.assertRaisesRegex(TypeError, 'browser helper'):
                self.browser.run_browser(*bindings)
            self.assertEqual(calls, [])

    def test_invalid_dom_payload_rejected(self):
        with patch.object(self.browser.time, 'sleep'):
            with self.assertRaisesRegex(TypeError, 'browser DOM'):
                self.browser.run_browser(lambda url: None, lambda: None, lambda code: None,
                                         lambda method, **kwargs: {})

    def test_standalone_invocation_fails_clearly(self):
        result = subprocess.run([sys.executable, '-B', str(ROOT / 'tests/shellDexHistory.browser.py')],
                                capture_output=True, text=True, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('browser_exec', result.stderr)


if __name__ == '__main__':
    unittest.main()
