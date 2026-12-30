'use strict';

const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
let runtime;
let ready;
const stage = text => self.postMessage({ type: 'stage', text });

async function initialize() {
  if (!ready) ready = (async () => {
    stage('Memuat mesin Python untuk browser. Kunjungan pertama memerlukan internet…');
    importScripts(PYODIDE_URL + 'pyodide.js');
    runtime = await loadPyodide({ indexURL: PYODIDE_URL });
    runtime.FS.mkdirTree('/ushio');
    const files = ['processor.py', 'xlsx_reader.py', 'xlsx_writer.py', 'Acuan.xlsx'];
    const sources = await Promise.all(files.map(async name => {
      const response = await fetch(new URL(name, self.location.href));
      if (!response.ok) throw Error('Berkas aplikasi gagal dimuat: ' + name);
      return [name, new Uint8Array(await response.arrayBuffer())];
    }));
    for (const [name, bytes] of sources) runtime.FS.writeFile('/ushio/' + name, bytes);
    await runtime.runPythonAsync(`
import sys, json, io
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
sys.path.insert(0, '/ushio')
from processor import prepare, report_html
from xlsx_reader import read_workbook
from xlsx_writer import write_workbook, verify_workbook
_result = None
`);
  })();
  return ready;
}

function readLegacy(file) {
  if (!self.XLSX) importScripts('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');
  const book = XLSX.read(file.bytes, { type: 'array', cellDates: false });
  const sheets = book.SheetNames.map(name => {
    const sheet = book.Sheets[name];
    if (!sheet['!ref']) return null;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    if (range.e.r >= 250000 || range.e.c >= 250) throw Error('Batas sumber: 250.000 baris dan 250 kolom per sheet.');
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: true, range: 0 });
    for (const [address, cell] of Object.entries(sheet)) {
      if (address[0] === '!' || (cell.t !== 'e' && !(cell.f && cell.v == null))) continue;
      const at = XLSX.utils.decode_cell(address);
      if (rows[at.r]) rows[at.r][at.c] = { excelError: cell.t === 'e' ? String(cell.v) : 'Formula tanpa nilai tersimpan' };
    }
    return { name, headers: rows[0] || [], rows: rows.slice(1), firstDataRow: 2, formats: [] };
  }).filter(Boolean);
  return { file: file.name, date1904: !!book.Workbook?.WBProps?.date1904, sheets };
}

async function analyze(data) {
  await initialize();
  const files = [];
  try {
    for (let index = 0; index < data.files.length; index++) {
      const file = data.files[index];
      stage(`Membaca berkas ${index + 1} dari ${data.files.length}: ${file.name}`);
      const legacy = /\.xls$/i.test(file.name);
      const path = '/ushio/input-' + index + (legacy ? '.json' : '.xlsx');
      runtime.FS.writeFile(path, legacy ? JSON.stringify(readLegacy(file)) : new Uint8Array(file.bytes));
      files.push({ name: file.name, path, legacy });
    }
    runtime.globals.set('_request_json', JSON.stringify({ files, options: data.options }));
    stage('Memeriksa faktur, referensi shipment, pajak, dan jumlah biaya…');
    const answer = await runtime.runPythonAsync(`
_result = None
_request = json.loads(_request_json)
_books = []
for _file in _request['files']:
    _book = json.loads(Path(_file['path']).read_text()) if _file['legacy'] else read_workbook(_file['path'])
    _book['file'] = _file['name']
    _books.append(_book)
_result = prepare(_books, _request['options'])
del _books
json.dumps({'ok': _result['ok'], 'report': _result['report']}, ensure_ascii=False, allow_nan=False)
`);
    return JSON.parse(answer);
  } finally {
    for (const file of files) {
      try { runtime.FS.unlink(file.path); } catch {}
    }
  }
}

async function exportResult() {
  await initialize();
  const today = new Date();
  const date = String(today.getFullYear()) + String(today.getMonth() + 1).padStart(2, '0') + String(today.getDate()).padStart(2, '0');
  const basename = date + '_Dachser_Ushio';
  runtime.globals.set('_export_basename', basename);
  stage('Menulis Excel dengan format acuan, formula, dan nilai hasil…');
  await runtime.runPythonAsync(`
if _result is None or not _result['ok']:
    raise ValueError('Jalankan pemeriksaan data hingga berhasil sebelum mengunduh.')
Path('/ushio/output.xlsx').write_bytes(write_workbook(_result, '/ushio/Acuan.xlsx'))
`);
  stage('Membaca ulang nilai dan formula Excel hasil…');
  await runtime.runPythonAsync(`
verify_workbook('/ushio/output.xlsx', _result)
_html = report_html(_result['report'])
_json = json.dumps(_result['report'], ensure_ascii=False, indent=2, allow_nan=False)
with ZipFile('/ushio/output.zip', 'w', ZIP_DEFLATED) as _zip:
    _zip.write('/ushio/output.xlsx', _export_basename + '.xlsx')
    _zip.writestr('Laporan.html', _html)
    _zip.writestr('Laporan.json', _json)
`);
  return {
    basename,
    xlsx: runtime.FS.readFile('/ushio/output.xlsx'),
    zip: runtime.FS.readFile('/ushio/output.zip'),
    html: runtime.globals.get('_html'),
    json: runtime.globals.get('_json')
  };
}

self.onmessage = async event => {
  const { id, action, data } = event.data;
  try {
    const result = action === 'analyze' ? await analyze(data) : await exportResult();
    const transfers = result.xlsx ? [result.xlsx.buffer, result.zip.buffer] : [];
    self.postMessage({ id, result }, transfers);
  } catch (error) {
    self.postMessage({ id, error: error.message || String(error) });
  }
};
