"""Run the shipped sidecar compiler against the Rust sprite_sheet_export receipt."""
import json
import os
import re
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_ipc_command_parity as parity


class SpriteSheetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = parity.patch_machine_probe.find_main_bundle(parity.DIST)
        src = path.read_text(encoding='utf-8')
        table, _, _, offset = parity.patch_machine_probe._decode_string_table(src)
        cls.compiler = src[src.index('function cUt('):src.index('function lUt(')]
        cls.compiler = re.sub(r'_0x1dfee6\((0x[0-9a-f]+)\)',
                              lambda m: json.dumps(table[int(m[1], 16) - offset]), cls.compiler)
        cls.compiler = cls.compiler.replace('const _0x1dfee6=_0x19bce0;', '')

    @staticmethod
    def _minimal_export_receipt():
        """A compact literal of the Rust command's successful receipt, not a reimplementation."""
        frames = []
        for row, name in ((0, 'walk'), (1, 'hit')):
            for col in range(2):
                frames.append({
                    'key': f'{name}_{col}', 'x': col * 64, 'y': row * 80,
                    'w': 64, 'h': 80,
                })
        return {
            'atlas_width': 128, 'atlas_height': 160, 'frame_width': 64,
            'frame_height': 80, 'cols': 2, 'rows': 2, 'anchor': 'center',
            'frames': frames,
            'animations': [
                {'name': 'walk', 'row': 0, 'frames': 2, 'start_frame': 0, 'end_frame': 1},
                {'name': 'hit', 'row': 1, 'frames': 2, 'start_frame': 2, 'end_frame': 3},
            ],
        }

    def _compile(self, receipt):
        runner = self.compiler + '''
const plan = {destRel:'hero.png',animations:[{name:'walk',fps:12,loop:true},{name:'hit',fps:9,loop:false}]};
const sheet = JSON.parse(require('fs').readFileSync(0,'utf8'));
console.log(JSON.stringify(cUt(sheet, plan, {hasGodot:true}).files));
'''
        data = subprocess.check_output(
            ['node', '-e', runner], input=json.dumps(receipt), text=True,
        )
        return json.loads(data)

    def test_export(self):
        directory = os.environ.get('OL_SPRITE_FIXTURE_DIR')
        root = Path(directory) if directory else None
        receipt = (
            json.loads((root / 'receipt.json').read_text(encoding='utf-8'))
            if root else self._minimal_export_receipt()
        )
        files = self._compile(receipt)
        self.assertEqual(set(files), {'hero.atlas.json', 'hero_frames.tres'})
        atlas = json.loads(files['hero.atlas.json'])
        self.assertEqual(atlas['frames']['hit_1']['frame'], dict(x=64,y=80,w=64,h=80))
        self.assertEqual(atlas['meta']['animations']['walk']['repeat'], -1)
        self.assertEqual(atlas['meta']['animations']['hit']['repeat'], 0)
        self.assertIn('"speed": 9.0', files['hero_frames.tres'])
        self.assertIn('res://hero.png', files['hero_frames.tres'])
        if root:
            for name, text in files.items():
                with (root / name).open('x', encoding='utf-8') as out:
                    out.write(text)


if __name__ == '__main__':
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(SpriteSheetTests))
    passed = result.testsRun - len(result.failures) - len(result.errors)
    total = result.testsRun - len(result.skipped)
    print(f'{passed}/{total} passed')
    raise SystemExit(not result.wasSuccessful())
