"""DACHSER invoice preparation, based on the supplied procedure and VBA source."""
from __future__ import annotations
import copy
import datetime as dt
import html
import json
import math
import re
import unicodedata
from collections import defaultdict

MARKER = 'DACHSER_TOOL_OUTPUT_V1'
CANONICAL = ['Übersicht', 'Sendungssummen', 'Sendungsdetails', 'Referenznummern',
             'Text', 'Auftragsdetails', 'Steuer', 'Legende']
REQUIRED = ['Übersicht', 'Sendungssummen', 'Sendungsdetails', 'Auftragsdetails', 'Steuer', 'Referenznummern']
REFERENCE_RULES = (
    'Referensi reguler: 9 digit angka, mengikuti berkas contoh Ushio.',
    'Referensi pendek: 3 digit angka, mengikuti contoh 350/501 pada panduan.',
    'Awalan 0074/0 dihapus jika sisanya hanya angka.',
    'Nilai lain, kosong, atau ambigu diganti otomatis dengan nomor faktur-posisi.',
)

def recognized_reference(original, reference):
    if re.fullmatch(r'[0-9]{3}|[0-9]{9}', reference):
        return True
    return original.startswith('0074/0') and re.fullmatch(r'[0-9]+', reference) is not None

def norm(value):
    text = unicodedata.normalize('NFKD', str(value or '').casefold())
    return ''.join(c for c in text if c.isalnum() and not unicodedata.combining(c))

def blank(value):
    return value is None or isinstance(value, str) and not value.strip()

def key(value):
    if value is None:
        return ''
    if isinstance(value, bool):
        raise ValueError('Nomor identitas berisi nilai boolean.')
    if isinstance(value, (float, int)):
        if not math.isfinite(value) or value != int(value) or abs(value) >= 10**15:
            raise ValueError('Nomor identitas numerik tidak valid atau memiliki 16 digit. Gunakan teks untuk nomor identitas.')
        return str(int(value))
    if not isinstance(value, str):
        raise ValueError('Jenis data identitas tidak didukung.')
    return value.strip()

def valid_date(value):
    text = str(value).strip()
    for pattern in ('%Y%m%d', '%Y-%m-%d', '%d.%m.%Y', '%d/%m/%Y'):
        try:
            parsed = dt.datetime.strptime(text, pattern)
            if 1990 <= parsed.year <= 2100:
                return value
        except ValueError:
            pass
    if isinstance(value, (int, float)) and not isinstance(value, bool) and 32874 <= value <= 73415:
        return value
    raise ValueError(f'Tanggal faktur tidak dikenali: {text!r}')

