import copy
import io
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'assets' / 'ushio'))
from processor import prepare
from xlsx_reader import read_workbook, S
from xlsx_writer import write_workbook, verify_workbook
from test_processor import fixture

TEMPLATE = ROOT / 'assets' / 'ushio' / 'Acuan.xlsx'


class WriterTests(unittest.TestCase):
    def roundtrip(self, result):
        data = write_workbook(result, TEMPLATE)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'result.xlsx'
            path.write_bytes(data)
            verify_workbook(path, result)
            return data, read_workbook(path)

    def test_every_profile_and_zero_tax_roundtrips(self):
        for code in ['252', '315', '35C', '300', '203', '303']:
            for rate in [0, 19]:
                with self.subTest(code=code, rate=rate):
                    result = prepare([fixture(code=code, rate=rate)])
                    data, actual = self.roundtrip(result)
                    self.assertEqual([s['name'] for s in actual['sheets']], [s['name'] for s in result['sheets']])
                    with ZipFile(io.BytesIO(data)) as archive:
                        root = ET.fromstring(archive.read('xl/workbook.xml'))
                        self.assertEqual(root.find(S + 'calcPr').get('fullCalcOnLoad'), '1')

    def test_literals_and_escaped_excel_text_are_not_formulas(self):
        result = prepare([fixture()])
        literals = ['=1+1', '0000123', '_x001A_', 'a\x01b', 'line\r\nbreak', '\ufffe\uffff', '<img src=x onerror=alert(1)>']
        result['sheets'].append({'name': 'Literal', 'headers': ['Value'], 'rows': [[s] for s in literals]})
        data, actual = self.roundtrip(result)
        self.assertEqual(actual['sheets'][-1]['rows'], [[s] for s in literals])
        with ZipFile(io.BytesIO(data)) as archive:
            root = ET.fromstring(archive.read(f"xl/worksheets/sheet{len(result['sheets'])}.xml"))
            self.assertEqual(list(root.iter(S + 'f')), [])

    def test_template_styles_and_widths_are_kept(self):
        result = prepare([fixture()])
        data, _ = self.roundtrip(result)
        with ZipFile(TEMPLATE) as template, ZipFile(io.BytesIO(data)) as output:
            self.assertEqual(template.read('xl/styles.xml'), output.read('xl/styles.xml'))
            original = ET.fromstring(template.read('xl/worksheets/sheet3.xml'))
            written = ET.fromstring(output.read('xl/worksheets/sheet3.xml'))
            before = {c.get('r'): c.get('s') for c in original.iter(S + 'c')}
            after = {c.get('r'): c.get('s') for c in written.iter(S + 'c')}
            self.assertEqual(after['N2'], before['N2'])
            self.assertEqual(after['O2'], before['O2'])
            self.assertEqual(ET.tostring(original.find(S + 'cols')), ET.tostring(written.find(S + 'cols')))

    def test_1904_date_system_roundtrips(self):
        book = fixture()
        book['date1904'] = True
        _, actual = self.roundtrip(prepare([book]))
        self.assertTrue(actual['date1904'])

    def test_invalid_results_and_nonfinite_numbers_block_export(self):
        with self.assertRaises(ValueError):
            write_workbook(prepare([]), TEMPLATE)
        result = prepare([fixture()])
        result['sheets'][0]['rows'][0][0] = float('nan')
        with self.assertRaises(ValueError):
            write_workbook(result, TEMPLATE)

    def test_verification_rejects_modified_values(self):
        result = prepare([fixture()])
        changed = copy.deepcopy(result)
        changed['sheets'][0]['rows'][0][1] = '0220009999'
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'changed.xlsx'
            path.write_bytes(write_workbook(changed, TEMPLATE))
            with self.assertRaises(ValueError):
                verify_workbook(path, result)

    def test_template_has_no_invoice_data(self):
        book = read_workbook(TEMPLATE)
        self.assertTrue(all(not s['rows'] for s in book['sheets']))
        with ZipFile(TEMPLATE) as archive:
            self.assertNotIn('xl/sharedStrings.xml', archive.namelist())
