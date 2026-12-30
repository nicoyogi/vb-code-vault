import copy
import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'assets' / 'ushio'))
from processor import prepare, workbook_payload
from xlsx_reader import decode_excel_text

REPORTED_REFERENCES = ('Bruntal','34301201879','15060692',
    'REF: 15061037/ 105431760000','15061301 / K14','105431740000, DZ 3')

def fixture(invoice='0220000001', initial='350', status='N', code='252', rate=19):
    def sheet(name,headers,rows):return {'name':name,'headers':headers,'rows':rows,'formats':[]}
    return {'file':invoice+'.xlsx','sheets':[
        sheet('Übersicht',['Niederlass.','Rechnungsnummer','Rechnungsdatum','Rechnungssumme','Stornierung'],
              [[22,invoice,'20261216',119 if rate else 100,status]]),
        sheet('Sendungssummen',['Niederlass.','Rechnungsnummer','Rechnungsposition','Erstauftragsnummer'],
              [[22,invoice,1,initial]]),
        sheet('Sendungsdetails',['Niederlass.','Rechnungsnummer','Rechnungsposition','Erstauftragsnummer',
              'Leistungsart','Basis1','Wert1','Basis2','Wert2','Tarif','Betrag','Zuordnung Summenzeile',
              'Zuordnung Steuerzeile','DACHSER - Rechnungsnummer'],
              [[22,invoice,1,initial,code,'Kg','00100','','','',100,1,'A',invoice]]),
        sheet('Auftragsdetails',['Niederlass.','Rechnungsnummer','Rechnungsposition','Erstauftragsnummer'],
              [[22,invoice,1,initial]]),
        sheet('Steuer',['Niederlass.','Rechnungsnummer','Zeile Steuer','Betrag Netto','Steuersatz','Gesamtbetrag'],
              [[22,invoice,'A',100,rate,119 if rate else 100]]),
        sheet('Referenznummern',['Niederlass.','Rechnungsnummer','Rechnungsdatum','Erstauftragsnummer','Seriennummer','Referenzart','Referenznummer'],
              [[22,invoice,'20261216',initial,1,'003','0000123']])
    ]}

def tab(book,name):return next(s for s in book['sheets'] if s['name']==name)
def output(result,name):return next(s for s in result['sheets'] if s['name']==name)