def prepare(workbooks, options=None):
    options = options or {}
    report = {'errors': [], 'warnings': [], 'excluded': [], 'changes': [],
              'sources': [], 'counts': {}, 'imports': [], 'skipped_headers': [], 'preserved_headers': [],
              'shipment_reference_changes': [],
              'reference_macro': 'Aturan Umsortieren dibaca dari Referenznummern.xlsm.'}
    def issue(message, row=None):
        item = {'message': message}
        if row:
            item.update(source=row['source'], sheet=row['sheet'], row=row['row'])
        report['errors'].append(item)
    def stop():
        return {'ok': False, 'report': report, 'sheets': []}
    combined = {}
    names = {norm(n): n for n in CANONICAL}
    seen_files = set()
    date_systems = set()
    if not workbooks:
        issue('Pilih setidaknya satu berkas Excel mentah.')
    for book in workbooks:
        filename = book['file']
        if filename.casefold() in seen_files:
            issue(f'Berkas dipilih dua kali: {filename}')
            continue
        seen_files.add(filename.casefold())
        date_systems.add(bool(book.get('date1904', False)))
        source = {'file': filename, 'sheets': [], 'ignored': []}
        report['sources'].append(source)
        seen_sheets = set()
        for raw in book.get('sheets', []):
            raw_name = raw['name']
            if norm(raw_name) == norm('Prozessinfo'):
                issue(f'{filename} adalah hasil tool, bukan berkas sumber mentah.')
            name = names.get(norm(raw_name))
            if not name:
                source['ignored'].append(raw_name)
                continue
            if name in seen_sheets:
                issue(f'Dua sheet bernama {name} ditemukan dalam {filename}.')
                continue
            seen_sheets.add(name)
            headers = [str(h).strip() if h is not None else '' for h in raw.get('headers', [])]
            rows = raw.get('rows', [])
            source['sheets'].append({'name': name, 'rows': len(rows)})
            if not headers:
                issue(f'Judul kolom tidak ditemukan: {filename} / {name}.')
                continue
            if name in combined and [norm(h) for h in combined[name]['headers']] != [norm(h) for h in headers]:
                issue(f'Susunan kolom {name} berbeda antarberkas. Samakan sebelum menggabungkan.')
                continue
            table = combined.setdefault(name, {'name': name, 'headers': headers,
                'formats': raw.get('formats', []), 'rows': []})
            for offset, values in enumerate(rows):
                values = list(values)
                if all(blank(v) for v in values):
                    continue
                repeated_header = [norm(v) for v in values] == [norm(h) for h in headers]
                if repeated_header and name != 'Text':
                    report['skipped_headers'].append({'source':filename,'sheet':name,'row':raw.get('firstDataRow',2)+offset})
                    continue
                if repeated_header:
                    report['preserved_headers'].append({'source':filename,'sheet':name,'row':raw.get('firstDataRow',2)+offset})
                row = {'values': values + [None] * max(0, len(headers) - len(values)),
                       'source': filename, 'sheet': name, 'row': raw.get('firstDataRow', 2) + offset,
                       'repeated_header': repeated_header}
                if len(values) > len(headers):
                    issue('Ada nilai di luar kolom berjudul.', row)
                if any(isinstance(v, (dict,list)) for v in values):
                    issue('Sel sumber mengandung galat Excel atau data tak didukung.', row)
                if any(not h and not blank(v) for h,v in zip(headers, values)):
                    issue('Kolom berisi data tetapi tidak memiliki judul.', row)
                table['rows'].append(row)
    if len(date_systems) > 1:
        issue('Campuran sistem tanggal Excel 1900 dan 1904 ditemukan.')
    for name in REQUIRED:
        if name not in combined:
            issue(f'Sheet wajib tidak ditemukan: {name}')
    if report['errors']:
        return stop()
    report['reference_rules'] = list(REFERENCE_RULES)
    positions = {}
    def position(name, label):
        cache = (name,label)
        if cache not in positions:
            matches = [i for i,h in enumerate(combined[name]['headers']) if norm(h) == norm(label)]
            if len(matches) != 1:
                raise ValueError(f'{name}: judul {label!r} harus ditemukan tepat satu kali.')
            positions[cache] = matches[0]
        return positions[cache]
    def value(row, label):
        return row['values'][position(row['sheet'], label)]
    def identity(row, label):
        try:
            return key(value(row,label))
        except ValueError as error:
            issue(str(error),row)
            return ''
    try:
        for name in REQUIRED[:-1]:
            position(name, 'Rechnungsnummer')
        for label in ('Stornierung', 'Rechnungsdatum', 'Rechnungssumme'):
            position('Übersicht',label)
        for name in ('Sendungssummen','Sendungsdetails','Auftragsdetails'):
            for label in ('Rechnungsposition','Erstauftragsnummer'):
                position(name,label)
        for label in ('Leistungsart','Zuordnung Steuerzeile','Betrag'):
            position('Sendungsdetails',label)
        for label in ('Zeile Steuer','Steuersatz','Betrag Netto','Gesamtbetrag'):
            position('Steuer',label)
        for label in ('Rechnungsnummer','Erstauftragsnummer','Referenzart','Referenznummer'):
            position('Referenznummern',label)
    except ValueError as error:
        issue(str(error))
        return stop()
    prefix = '022' if options.get('customer','ushio') == 'ushio' else ''
    allowlist = {v.strip() for v in options.get('invoices',[]) if v.strip()}
    if any(not re.fullmatch(r'[0-9]+',v) for v in allowlist):
        issue('Daftar SAP hanya boleh berisi nomor faktur. Gunakan satu nomor per baris.')
    overview, active, dates = {}, set(), {}
    for row in combined['Übersicht']['rows']:
        invoice = identity(row,'Rechnungsnummer')
        if not invoice:
            issue('Nomor faktur kosong.',row)
            continue
        if invoice in overview:
            issue(f'Faktur {invoice} muncul dua kali pada Übersicht. Periksa berkas ganda.',row)
            continue
        overview[invoice] = row
        status = str(value(row,'Stornierung') or '').strip().upper()
        if status not in ('J','N'):
            issue(f'Status Stornierung {invoice} harus J atau N, ditemukan {status!r}.',row)
            continue
        reason = 'Kredit / pembatalan (J)' if status == 'J' else ''
        if not reason and prefix and not invoice.startswith(prefix):
            reason = 'Di luar awalan faktur Ushio 022'
        if not reason and allowlist and invoice not in allowlist:
            reason = 'Tidak ada dalam daftar faktur SAP yang dipilih'
        if reason:
            report['excluded'].append({'invoice':invoice,'reason':reason,'source':row['source']})
            continue
        active.add(invoice)
        try:
            dates[invoice] = valid_date(value(row,'Rechnungsdatum'))
        except ValueError as error:
            issue(str(error),row)
    for invoice in sorted(allowlist - active):
        issue(f'Faktur SAP {invoice} tidak ditemukan sebagai faktur aktif dalam pilihan ini.')
    if not active:
        issue('Tidak ada faktur aktif setelah penyaringan.')
    for name,table in combined.items():
        report['counts'][name] = {'input':len(table['rows']),'kept':0}
        if name != 'Legende':
            kept = []
            for row in table['rows']:
                if row.get('repeated_header'):
                    kept.append(row)
                    continue
                invoice = identity(row,'Rechnungsnummer')
                if invoice not in overview:
                    issue(f'Faktur {invoice!r} tidak memiliki baris Übersicht.',row)
                elif invoice in active:
                    kept.append(row)
            table['rows'] = kept
        report['counts'][name]['kept'] = len(table['rows'])
    report['invoice_count'] = len(active)
    if report['errors']:
        return stop()
    # Repeated detail/packing rows within one invoice line are valid.
    # Check format as well as uniqueness; an unusual value can be unique in a batch.
    by_pair, ref_pairs = defaultdict(list), defaultdict(set)
    invalid = set()
    invalid_reasons = defaultdict(set)
    for name in ('Sendungssummen','Sendungsdetails','Auftragsdetails'):
        covered = set()
        for row in combined[name]['rows']:
            invoice = identity(row,'Rechnungsnummer'); covered.add(invoice)
            pair = (invoice,identity(row,'Rechnungsposition'))
            old = identity(row,'Erstauftragsnummer')
            reference = old[6:] if old.startswith('0074/0') else old
            if not pair[1]:
                issue('Rechnungsposition kosong.',row)
            if not reference:
                invalid.add(pair)
                invalid_reasons[pair].add('Referensi kosong')
            else:
                ref_pairs[reference].add(pair)
            if reference and reference != '-'.join(pair) and not recognized_reference(old, reference):
                invalid.add(pair)
                invalid_reasons[pair].add('Format referensi tidak dikenali (aturan otomatis)')
            by_pair[pair].append((row,old,reference))
        for invoice in active-covered:
            issue(f'Faktur {invoice} tidak memiliki baris pada {name}.')
    for pairs in ref_pairs.values():
        if len(pairs)>1:
            invalid.update(pairs)
            for pair in pairs:
                invalid_reasons[pair].add('Referensi dipakai beberapa posisi faktur')
    for pair,entries in by_pair.items():
        if len({reference for _,_,reference in entries})>1:
            invalid.add(pair)
            invalid_reasons[pair].add('Referensi berbeda antar-sheet untuk posisi faktur yang sama')
    pair_result = {}
    for pair,entries in by_pair.items():
        reference = '-'.join(pair) if pair in invalid else entries[0][2]
        pair_result[pair] = reference
        reason = '; '.join(sorted(invalid_reasons[pair])) if pair in invalid else 'Awalan 0074/0 dihapus'
        originals = list(dict.fromkeys(old for _,old,_ in entries))
        if any(old!=reference for old in originals):
            report['shipment_reference_changes'].append({'invoice':pair[0], 'position':pair[1],
                'before':' | '.join(originals), 'after':reference, 'reason':reason})
        for row,old,_ in entries:
            row['values'][position(row['sheet'],'Erstauftragsnummer')] = reference
            if old!=reference:
                report['changes'].append({'source':row['source'],'sheet':row['sheet'],'row':row['row'],
                    'before':old,'after':reference,'reason':reason})
    final_references=defaultdict(set)
    for pair,reference in pair_result.items():final_references[reference].add(pair)
    for reference,pairs in final_references.items():
        if len(pairs)>1:issue(f'Referensi hasil {reference!r} bertabrakan dengan shipment lain. Periksa Erstauftragsnummer.')
    # The reference workbook keeps the original IDs in Referenznummern and Text.
    ref_rows = combined['Referenznummern']['rows']
    # Lookup invoice date and tax rate by explicit tuple keys, including zero rates.
    tax_lookup={}; tax_totals=defaultdict(float); net_totals=defaultdict(float)
    tax=combined['Steuer']; details=combined['Sendungsdetails']
    for row in tax['rows']:
        pair=(identity(row,'Rechnungsnummer'),identity(row,'Zeile Steuer'))
        if not pair[1] or pair in tax_lookup:
            issue(f'Kunci pajak kosong atau ganda: {pair}',row)
        rate=value(row,'Steuersatz')
        if blank(rate):
            issue('Steuersatz kosong.',row)
        tax_lookup[pair]=rate
        for label,target in (('Gesamtbetrag',tax_totals),('Betrag Netto',net_totals)):
            try: target[pair[0]]+=float(value(row,label))
            except (ValueError,TypeError):issue(f'{label} bukan angka.',row)
    detail_totals=defaultdict(float)
    for row in details['rows']:
        invoice=identity(row,'Rechnungsnummer')
        pair=(invoice,identity(row,'Zuordnung Steuerzeile'))
        if pair not in tax_lookup:
            issue(f'Pajak tidak ditemukan: {pair}',row)
        try: detail_totals[invoice]+=float(value(row,'Betrag'))
        except (ValueError,TypeError):issue('Betrag bukan angka.',row)
    report['reconciliation']=[]
    for invoice in sorted(active):
        try: total=float(value(overview[invoice],'Rechnungssumme'))
        except (ValueError,TypeError):
            issue(f'Rechnungssumme bukan angka: {invoice}');continue
        gross_diff=round(total-tax_totals[invoice],2)
        net_diff=round(net_totals[invoice]-detail_totals[invoice],2)
        report['reconciliation'].append({'invoice':invoice,'invoice_total':round(total,2),
            'tax_gross':round(tax_totals[invoice],2),'detail_net':round(detail_totals[invoice],2),
            'gross_difference':gross_diff,'net_difference':net_diff})
        if abs(gross_diff)>.02 or abs(net_diff)>.02:
            issue(f'Jumlah faktur {invoice} tidak cocok. Selisih bruto {gross_diff:.2f}, neto {net_diff:.2f}.')
    # Match the supplied reference: N/O contain formulas, with no extra P column.
    headers=details['headers']; original_width=len(headers)
    if original_width>=14 and headers[13] and norm(headers[13])!=norm('DACHSER - Rechnungsnummer'):
        issue('Kolom N Sendungsdetails sudah dipakai oleh kolom lain. Periksa format sumber.')
    if original_width>14:
        issue('Sendungsdetails memiliki lebih dari 14 kolom. Gunakan data mentah sebelum proses tanggal/pajak.')
    if report['errors']:
        return stop()
    detail_headers=headers[:13]+['Rechnungsdatum','Steuer']
    prepared_details=[]
    for row in details['rows']:
        invoice=identity(row,'Rechnungsnummer')
        pair=(invoice,identity(row,'Zuordnung Steuerzeile'))
        vals=row['values'][:13]+[dates[invoice],tax_lookup[pair]]
        prepared_details.append(vals)
    report['warnings'].append('Format mengikuti 20261223 Ushio seharusnya.xlsx. Sendungsdetails N/O dan Steuer E memakai formula seperti acuan.')
    report['warnings'].append('Legende dan baris judul berulang pada Text dipertahankan. Referensi pada Referenznummern dan Text mengikuti data asal seperti acuan.')
    if report['skipped_headers']:
        report['warnings'].append(f"{len(report['skipped_headers'])} baris judul yang terulang dalam data dilewati. Rinciannya ada pada Laporan.json.")
    codes=CounterLike(details['rows'],lambda row:identity(row,'Leistungsart'))
    profiles=[(8,'252',['252']),(7,'315',['315']),(6,'35C_300',['35C','300']),
              (5,'203',['203']),(4,'303',['303'])]
    output=[]
    for name,table in combined.items():
        out={'name':name,'headers':table['headers'][:],
             'rows':[row['values'][:] for row in table['rows']],'formats':table['formats'][:]}
        if name=='Sendungsdetails':
            out['headers']=detail_headers;out['rows']=prepared_details
            out['formula_columns']=[
                {'column':14,'template':'=VLOOKUP(B{row},Übersicht!B:C,2,0)'},
                {'column':15,'template':'=VLOOKUP(CONCATENATE(B{row},M{row}),Steuer!E:F,2,0)'}]
        elif name=='Steuer':
            out['headers'].insert(4,'Steuer')
            for old,new in zip(table['rows'],out['rows']):
                new.insert(4,identity(old,'Rechnungsnummer')+identity(old,'Zeile Steuer'))
            out['formats'].insert(4,'General')
            out['formula_columns']=[{'column':5,'template':'=CONCATENATE(B{row},C{row})'}]
        output.append(out)
    report['imports'].append({'profile':11,'sheet':'Sendungssummen','rows':len(combined['Sendungssummen']['rows']),
                               'status':'Impor pertama. Tunggu selesai dan catat transfer.'})
    for profile,name,allowed in profiles:
        selected=[row['values'][:14] for row in details['rows'] if identity(row,'Leistungsart') in allowed]
        selected_headers=headers[:14]
        if len(selected_headers)<14:
            selected_headers.append('DACHSER - Rechnungsnummer')
            selected=[row[:13]+[row[1]] for row in selected]
        if profile==8:
            selected_headers=headers[:13]+['Rechnungsdatum']
            selected=[row[:13]+[None] for row in selected]
        if selected:
            output.append({'name':name,'headers':selected_headers,'rows':selected,'formats':[]})
        report['imports'].append({'profile':profile,'sheet':name,'rows':len(selected),
            'status':'Disiapkan' if selected else 'Tidak ada baris, lewati profil ini'})
    # Port Umsortieren: sort D/F and comma-join G per (D,F), using all rows.
    grouped=defaultdict(list)
    for row in ref_rows:
        kind=identity(row,'Referenzart').zfill(3)
        if kind=='003':
            ref=identity(row,'Referenznummer')
            if not ref:issue('Referenznummer kosong untuk jenis 003.',row)
            grouped[(identity(row,'Erstauftragsnummer'),kind)].append(ref)
    reference_output=[[initial,kind,','.join(refs)] for (initial,kind),refs in sorted(grouped.items())]
    if reference_output:
        reference_output[-1][2]+=','
    if any(len(row[2])>32767 for row in reference_output):
        issue('Hasil gabungan referensi melebihi batas 32.767 karakter Excel.')
    output.append({'name':'Referenznummern umsortiert','headers':['Erstauftragsnummer','Referenzart','Referenznummer'],
                   'rows':reference_output,'formats':['@','@','@']})
    report['imports'].append({'profile':9,'sheet':'Referenznummern umsortiert','rows':len(reference_output),
                               'status':'Disiapkan dari aturan Umsortieren'})
    report['imports'].append({'profile':12,'sheet':'Sendungsdetails','rows':len(prepared_details),
                               'status':'Impor hanya SETELAH transport dibentuk di LP'})
    order=['Übersicht','Sendungssummen','Sendungsdetails','252','315','35C_300','203','303',
           'Referenznummern','Referenznummern umsortiert','Text','Auftragsdetails','Steuer','Legende']
    output.sort(key=lambda sheet:order.index(sheet['name']))
    report['warnings'].append('Impor LP, pembentukan transport, pemeriksaan tarif, dan posting SAP tetap dilakukan melalui aplikasi masing-masing.')
    report['warnings'].append('Kode 300 dimasukkan ke profil 6 sesuai panduan. Cocokkan biaya EUR 5,40 sebelum impor.' if codes.get('300') else 'Tidak ada kode 300 pada data yang dipilih.')
    report['warnings'].append('Umsortieren memakai semua baris. Koma pada akhir grup terakhir dipertahankan agar sama dengan acuan.')
    report['changes_count']=len(report['changes'])
    report['shipments_changed_count']=len(report['shipment_reference_changes'])
    report['codes']=codes
    report['workflow']=['Impor profil 11 sampai selesai, lalu catat nomor transfer.',
        'Impor profil 8, 7, 6, 5, 4, lalu 9 dari sheet masing-masing.',
        'Bentuk transport di LP dan periksa shipment yang dikelompokkan.',
        'Impor profil 12 dari Sendungsdetails. Catat nomor transfer faktur.',
        'Periksa biaya, Soll-Ist-Vergleich, dan lanjutkan SAP sesuai panduan.']
    if report['errors']:
        return stop()
    return {'ok':True,'report':report,'sheets':output,'date1904':next(iter(date_systems),False)}

