"""Create synthetic browser-test inputs without customer data."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'assets' / 'ushio'))
from test_processor import fixture, tab
from xlsx_writer import write_workbook

folder = ROOT / '.agent' / 'artifacts' / 'ushio-fixtures'
folder.mkdir(parents=True, exist_ok=True)
for name, customer, bad in [('valid', '0220000001', False), ('invalid', '0220000001', True), ('osram', '1234567890', False)]:
    book = fixture(invoice=customer, initial='not-a-reference')
    if bad:
        tab(book, 'Sendungsdetails')['rows'][0][10] = 99
    (folder / (name + '.xlsx')).write_bytes(write_workbook({'ok': True, 'sheets': book['sheets']}, ROOT / 'assets' / 'ushio' / 'Acuan.xlsx'))
    (folder / (name + '.json')).write_text(json.dumps(book), encoding='utf-8')
print('Synthetic fixtures:', folder)