class ProcessingTests(unittest.TestCase):
    def test_excel_character_escapes_and_literals(self):
        self.assertEqual(decode_excel_text('A_x001A_B'),'A\x1aB')
        self.assertEqual(decode_excel_text('_x005F_x001A_'),'_x001A_')
        self.assertEqual(decode_excel_text('_xD83D__xDE00_'),'😀')
    def test_reference_layout_dates_tax_and_formulas(self):
        result=prepare([fixture()]);self.assertTrue(result['ok'],result['report']['errors'])
        data=output(result,'Sendungsdetails')
        self.assertEqual(data['headers'][13:],['Rechnungsdatum','Steuer'])
        self.assertEqual(data['rows'][0][13:],['20261216',19])
        self.assertEqual([v['column'] for v in data['formula_columns']],[14,15])
        self.assertEqual(output(result,'Steuer')['headers'][4],'Steuer')
        self.assertEqual(output(result,'Referenznummern umsortiert')['rows'],[['350','003','0000123,']])
        self.assertEqual(output(result,'252')['rows'][0][13],None)
        self.assertNotIn('Prozessinfo',[s['name'] for s in workbook_payload(result)['sheets']])
    def test_zero_tax_is_not_missing(self):
        result=prepare([fixture(rate=0)])
        self.assertTrue(result['ok']);self.assertEqual(output(result,'Sendungsdetails')['rows'][0][14],0)
    def test_credit_removed_from_all_sheets(self):
        result=prepare([fixture(),fixture('0220000002','351','J')])
        self.assertTrue(result['ok']);self.assertEqual(result['report']['invoice_count'],1)
        for sheet in result['sheets']:
            for row in sheet['rows']:self.assertNotIn('0220000002',row)
    def test_all_credit_blocks_export(self):
        result=prepare([fixture(status='J')]);self.assertFalse(result['ok'])
        with self.assertRaises(ValueError):workbook_payload(result)
    def test_duplicate_invoice_blocks(self):
        second=fixture();second['file']='other.xlsx'
        self.assertFalse(prepare([fixture(),second])['ok'])
    def test_multiple_detail_rows_in_same_shipment_are_valid(self):
        book=fixture();rows=tab(book,'Sendungsdetails')['rows'];rows[0][10]=50;rows.append(rows[0][:]);rows[1][4]='315'
        result=prepare([book]);self.assertTrue(result['ok'])
        self.assertEqual([r[3] for r in output(result,'Sendungsdetails')['rows']],['350','350'])
    def test_prefix_normalization_keeps_reference_sheet_as_source(self):
        result=prepare([fixture(initial='0074/0350')]);self.assertTrue(result['ok'])
        self.assertEqual(output(result,'Sendungssummen')['rows'][0][3],'350')
        self.assertEqual(output(result,'Referenznummern umsortiert')['rows'][0][0],'0074/0350')
    def test_blank_reference_uses_invoice_line(self):
        result=prepare([fixture(initial='')]);self.assertTrue(result['ok'],result['report']['errors'])
        self.assertEqual(output(result,'Sendungssummen')['rows'][0][3],'0220000001-1')
    def test_duplicate_references_across_invoices_repaired_consistently(self):
        result=prepare([fixture(),fixture('0220000002')]);self.assertTrue(result['ok'],result['report']['errors'])
        self.assertEqual([r[3] for r in output(result,'Sendungssummen')['rows']],['0220000001-1','0220000002-1'])
    def test_six_reported_references_follow_reference_workbook_scope(self):
        for initial in REPORTED_REFERENCES:
            with self.subTest(initial=initial):
                book=fixture(initial=initial)
                book['sheets'].append({'name':'Text','headers':['Niederlass.','Rechnungsnummer',
                    'Rechnungsposition','Erstauftragsnummer','Text'],'rows':[[22,'0220000001',1,initial,'note']]})
                result=prepare([book]);self.assertTrue(result['ok'],result['report']['errors'])
                for name in ['Sendungssummen','Sendungsdetails','Auftragsdetails','252']:
                    self.assertEqual(output(result,name)['rows'][0][3],'0220000001-1')
                for name in ['Referenznummern','Text']:
                    self.assertEqual(output(result,name)['rows'][0][3],initial)
                self.assertEqual(output(result,'Referenznummern umsortiert')['rows'][0][0],initial)
                self.assertEqual(result['report']['shipments_changed_count'],1)
                self.assertEqual(result['report']['changes_count'],3)
                self.assertEqual(result['report']['shipment_reference_changes'][0]['before'],initial)
    def test_format_check_handles_whitespace_case_and_numeric_cells(self):
        for initial in ['  bRuNtAl  ','REF:   15061037/ 105431760000','15061301   / K14',
                        '105431740000,   DZ 3',34301201879,15060692]:
            with self.subTest(initial=initial):
                result=prepare([fixture(initial=initial)])
                self.assertTrue(result['ok'],result['report']['errors'])
                self.assertEqual(output(result,'Sendungssummen')['rows'][0][3],'0220000001-1')
    def test_unseen_bad_formats_are_replaced_without_manual_input(self):
        for value in ['99887766, DZ 7 / K3','Other city','15069999','00012345678','REF: 352481666','0074/0K14']:
            result=prepare([fixture(initial=value)])
            self.assertTrue(result['ok']);self.assertEqual(output(result,'Sendungssummen')['rows'][0][3],'0220000001-1')
    def test_recognized_numeric_formats_and_leading_zeros_preserved(self):
        for initial in ['352481666','350','501','000123456','953481666']:
            result=prepare([fixture(initial=initial)])
            self.assertTrue(result['ok']);self.assertEqual(output(result,'Sendungssummen')['rows'][0][3],initial)
    def test_documented_prefix_can_produce_other_numeric_lengths(self):
        for initial,expected in [('0074/0350','350'),('0074/0501','501'),('0074/01234','1234')]:
            result=prepare([fixture(initial=initial)])
            self.assertTrue(result['ok']);self.assertEqual(output(result,'Sendungssummen')['rows'][0][3],expected)
    def test_existing_invoice_position_reference_is_stable(self):
        result=prepare([fixture(initial='0220000001-1')])
        self.assertTrue(result['ok']);self.assertEqual(result['report']['changes_count'],0)
    def test_ambiguous_reference_within_invoice_repaired_in_core_sheets(self):
        book=fixture()
        for name in ['Sendungssummen','Sendungsdetails','Auftragsdetails']:
            row=tab(book,name)['rows'][0][:];row[2]=2;tab(book,name)['rows'].append(row)
        tab(book,'Sendungsdetails')['rows'][0][10]=50;tab(book,'Sendungsdetails')['rows'][1][10]=50
        result=prepare([book]);self.assertTrue(result['ok'])
        self.assertEqual([r[3] for r in output(result,'Sendungssummen')['rows']],['0220000001-1','0220000001-2'])
    def test_missing_tax_and_duplicate_tax_block(self):
        for duplicate in (False,True):
            book=fixture();tax=tab(book,'Steuer')['rows']
            if duplicate:tax.append(tax[0][:])
            else:tax[0][2]='B'
            self.assertFalse(prepare([book])['ok'])
    def test_reconciliation_failure_blocks(self):
        book=fixture();tab(book,'Sendungsdetails')['rows'][0][10]=99
        self.assertFalse(prepare([book])['ok'])
    def test_sap_subset_and_missing_invoice(self):
        result=prepare([fixture(),fixture('0220000002','351')],{'invoices':['0220000001']})
        self.assertTrue(result['ok']);self.assertEqual(result['report']['invoice_count'],1)
        self.assertFalse(prepare([fixture()],{'invoices':['0229999999']})['ok'])
    def test_all_profile_codes(self):
        for code,expected in [('252',8),('315',7),('35C',6),('300',6),('203',5),('303',4)]:
            result=prepare([fixture(code=code)]);self.assertTrue(result['ok'])
            self.assertEqual(next(p['rows'] for p in result['report']['imports'] if p['profile']==expected),1)
    def test_headers_repeated_are_audited(self):
        book=fixture();sheet=tab(book,'Auftragsdetails');sheet['rows'].append(sheet['headers'][:])
        result=prepare([book]);self.assertTrue(result['ok']);self.assertEqual(len(result['report']['skipped_headers']),1)
    def test_input_is_not_mutated(self):
        book=fixture();original=copy.deepcopy(book);prepare([book]);self.assertEqual(book,original)
    def test_reference_grouping_over_329_rows_keeps_reference_trailing_comma(self):
        book=fixture();sheet=tab(book,'Referenznummern');row=sheet['rows'][0];sheet['rows']=[row[:5]+['003',str(n).zfill(6)] for n in range(400)]
        result=prepare([book]);self.assertTrue(result['ok'])
        references=output(result,'Referenznummern umsortiert')['rows'][0][2]
        self.assertEqual(len(references.rstrip(',').split(',')),400);self.assertTrue(references.endswith('000399,'))
    def test_legende_duplicates_and_text_headers_preserved(self):
        book=fixture()
        book['sheets'].append({'name':'Legende','headers':['Art','Kennung','Beschreibung'],
            'rows':[['Division','T','European Logistics']]*8})
        text={'name':'Text','headers':['Niederlass.','Rechnungsnummer','Rechnungsposition','Erstauftragsnummer','Text'],
              'rows':[[22,'0220000001',1,'350','note']]}
        text['rows'].extend([text['headers'][:]]*4);book['sheets'].append(text)
        result=prepare([book]);self.assertTrue(result['ok'],result['report']['errors'])
        self.assertEqual(len(output(result,'Legende')['rows']),8)
        self.assertEqual(output(result,'Text')['rows'],text['rows'])
    def test_profile_315_has_raw_column_n_and_empty_profiles_omitted(self):
        result=prepare([fixture(code='315')]);self.assertTrue(result['ok'])
        self.assertEqual(output(result,'315')['rows'][0][13],'0220000001')
        self.assertNotIn('252',[s['name'] for s in result['sheets']])
        self.assertNotIn('35C_300',[s['name'] for s in result['sheets']])
    def test_existing_output_and_changed_headers_block(self):
        book=fixture();book['sheets'].append({'name':'Prozessinfo','headers':['Info'],'rows':[['output']]})
        self.assertFalse(prepare([book])['ok'])
        other=fixture('0220000002','351');tab(other,'Sendungsdetails')['headers'].reverse()
        self.assertFalse(prepare([fixture(),other])['ok'])

if __name__=='__main__':unittest.main(verbosity=2)