def CounterLike(rows, fn):
    result=defaultdict(int)
    for row in rows:result[fn(row)]+=1
    return dict(result)

def workbook_payload(result):
    if not result['ok']:raise ValueError('Data masih memiliki kesalahan.')
    return {'date1904':result.get('date1904',False),'sheets':copy.deepcopy(result['sheets']),
            'template':'Acuan.xlsx'}

def report_html(report):
    esc=lambda v:html.escape(str('' if v is None else v))
    def table(headers,rows):
        return '<table><thead><tr>'+''.join('<th>'+esc(x)+'</th>' for x in headers)+'</tr></thead><tbody>'+''.join(
            '<tr>'+''.join('<td>'+esc(x)+'</td>' for x in row)+'</tr>' for row in rows)+'</tbody></table>'
    sections=['<h2>Kesalahan</h2>'+table(['Sumber','Sheet','Baris','Masalah'],
        [[e.get('source',''),e.get('sheet',''),e.get('row',''),e['message']] for e in report['errors']]) if report['errors'] else '<p>Pemeriksaan data selesai tanpa kesalahan pada aturan yang didukung.</p>',
        '<h2>Petunjuk proses</h2><ul>'+''.join('<li>'+esc(w)+'</li>' for w in report['warnings'])+'</ul>',
        '<h2>Sheet impor</h2>'+table(['Profil','Sheet','Baris','Petunjuk'],[[x['profile'],x['sheet'],x['rows'],x['status']] for x in report['imports']]),
        '<h2>Jumlah baris</h2>'+table(['Sheet','Sumber','Dipakai'],[[name,c['input'],c['kept']] for name,c in report['counts'].items()]),
        '<h2>Rekonsiliasi faktur</h2>'+table(['Faktur','Bruto faktur','Bruto pajak','Neto detail','Selisih bruto','Selisih neto'],
            [[x['invoice'],x['invoice_total'],x['tax_gross'],x['detail_net'],x['gross_difference'],x['net_difference']] for x in report.get('reconciliation',[])]),
        '<h2>Faktur dikeluarkan</h2>'+table(['Faktur','Alasan'],[[x['invoice'],x['reason']] for x in report['excluded']]),
        '<h2>Perubahan per shipment</h2>'+table(['Faktur','Posisi','Sebelum','Sesudah','Alasan'],
            [[x['invoice'],x['position'],x['before'],x['after'],x['reason']] for x in report['shipment_reference_changes']]),
        '<h2>Aturan referensi otomatis</h2><ul>'+''.join('<li>'+esc(x)+'</li>' for x in report.get('reference_rules',[]))+'</ul>',
        '<h2>Perubahan referensi</h2>'+table(['Sumber','Sheet','Baris','Sebelum','Sesudah','Alasan'],
            [[x['source'],x['sheet'],x['row'],x['before'],x['after'],x['reason']] for x in report['changes']])]
    return '<!doctype html><html lang="id"><meta charset="utf-8"><title>Laporan DACHSER</title><style>body{font:15px Segoe UI,sans-serif;color:#172a3a;max-width:1200px;margin:40px auto;padding:0 24px}h1{font-size:28px}h2{font-size:19px;margin-top:32px}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;vertical-align:top;border-bottom:1px solid #dce2e7;padding:9px}th{background:#f0f3f5}li{margin:8px 0}</style><h1>Laporan persiapan Excel DACHSER</h1>'+''.join(sections)+'</html>'
